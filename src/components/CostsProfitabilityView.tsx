import React from 'react';
import { AlertTriangle, Calculator } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { CurrencyCode, NavModule, Product, Production, Reservation, Sale } from '../types/erp';
import { formatCurrency, formatDisplayDate } from '../utils/formatters';
import { EmptyState, StatusText } from './ui/DataTableControls';

export function CostsProfitabilityView({
  currency,
  products,
  productions,
  sales,
  reservations,
  onNavigate,
}: {
  currency: CurrencyCode;
  products: Product[];
  productions: Production[];
  sales: Sale[];
  reservations: Reservation[];
  onNavigate: (m: NavModule) => void;
}) {
  const confirmedProductions = productions.filter((p) => p.status === 'confirmada');
  const confirmedSales = sales.filter((s) => s.status === 'confirmada');
  const deliveredReservations = reservations.filter((r) => r.deliveryStatus === 'entregada');

  const productProfitability = React.useMemo(() => {
    return products.map((p) => {
      let unitsSold = 0;
      let revenue = 0;
      let knownCost = 0;
      let hasIncompleteCosts = false;

      for (const s of confirmedSales) {
        for (const it of s.items) {
          if (it.productId === p.id) {
            unitsSold += it.quantity;
            revenue += it.subtotal;
            if (it.unitCost > 0) {
              knownCost += it.quantity * it.unitCost;
            } else {
              hasIncompleteCosts = true;
            }
          }
        }
      }

      for (const r of deliveredReservations) {
        for (const it of r.items) {
          if (it.productId === p.id) {
            unitsSold += it.deliveredQuantity;
            revenue += it.deliveredQuantity * it.agreedUnitPrice;
            if (it.unitCost > 0) {
              knownCost += it.deliveredQuantity * it.unitCost;
            } else {
              hasIncompleteCosts = true;
            }
          }
        }
      }

      // Costo promedio real de producción registrada
      const prodOrders = confirmedProductions.filter(
        (pr) => pr.productId === p.id && pr.hasCostData
      );
      const totalProdCost = prodOrders.reduce((a, pr) => a + pr.totalCost, 0);
      const totalProdQty = prodOrders.reduce((a, pr) => a + pr.quantityProduced, 0);
      const avgRealUnitCost = totalProdQty > 0 ? totalProdCost / totalProdQty : p.estimatedCost;

      const grossProfit = revenue - knownCost;
      const marginPct = revenue > 0 && !hasIncompleteCosts ? (grossProfit / revenue) * 100 : null;
      const unitMargin =
        avgRealUnitCost > 0 ? p.suggestedPrice - avgRealUnitCost : null;
      const negativePriceAlert = avgRealUnitCost > 0 && p.suggestedPrice < avgRealUnitCost;

      return {
        product: p,
        unitsSold,
        revenue,
        knownCost,
        hasIncompleteCosts,
        grossProfit,
        marginPct,
        avgRealUnitCost,
        unitMargin,
        negativePriceAlert,
      };
    });
  }, [products, confirmedSales, deliveredReservations, confirmedProductions]);

  const totalRevenue = productProfitability.reduce((a, r) => a + r.revenue, 0);
  const totalKnownCost = productProfitability.reduce((a, r) => a + r.knownCost, 0);
  const anyIncomplete = productProfitability.some((r) => r.unitsSold > 0 && r.hasIncompleteCosts);
  const totalGrossProfit = totalRevenue - totalKnownCost;
  const globalMarginPct =
    totalRevenue > 0 && !anyIncomplete ? (totalGrossProfit / totalRevenue) * 100 : null;

  const chartData = productProfitability
    .filter((r) => r.revenue > 0 || r.knownCost > 0)
    .map((r) => ({
      name: r.product.name,
      ingresos: Number(r.revenue.toFixed(2)),
      costos: Number(r.knownCost.toFixed(2)),
      ganancia: Number(r.grossProfit.toFixed(2)),
    }));

  if (products.length === 0) {
    return (
      <EmptyState
        icon={Calculator}
        title="Sin productos para analizar rentabilidad"
        description="Registra tus productos y lotes de producción con sus costos para visualizar márgenes reales y rentabilidad."
        actionLabel="Ir a Productos"
        onAction={() => onNavigate('productos')}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs text-slate-500 block">Ingresos netos acumulados</span>
          <span className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1 block">
            {formatCurrency(totalRevenue, currency)}
          </span>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs text-slate-500 block">Costos directos registrados</span>
          <span className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1 block">
            {formatCurrency(totalKnownCost, currency)}
          </span>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs text-slate-500 block">Ganancia bruta estimada</span>
          <span className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1 block">
            {formatCurrency(totalGrossProfit, currency)}
          </span>
          {anyIncomplete && (
            <span className="text-[11px] text-amber-700">Estimación incompleta (faltan costos)</span>
          )}
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs text-slate-500 block">Margen bruto global</span>
          <span className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1 block">
            {globalMarginPct !== null ? `${globalMarginPct.toFixed(1)}%` : 'Incompleto'}
          </span>
        </div>
      </div>

      {anyIncomplete && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-xs text-amber-900 flex items-center gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
          <span>
            Existen ventas o entregas cuyo lote/producto no tenía costo registrado. Los márgenes
            marcados como incompletos no inventan rentabilidad; completa los costos en Producción o
            Productos.
          </span>
        </div>
      )}

      {/* Tabla de Rentabilidad por Producto */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">Rentabilidad por Producto</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-medium">Producto</th>
                <th className="px-4 py-3 font-medium text-right">Precio Sug.</th>
                <th className="px-4 py-3 font-medium text-right">Costo Unit. Ref.</th>
                <th className="px-4 py-3 font-medium text-right">Margen Unit.</th>
                <th className="px-4 py-3 font-medium text-right">Total Vendido</th>
                <th className="px-4 py-3 font-medium text-right">Ingresos</th>
                <th className="px-4 py-3 font-medium text-right">Costos Est.</th>
                <th className="px-4 py-3 font-medium text-right">Ganancia Bruta</th>
                <th className="px-4 py-3 font-medium text-right">Margen %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {productProfitability.map((row) => (
                <tr key={row.product.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3">
                    <span className="font-medium text-slate-900 block">{row.product.name}</span>
                    {row.negativePriceAlert && (
                      <StatusText tone="rose" label="Precio < Costo" />
                    )}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {formatCurrency(row.product.suggestedPrice, currency)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {row.avgRealUnitCost > 0
                      ? formatCurrency(row.avgRealUnitCost, currency)
                      : 'Sin costo'}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {row.unitMargin !== null
                      ? formatCurrency(row.unitMargin, currency)
                      : '—'}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {row.unitsSold} uds
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {formatCurrency(row.revenue, currency)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {row.hasIncompleteCosts
                      ? 'Incompleto'
                      : formatCurrency(row.knownCost, currency)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                    {row.hasIncompleteCosts
                      ? 'Est. incompleta'
                      : formatCurrency(row.grossProfit, currency)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                    {row.marginPct !== null ? `${row.marginPct.toFixed(1)}%` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {chartData.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">
            Ingresos, Costos y Ganancia Bruta por Producto
          </h3>
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#64748b' }} />
              <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
              <Tooltip />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="ingresos" name="Ingresos" fill="#0f172a" radius={[3, 3, 0, 0]} />
              <Bar dataKey="costos" name="Costos" fill="#94a3b8" radius={[3, 3, 0, 0]} />
              <Bar dataKey="ganancia" name="Ganancia" fill="#16a34a" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* Desglose de Costos por Lote de Producción */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">
            Costos Reales por Lote de Producción
          </h3>
        </div>
        {confirmedProductions.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No hay lotes de producción registrados aún.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Lote / Fecha</th>
                  <th className="px-4 py-2.5 font-medium">Producto</th>
                  <th className="px-4 py-2.5 font-medium text-right">Cant.</th>
                  <th className="px-4 py-2.5 font-medium text-right">Ingredientes</th>
                  <th className="px-4 py-2.5 font-medium text-right">Empaques</th>
                  <th className="px-4 py-2.5 font-medium text-right">Mano Obra</th>
                  <th className="px-4 py-2.5 font-medium text-right">Otros</th>
                  <th className="px-4 py-2.5 font-medium text-right">Total Lote</th>
                  <th className="px-4 py-2.5 font-medium text-right">Costo Unit.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {confirmedProductions.slice(0, 20).map((pr) => (
                  <tr key={pr.id}>
                    <td className="px-4 py-2.5 font-mono text-xs">
                      <span className="block font-semibold text-slate-900">{pr.lotCode}</span>
                      <span className="text-slate-500">{formatDisplayDate(pr.productionDate)}</span>
                    </td>
                    <td className="px-4 py-2.5 text-slate-800">{pr.productName}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {pr.quantityProduced}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs">
                      {formatCurrency(pr.costBreakdown.ingredients, currency)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs">
                      {formatCurrency(pr.costBreakdown.packaging, currency)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs">
                      {formatCurrency(pr.costBreakdown.labor, currency)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs">
                      {formatCurrency(pr.costBreakdown.other, currency)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                      {pr.hasCostData ? formatCurrency(pr.totalCost, currency) : 'Sin costo'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {pr.hasCostData ? formatCurrency(pr.unitCost, currency) : '—'}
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
