import React from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertCircle, BarChart3, CheckCircle2, ClipboardCheck } from 'lucide-react';
import { saveProductionPlans, updateProductionPlanStatus } from '../services/erpService';
import type {
  BusinessSettings,
  Lot,
  NavModule,
  Product,
  ProductionPlan,
  Reservation,
  Sale,
} from '../types/erp';
import { computeDemandForecast } from '../utils/forecasting';
import { formatDisplayDate, generateSequentialCode } from '../utils/formatters';
import { EmptyState, StatusText } from './ui/DataTableControls';

export function ForecastingPlanningView({
  ownerId,
  userEmail,
  today,
  settings,
  products,
  lots,
  sales,
  reservations,
  productionPlans,
  onNavigate,
}: {
  ownerId: string;
  userEmail: string;
  today: string;
  settings: BusinessSettings | null;
  products: Product[];
  lots: Lot[];
  sales: Sale[];
  reservations: Reservation[];
  productionPlans: ProductionPlan[];
  onNavigate: (m: NavModule) => void;
}) {
  const [horizonDays, setHorizonDays] = React.useState<1 | 3 | 7 | 14>(7);
  const [selectedProductId, setSelectedProductId] = React.useState<string>('all');
  const [safetyStockOverride, setSafetyStockOverride] = React.useState<number>(
    settings?.safetyStockDefault ?? 15
  );
  const [useCustomSafety, setUseCustomSafety] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [feedback, setFeedback] = React.useState<string | null>(null);

  const forecasts = React.useMemo(
    () =>
      computeDemandForecast({
        products,
        lots,
        sales,
        reservations,
        today,
        horizonDays,
        safetyStockOverride: useCustomSafety ? safetyStockOverride : undefined,
        selectedProductId,
      }),
    [products, lots, sales, reservations, today, horizonDays, useCustomSafety, safetyStockOverride, selectedProductId]
  );

  // Consolidado por fecha para el gráfico de demanda prevista
  const aggregatedChartData = React.useMemo(() => {
    const map = new Map<
      string,
      { dateLabel: string; ventaLibre: number; reservas: number; producir: number }
    >();
    for (const pf of forecasts) {
      for (const r of pf.rows) {
        const cur = map.get(r.date) ?? {
          dateLabel: `${r.weekdayName.slice(0, 3)} ${r.date.slice(5)}`,
          ventaLibre: 0,
          reservas: 0,
          producir: 0,
        };
        cur.ventaLibre += r.estimatedFreeDemand;
        cur.reservas += r.confirmedReservations;
        cur.producir += r.recommendedProduction;
        map.set(r.date, cur);
      }
    }
    return Array.from(map.values());
  }, [forecasts]);

  const handleSavePlan = async () => {
    const itemsToSave = forecasts.flatMap((pf) =>
      pf.rows
        .filter((r) => r.recommendedProduction > 0)
        .map((r, idx) => ({
          planCode: generateSequentialCode('PLAN', productionPlans.length + idx),
          targetDate: r.date,
          productId: pf.productId,
          productName: pf.productName,
          estimatedDemand: r.estimatedFreeDemand,
          confirmedReservations: r.confirmedReservations,
          projectedAvailableStock: r.projectedAvailableStock,
          safetyStock: r.safetyStock,
          recommendedQty: r.recommendedProduction,
          plannedQty: r.recommendedProduction,
          confidenceLevel: r.confidenceLevel,
          notes: `Generado desde predicción (${horizonDays} días).`,
        }))
    );

    if (itemsToSave.length === 0) {
      setFeedback('El stock proyectado cubre la demanda actual; no se requiere producir unidades nuevas.');
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      await saveProductionPlans(ownerId, userEmail, itemsToSave);
      setFeedback(
        `Plan aprobado y guardado (${itemsToSave.length} partidas). Puedes registrar la producción real cuando estés listo.`
      );
    } finally {
      setSaving(false);
    }
  };

  if (products.filter((p) => p.status === 'activo').length === 0) {
    return (
      <EmptyState
        icon={BarChart3}
        title="Sin productos activos para planificar"
        description="Registra al menos un producto activo para habilitar la predicción de demanda y la planificación de producción."
        actionLabel="Ir a Productos"
        onAction={() => onNavigate('productos')}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Encabezado y Controles de Simulación */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 tracking-tight">
              PLANIFICACIÓN DE PRODUCCIÓN Y PREDICCIÓN DE DEMANDA
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Fórmula: Producción recomendada = máx(0, Demanda libre estimada + Reservas confirmadas + Stock de seguridad - Stock proyectado)
            </p>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={handleSavePlan}
            className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-2 whitespace-nowrap"
          >
            <ClipboardCheck className="w-4 h-4" />
            {saving ? 'Guardando...' : 'Generar Plan de Producción'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Horizonte de proyección
            </label>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {([1, 3, 7, 14] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setHorizonDays(d)}
                  className={`flex-1 py-1 text-xs font-medium rounded-md ${
                    horizonDays === d ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  {d}d
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Producto</label>
            <select
              value={selectedProductId}
              onChange={(e) => setSelectedProductId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
            >
              <option value="all">Todos los productos activos</option>
              {products
                .filter((p) => p.status === 'activo')
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Stock de seguridad
            </label>
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={useCustomSafety}
                onChange={(e) => setUseCustomSafety(e.target.checked)}
                title="Usar stock de seguridad personalizado"
                className="rounded border-slate-300"
              />
              <input
                type="number"
                min="0"
                disabled={!useCustomSafety}
                value={safetyStockOverride}
                onChange={(e) => setSafetyStockOverride(Number(e.target.value))}
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-lg font-mono disabled:bg-slate-50"
              />
            </div>
            <span className="text-[11px] text-slate-400">
              {useCustomSafety ? 'Personalizado' : 'Según mínimo de cada producto'}
            </span>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 flex flex-col justify-center">
            <span className="text-xs text-slate-500">Total recomendado ({horizonDays}d)</span>
            <span className="text-lg font-bold font-mono tabular-nums text-slate-900">
              {forecasts.reduce(
                (a, pf) => a + pf.rows.reduce((b, r) => b + r.recommendedProduction, 0),
                0
              )}{' '}
              uds
            </span>
          </div>
        </div>

        {feedback && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{feedback}</span>
          </div>
        )}
      </div>

      {/* Gráfico de Demanda Prevista */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Gráfico de Demanda Prevista y Producción Recomendada
          </h3>
          <p className="text-xs text-slate-500">
            Desglose diario entre venta libre estimada, reservas confirmadas y volumen recomendado a producir.
          </p>
        </div>
        <ResponsiveContainer width="100%" height={260}>
          <AreaChart data={aggregatedChartData}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis dataKey="dateLabel" tick={{ fontSize: 11, fill: '#64748b' }} />
            <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
            <Tooltip />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Area
              type="monotone"
              dataKey="ventaLibre"
              name="Demanda libre est."
              stackId="1"
              stroke="#0f172a"
              fill="#cbd5e1"
            />
            <Area
              type="monotone"
              dataKey="reservas"
              name="Reservas confirmadas"
              stackId="1"
              stroke="#d97706"
              fill="#fde68a"
            />
            <Area
              type="monotone"
              dataKey="producir"
              name="Producción recomendada"
              stroke="#16a34a"
              fill="#bbf7d0"
              fillOpacity={0.35}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>

      {/* Tabla de PLANIFICACIÓN DE PRODUCCIÓN por Producto */}
      {forecasts.map((pf) => (
        <div key={pf.productId} className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2.5">
                <h3 className="text-sm font-semibold text-slate-900">{pf.productName}</h3>
                <StatusText
                  tone={
                    pf.confidenceLevel === 'alta'
                      ? 'emerald'
                      : pf.confidenceLevel === 'media'
                      ? 'amber'
                      : 'rose'
                  }
                  label={`Confianza ${pf.confidenceLevel}`}
                />
              </div>
              <p className="text-xs text-slate-500 mt-1 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                <span>{pf.confidenceReason}</span>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
              <div>
                <span className="text-slate-500 block">Stock físico / disp.</span>
                <strong className="text-slate-900">
                  {pf.currentPhysicalStock} / {pf.currentAvailableStock} uds
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block">Prom. pond. libre</span>
                <strong className="text-slate-900">
                  {pf.weightedDailyFreeSales.toFixed(1)} uds/día
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block">Demanda 1d / 3d / 7d / 14d</span>
                <strong className="text-slate-900">
                  {pf.horizon1d} / {pf.horizon3d} / {pf.horizon7d} / {pf.horizon14d}
                </strong>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Fecha</th>
                  <th className="px-4 py-2.5 font-medium text-right">Demanda estimada</th>
                  <th className="px-4 py-2.5 font-medium text-right">Reservas</th>
                  <th className="px-4 py-2.5 font-medium text-right">
                    Stock disponible proyectado
                  </th>
                  <th className="px-4 py-2.5 font-medium text-right">Faltante / Sobrante est.</th>
                  <th className="px-4 py-2.5 font-medium text-right">Producción recomendada</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pf.rows.map((r) => (
                  <tr key={r.date} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-mono text-xs">
                      <span className="font-semibold text-slate-900">
                        {formatDisplayDate(r.date)}
                      </span>{' '}
                      <span className="text-slate-500">({r.weekdayName})</span>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {r.estimatedFreeDemand} uds
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-amber-700">
                      {r.confirmedReservations} uds
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {r.projectedAvailableStock} uds
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs">
                      {r.projectedShortage > 0 ? (
                        <span className="text-rose-700 font-semibold">
                          Faltan {r.projectedShortage}
                        </span>
                      ) : (
                        <span className="text-emerald-700">Sobran {r.projectedSurplus}</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-bold text-slate-900">
                      {r.recommendedProduction} uds
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}

      {/* Planes Guardados (Nunca ejecuta producción automáticamente sin confirmación) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">
            Planes de Producción Guardados ({productionPlans.length})
          </h3>
          <span className="text-xs text-slate-500">
            La producción real siempre se confirma manualmente en el módulo de Producción.
          </span>
        </div>
        {productionPlans.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Aún no has guardado planes de producción. Usa el botón &quot;Generar Plan de Producción&quot;.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Código / Fecha Obj.</th>
                  <th className="px-4 py-2.5 font-medium">Producto</th>
                  <th className="px-4 py-2.5 font-medium text-right">Demanda + Res.</th>
                  <th className="px-4 py-2.5 font-medium text-right">Planificado</th>
                  <th className="px-4 py-2.5 font-medium">Estado</th>
                  <th className="px-4 py-2.5 font-medium text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {productionPlans.slice(0, 20).map((pl) => (
                  <tr key={pl.id}>
                    <td className="px-4 py-2.5 font-mono text-xs">
                      <span className="font-semibold text-slate-900 block">{pl.planCode}</span>
                      <span className="text-slate-500">{formatDisplayDate(pl.targetDate)}</span>
                    </td>
                    <td className="px-4 py-2.5 text-slate-900">{pl.productName}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs">
                      {pl.estimatedDemand} + {pl.confirmedReservations}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-bold">
                      {pl.plannedQty} uds
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusText
                        tone={
                          pl.status === 'completado'
                            ? 'emerald'
                            : pl.status === 'cancelado'
                            ? 'rose'
                            : 'blue'
                        }
                        label={pl.status}
                      />
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-2">
                      {pl.status === 'aprobado' && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              updateProductionPlanStatus(ownerId, userEmail, pl, 'completado')
                            }
                            className="text-xs text-emerald-700 hover:underline"
                          >
                            Completado
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateProductionPlanStatus(ownerId, userEmail, pl, 'cancelado')
                            }
                            className="text-xs text-rose-600 hover:underline"
                          >
                            Cancelar
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
