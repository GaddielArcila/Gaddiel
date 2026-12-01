import React from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, BarChart3, Boxes, CalendarClock, TrendingUp } from 'lucide-react';
import type {
  CurrencyCode,
  Customer,
  ErpRole,
  InventoryMovement,
  Lot,
  NavModule,
  Product,
  Production,
  Reservation,
  Sale,
} from '../types/erp';
import {
  addDays,
  formatCurrency,
  formatDisplayDate,
  formatNumber,
  getMonthKey,
  getWeekdayNameEs,
  getWeekStart,
  resolvePeriodRange,
  type DashboardPeriodKey,
} from '../utils/formatters';
import { EmptyState } from './ui/DataTableControls';

const PERIOD_OPTIONS: Array<{ key: DashboardPeriodKey; label: string }> = [
  { key: 'hoy', label: 'Hoy' },
  { key: '7d', label: 'Últimos 7 días' },
  { key: '15d', label: 'Últimos 15 días' },
  { key: '30d', label: 'Últimos 30 días' },
  { key: 'este_mes', label: 'Este mes' },
  { key: 'mes_anterior', label: 'Mes anterior' },
  { key: 'personalizado', label: 'Personalizado' },
];

const CHART_COLORS = ['#0f172a', '#d97706', '#0284c7', '#16a34a', '#64748b', '#dc2626'];

export function DashboardView({
  today,
  currency,
  userRole = 'administrador',
  products,
  lots,
  productions,
  movements,
  sales,
  reservations,
  customers,
  onNavigate,
}: {
  today: string;
  currency: CurrencyCode;
  userRole?: ErpRole;
  products: Product[];
  lots: Lot[];
  productions: Production[];
  movements: InventoryMovement[];
  sales: Sale[];
  reservations: Reservation[];
  customers: Customer[];
  onNavigate: (m: NavModule) => void;
}) {
  const canOpenReservations = userRole === 'administrador' || userRole === 'caja';
  const [period, setPeriod] = React.useState<DashboardPeriodKey>('30d');
  const [customStart, setCustomStart] = React.useState(() => addDays(today, -14));
  const [customEnd, setCustomEnd] = React.useState(() => today);

  const range = React.useMemo(
    () => resolvePeriodRange(period, today, customStart, customEnd),
    [period, today, customStart, customEnd]
  );

  const weekStart = getWeekStart(today);
  const monthPrefix = today.slice(0, 7);
  const plus3Days = addDays(today, 3);

  const confirmedProductions = React.useMemo(
    () => productions.filter((p) => p.status === 'confirmada'),
    [productions]
  );
  const confirmedSales = React.useMemo(
    () => sales.filter((s) => s.status === 'confirmada'),
    [sales]
  );

  // Stock actual
  const activeLots = React.useMemo(() => lots.filter((l) => l.status !== 'anulado'), [lots]);
  const physicalStock = activeLots.reduce((acc, l) => acc + l.physicalStock, 0);
  const committedStock = activeLots.reduce((acc, l) => acc + l.committedStock, 0);
  const availableStock = activeLots.reduce((acc, l) => acc + l.availableStock, 0);

  // Productos con stock bajo
  const lowStockProducts = React.useMemo(() => {
    return products.filter((p) => {
      if (p.status !== 'activo') return false;
      const pAvail = activeLots
        .filter((l) => l.productId === p.id)
        .reduce((acc, l) => acc + l.availableStock, 0);
      return pAvail <= p.minStock;
    });
  }, [products, activeLots]);

  // Producción hoy y periodo
  const producedToday = confirmedProductions
    .filter((p) => p.productionDate === today)
    .reduce((acc, p) => acc + p.quantityProduced, 0);
  const producedPeriod = confirmedProductions
    .filter((p) => p.productionDate >= range.start && p.productionDate <= range.end)
    .reduce((acc, p) => acc + p.quantityProduced, 0);

  // Ventas hoy, semana, mes, periodo (sin duplicar reservas; sumamos ventas directas + reservas entregadas en su fecha de entrega real)
  const deliveredReservations = React.useMemo(
    () => reservations.filter((r) => r.deliveryStatus === 'entregada'),
    [reservations]
  );

  const sumCommercialForRange = (start: string, end: string) => {
    let units = 0;
    let revenue = 0;
    let cost = 0;
    let missingCost = false;

    for (const s of confirmedSales) {
      if (s.saleDate >= start && s.saleDate <= end) {
        units += s.items.reduce((a, it) => a + it.quantity, 0);
        revenue += s.total;
        cost += s.estimatedCostTotal;
        if (!s.hasCompleteCost) missingCost = true;
      }
    }

    for (const r of deliveredReservations) {
      const delDate = r.actualDeliveryDate || r.expectedDeliveryDate;
      if (delDate >= start && delDate <= end) {
        for (const it of r.items) {
          units += it.deliveredQuantity;
          cost += it.deliveredQuantity * it.unitCost;
          if (it.unitCost <= 0) missingCost = true;
        }
        revenue += r.total;
      }
    }

    return { units, revenue, cost, missingCost };
  };

  const todayCommercial = sumCommercialForRange(today, today);
  const weekCommercial = sumCommercialForRange(weekStart, today);
  const monthCommercial = sumCommercialForRange(`${monthPrefix}-01`, today);
  const periodCommercial = sumCommercialForRange(range.start, range.end);
  const prevPeriodCommercial = sumCommercialForRange(range.prevStart, range.prevEnd);

  const grossProfitPeriod = periodCommercial.revenue - periodCommercial.cost;
  const avgSalePricePeriod =
    periodCommercial.units > 0 ? periodCommercial.revenue / periodCommercial.units : 0;

  // Reservas KPIs
  const pendingReservationsList = reservations.filter(
    (r) => r.deliveryStatus !== 'entregada' && r.deliveryStatus !== 'cancelada'
  );
  const upcomingReservationsList = pendingReservationsList.filter(
    (r) => r.expectedDeliveryDate >= today && r.expectedDeliveryDate <= plus3Days
  );
  const overdueReservationsList = pendingReservationsList.filter(
    (r) => r.expectedDeliveryDate < today
  );

  // Clientes KPIs
  const totalCustomers = customers.length;
  const newCustomersPeriod = customers.filter(
    (c) => c.registeredDate >= range.start && c.registeredDate <= range.end
  ).length;

  // =========================================================================
  // DATOS PARA LOS 10 GRÁFICOS
  // =========================================================================
  // 1. Ventas por día + 4. Producidos vs Vendidos + 5. Ventas vs Reservas
  const dailyChartData = React.useMemo(() => {
    const map = new Map<
      string,
      {
        date: string;
        label: string;
        ventasMonto: number;
        unidadesVendidas: number;
        unidadesProducidas: number;
        reservasMonto: number;
      }
    >();

    // Generar días del rango (máx 60 días para legibilidad)
    let cursor = range.start;
    let guard = 0;
    while (cursor <= range.end && guard < 62) {
      map.set(cursor, {
        date: cursor,
        label: cursor.slice(5),
        ventasMonto: 0,
        unidadesVendidas: 0,
        unidadesProducidas: 0,
        reservasMonto: 0,
      });
      cursor = addDays(cursor, 1);
      guard += 1;
    }

    for (const s of confirmedSales) {
      const entry = map.get(s.saleDate);
      if (entry) {
        entry.ventasMonto += s.total;
        entry.unidadesVendidas += s.items.reduce((a, it) => a + it.quantity, 0);
      }
    }

    for (const p of confirmedProductions) {
      const entry = map.get(p.productionDate);
      if (entry) {
        entry.unidadesProducidas += p.quantityProduced;
      }
    }

    for (const r of reservations) {
      if (r.deliveryStatus === 'cancelada') continue;
      const entry = map.get(r.createdDate);
      if (entry) {
        entry.reservasMonto += r.total;
      }
      if (r.deliveryStatus === 'entregada') {
        const dDate = r.actualDeliveryDate || r.expectedDeliveryDate;
        const dEntry = map.get(dDate);
        if (dEntry) {
          dEntry.unidadesVendidas += r.items.reduce((a, it) => a + it.deliveredQuantity, 0);
        }
      }
    }

    return Array.from(map.values());
  }, [range, confirmedSales, confirmedProductions, reservations]);

  // 2. Ventas por semana
  const weeklyChartData = React.useMemo(() => {
    const weekMap = new Map<string, { week: string; monto: number; unidades: number }>();
    for (const s of confirmedSales) {
      if (s.saleDate < range.start || s.saleDate > range.end) continue;
      const wk = getWeekStart(s.saleDate);
      const cur = weekMap.get(wk) ?? { week: `Sem ${wk.slice(5)}`, monto: 0, unidades: 0 };
      cur.monto += s.total;
      cur.unidades += s.items.reduce((a, it) => a + it.quantity, 0);
      weekMap.set(wk, cur);
    }
    for (const r of deliveredReservations) {
      const d = r.actualDeliveryDate || r.expectedDeliveryDate;
      if (d < range.start || d > range.end) continue;
      const wk = getWeekStart(d);
      const cur = weekMap.get(wk) ?? { week: `Sem ${wk.slice(5)}`, monto: 0, unidades: 0 };
      cur.monto += r.total;
      cur.unidades += r.items.reduce((a, it) => a + it.deliveredQuantity, 0);
      weekMap.set(wk, cur);
    }
    return Array.from(weekMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([, v]) => v);
  }, [confirmedSales, deliveredReservations, range]);

  // 3. Ventas por mes (todos los meses con datos o últimos 6)
  const monthlyChartData = React.useMemo(() => {
    const mMap = new Map<string, { month: string; monto: number; unidades: number }>();
    for (const s of confirmedSales) {
      const mk = getMonthKey(s.saleDate);
      const cur = mMap.get(mk) ?? { month: mk, monto: 0, unidades: 0 };
      cur.monto += s.total;
      cur.unidades += s.items.reduce((a, it) => a + it.quantity, 0);
      mMap.set(mk, cur);
    }
    for (const r of deliveredReservations) {
      const d = r.actualDeliveryDate || r.expectedDeliveryDate;
      const mk = getMonthKey(d);
      const cur = mMap.get(mk) ?? { month: mk, monto: 0, unidades: 0 };
      cur.monto += r.total;
      cur.unidades += r.items.reduce((a, it) => a + it.deliveredQuantity, 0);
      mMap.set(mk, cur);
    }
    return Array.from(mMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-12)
      .map(([, v]) => v);
  }, [confirmedSales, deliveredReservations]);

  // 6. Evolución del inventario (reconstruida desde movimientos reales)
  const inventoryEvolutionData = React.useMemo(() => {
    const dayNet = new Map<string, number>();
    const sorted = [...movements].sort((a, b) => a.movementDate.localeCompare(b.movementDate));
    let running = 0;
    for (const m of sorted) {
      const isIn =
        m.type === 'entrada_produccion' ||
        m.type === 'ajuste_positivo' ||
        m.type === 'devolucion' ||
        (m.type === 'anulacion' && m.stockAfter > m.stockBefore);
      running += isIn ? m.quantity : -m.quantity;
      dayNet.set(m.movementDate, Math.max(0, running));
    }
    return Array.from(dayNet.entries())
      .filter(([d]) => d >= range.start && d <= range.end)
      .map(([d, stock]) => ({ date: d.slice(5), stock }));
  }, [movements, range]);

  // 7. Productos más vendidos
  const topProductsData = React.useMemo(() => {
    const pMap = new Map<string, { name: string; unidades: number; ingresos: number }>();
    for (const s of confirmedSales) {
      if (s.saleDate < range.start || s.saleDate > range.end) continue;
      for (const it of s.items) {
        const cur = pMap.get(it.productId) ?? {
          name: it.productName,
          unidades: 0,
          ingresos: 0,
        };
        cur.unidades += it.quantity;
        cur.ingresos += it.subtotal;
        pMap.set(it.productId, cur);
      }
    }
    for (const r of deliveredReservations) {
      const d = r.actualDeliveryDate || r.expectedDeliveryDate;
      if (d < range.start || d > range.end) continue;
      for (const it of r.items) {
        const cur = pMap.get(it.productId) ?? {
          name: it.productName,
          unidades: 0,
          ingresos: 0,
        };
        cur.unidades += it.deliveredQuantity;
        cur.ingresos += it.deliveredQuantity * it.agreedUnitPrice;
        pMap.set(it.productId, cur);
      }
    }
    return Array.from(pMap.values())
      .sort((a, b) => b.unidades - a.unidades)
      .slice(0, 6);
  }, [confirmedSales, deliveredReservations, range]);

  // 8. Distribución de ventas por precio unitario
  const priceDistributionData = React.useMemo(() => {
    const priceBuckets = new Map<string, { priceLabel: string; unidades: number }>();
    for (const s of confirmedSales) {
      if (s.saleDate < range.start || s.saleDate > range.end) continue;
      for (const it of s.items) {
        const key = it.unitPrice.toFixed(2);
        const cur = priceBuckets.get(key) ?? {
          priceLabel: formatCurrency(it.unitPrice, currency),
          unidades: 0,
        };
        cur.unidades += it.quantity;
        priceBuckets.set(key, cur);
      }
    }
    for (const r of deliveredReservations) {
      const d = r.actualDeliveryDate || r.expectedDeliveryDate;
      if (d < range.start || d > range.end) continue;
      for (const it of r.items) {
        const key = it.agreedUnitPrice.toFixed(2);
        const cur = priceBuckets.get(key) ?? {
          priceLabel: formatCurrency(it.agreedUnitPrice, currency),
          unidades: 0,
        };
        cur.unidades += it.deliveredQuantity;
        priceBuckets.set(key, cur);
      }
    }
    return Array.from(priceBuckets.values()).sort((a, b) => b.unidades - a.unidades);
  }, [confirmedSales, deliveredReservations, range, currency]);

  // 9. Demanda por día de la semana
  const weekdayDemandData = React.useMemo(() => {
    const order = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
    const map = new Map<string, number>();
    order.forEach((d) => map.set(d, 0));

    for (const s of confirmedSales) {
      if (s.saleDate < range.start || s.saleDate > range.end) continue;
      const wd = getWeekdayNameEs(s.saleDate);
      map.set(wd, (map.get(wd) ?? 0) + s.items.reduce((a, it) => a + it.quantity, 0));
    }
    for (const r of deliveredReservations) {
      const d = r.actualDeliveryDate || r.expectedDeliveryDate;
      if (d < range.start || d > range.end) continue;
      const wd = getWeekdayNameEs(d);
      map.set(wd, (map.get(wd) ?? 0) + r.items.reduce((a, it) => a + it.deliveredQuantity, 0));
    }

    return order.map((day) => ({
      day: day.slice(0, 3),
      unidades: map.get(day) ?? 0,
    }));
  }, [confirmedSales, deliveredReservations, range]);

  // 10. Comparación entre periodos
  const periodComparisonData = [
    {
      metric: 'Ingresos',
      actual: Number(periodCommercial.revenue.toFixed(2)),
      anterior: Number(prevPeriodCommercial.revenue.toFixed(2)),
    },
    {
      metric: 'Unidades',
      actual: periodCommercial.units,
      anterior: prevPeriodCommercial.units,
    },
  ];

  const hasAnyData =
    products.length > 0 ||
    productions.length > 0 ||
    sales.length > 0 ||
    reservations.length > 0;

  return (
    <div className="space-y-6">
      {/* Selector de Periodo */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {PERIOD_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setPeriod(opt.key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                period === opt.key
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {period === 'personalizado' ? (
            <>
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono"
              />
              <span className="text-slate-400">a</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono"
              />
            </>
          ) : (
            <span className="text-slate-500 font-mono tabular-nums">
              {formatDisplayDate(range.start)} — {formatDisplayDate(range.end)}
            </span>
          )}
        </div>
      </div>

      {/* Alertas Operativas Reales */}
      {(lowStockProducts.length > 0 || overdueReservationsList.length > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {lowStockProducts.length > 0 && (
            <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-amber-900">
                    {lowStockProducts.length} producto(s) con stock bajo o agotado
                  </p>
                  <p className="text-xs text-amber-800 mt-0.5">
                    {lowStockProducts.map((p) => p.name).slice(0, 3).join(', ')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('inventario')}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-amber-300 text-amber-900 rounded-lg hover:bg-amber-100 whitespace-nowrap shrink-0"
              >
                Ver inventario
              </button>
            </div>
          )}

          {overdueReservationsList.length > 0 && (
            <div className="bg-rose-50/70 border border-rose-200 rounded-xl p-4 flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <CalendarClock className="w-5 h-5 text-rose-700 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-rose-900">
                    {overdueReservationsList.length} reserva(s) atrasada(s)
                  </p>
                  <p className="text-xs text-rose-800 mt-0.5">
                    Fecha de entrega prevista anterior a hoy ({formatDisplayDate(today)}).
                  </p>
                </div>
              </div>
              {canOpenReservations && (
                <button
                  type="button"
                  onClick={() => onNavigate('reservas')}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-rose-300 text-rose-900 rounded-lg hover:bg-rose-100 whitespace-nowrap shrink-0"
                >
                  Atender reservas
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {!hasAnyData ? (
        <EmptyState
          icon={TrendingUp}
          title="Tu ERP está conectado y listo para operar"
          description="Comienza registrando tus variedades de panetón en el catálogo para poder ingresar lotes de producción, controlar el inventario, registrar ventas y planificar la demanda."
          actionLabel="Registrar primer producto"
          onAction={() => onNavigate('productos')}
        />
      ) : (
        <>
          {/* 18 INDICADORES KPI */}
          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-slate-800">
              Indicadores Clave de Operación (18 KPIs)
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <KpiCard label="1. Producidos hoy" value={`${formatNumber(producedToday)} uds`} />
              <KpiCard label="2. Producidos periodo" value={`${formatNumber(producedPeriod)} uds`} />
              <KpiCard label="3. Stock físico actual" value={`${formatNumber(physicalStock)} uds`} />
              <KpiCard
                label="4. Stock comprometido"
                value={`${formatNumber(committedStock)} uds`}
                tone={committedStock > 0 ? 'amber' : 'neutral'}
              />
              <KpiCard
                label="5. Stock disponible real"
                value={`${formatNumber(availableStock)} uds`}
                tone={availableStock > 0 ? 'emerald' : 'rose'}
              />
              <KpiCard
                label="6. Vendidos hoy"
                value={`${formatNumber(todayCommercial.units)} uds`}
              />

              <KpiCard
                label="7. Ventas del día"
                value={formatCurrency(todayCommercial.revenue, currency)}
              />
              <KpiCard
                label="8. Ventas de la semana"
                value={formatCurrency(weekCommercial.revenue, currency)}
              />
              <KpiCard
                label="9. Ventas del mes"
                value={formatCurrency(monthCommercial.revenue, currency)}
              />
              <KpiCard
                label="10. Reservas pendientes"
                value={String(pendingReservationsList.length)}
              />
              <KpiCard
                label="11. Próximas a entregar (3d)"
                value={String(upcomingReservationsList.length)}
                tone={upcomingReservationsList.length > 0 ? 'amber' : 'neutral'}
              />
              <KpiCard
                label="12. Reservas atrasadas"
                value={String(overdueReservationsList.length)}
                tone={overdueReservationsList.length > 0 ? 'rose' : 'neutral'}
              />

              <KpiCard
                label="13. Panetones disponibles"
                value={`${formatNumber(availableStock)} uds`}
              />
              <KpiCard
                label="14. Stock bajo (productos)"
                value={String(lowStockProducts.length)}
                tone={lowStockProducts.length > 0 ? 'rose' : 'emerald'}
              />
              <KpiCard label="15. Clientes registrados" value={String(totalCustomers)} />
              <KpiCard label="16. Clientes nuevos periodo" value={String(newCustomersPeriod)} />
              <KpiCard
                label="17. Ganancia bruta est."
                value={formatCurrency(grossProfitPeriod, currency)}
                sub={periodCommercial.missingCost ? 'Faltan costos en algunos ítems' : 'Con costo completo'}
                tone={grossProfitPeriod >= 0 ? 'emerald' : 'rose'}
              />
              <KpiCard
                label="18. Precio promedio / ud"
                value={formatCurrency(avgSalePricePeriod, currency)}
                sub={`${formatNumber(periodCommercial.units)} uds en periodo`}
              />
            </div>
          </section>

          {/* 10 GRÁFICOS ANALÍTICOS */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <ChartCard title="1. Ventas por día" subtitle="Ingresos diarios en el periodo">
              <ResponsiveContainer width="100%" height={230}>
                <AreaChart data={dailyChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip />
                  <Area
                    type="monotone"
                    dataKey="ventasMonto"
                    name="Ventas"
                    stroke="#0f172a"
                    fill="#cbd5e1"
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </ChartCard>

            <ChartCard title="2. Ventas por semana" subtitle="Agrupación semanal en el periodo">
              <ResponsiveContainer width="100%" height={230}>
                <BarChart data={weeklyChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="week" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip />
                  <Bar dataKey="monto" name="Ventas" fill="#0f172a" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>

            <ChartCard title="3. Ventas por mes" subtitle="Histórico mensual acumulado">
              <ResponsiveContainer width="100%" height={230}>
                <BarChart data={monthlyChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip />
                  <Bar dataKey="monto" name="Ingresos" fill="#d97706" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>

            <ChartCard
              title="4. Panetones producidos vs vendidos"
              subtitle="Comparación diaria en unidades"
            >
              <ResponsiveContainer width="100%" height={230}>
                <BarChart data={dailyChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar
                    dataKey="unidadesProducidas"
                    name="Producidos"
                    fill="#0284c7"
                    radius={[3, 3, 0, 0]}
                  />
                  <Bar
                    dataKey="unidadesVendidas"
                    name="Vendidos"
                    fill="#16a34a"
                    radius={[3, 3, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>

            <ChartCard title="5. Ventas directas vs reservas creadas" subtitle="Monto diario">
              <ResponsiveContainer width="100%" height={230}>
                <LineChart data={dailyChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Line
                    type="monotone"
                    dataKey="ventasMonto"
                    name="Ventas directas"
                    stroke="#0f172a"
                    strokeWidth={2}
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="reservasMonto"
                    name="Reservas"
                    stroke="#d97706"
                    strokeWidth={2}
                    dot={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </ChartCard>

            <ChartCard title="6. Evolución del inventario" subtitle="Stock acumulado por movimientos">
              {inventoryEvolutionData.length === 0 ? (
                <NoChartData icon={Boxes} message="Sin movimientos en este rango." />
              ) : (
                <ResponsiveContainer width="100%" height={230}>
                  <AreaChart data={inventoryEvolutionData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                    <Tooltip />
                    <Area
                      type="monotone"
                      dataKey="stock"
                      name="Unidades en stock"
                      stroke="#0284c7"
                      fill="#e0f2fe"
                      strokeWidth={2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </ChartCard>

            <ChartCard title="7. Productos más vendidos" subtitle="Unidades en el periodo">
              {topProductsData.length === 0 ? (
                <NoChartData icon={BarChart3} message="Sin ventas en el periodo." />
              ) : (
                <ResponsiveContainer width="100%" height={230}>
                  <BarChart data={topProductsData} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis type="number" tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={120}
                      tick={{ fontSize: 11, fill: '#334155' }}
                    />
                    <Tooltip />
                    <Bar dataKey="unidades" name="Unidades" fill="#0f172a" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </ChartCard>

            <ChartCard
              title="8. Distribución de ventas por precio"
              subtitle="Unidades vendidas por tarifa unitaria"
            >
              {priceDistributionData.length === 0 ? (
                <NoChartData icon={BarChart3} message="Sin datos de precios en el periodo." />
              ) : (
                <ResponsiveContainer width="100%" height={230}>
                  <PieChart>
                    <Pie
                      data={priceDistributionData}
                      dataKey="unidades"
                      nameKey="priceLabel"
                      cx="50%"
                      cy="50%"
                      innerRadius={45}
                      outerRadius={80}
                      paddingAngle={2}
                    >
                      {priceDistributionData.map((_, idx) => (
                        <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </ChartCard>

            <ChartCard
              title="9. Demanda por día de la semana"
              subtitle="Unidades vendidas por día"
            >
              <ResponsiveContainer width="100%" height={230}>
                <BarChart data={weekdayDemandData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip />
                  <Bar dataKey="unidades" name="Unidades" fill="#16a34a" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>

            <ChartCard
              title="10. Comparación entre periodos"
              subtitle={`Actual (${formatDisplayDate(range.start)}–${formatDisplayDate(
                range.end
              )}) vs Anterior`}
            >
              <ResponsiveContainer width="100%" height={230}>
                <BarChart data={periodComparisonData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="metric" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="actual" name="Periodo actual" fill="#0f172a" radius={[4, 4, 0, 0]} />
                  <Bar
                    dataKey="anterior"
                    name="Periodo anterior"
                    fill="#94a3b8"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>
          </section>
        </>
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  sub,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: 'neutral' | 'emerald' | 'amber' | 'rose';
}) {
  const valueTone =
    tone === 'emerald'
      ? 'text-emerald-700'
      : tone === 'amber'
      ? 'text-amber-700'
      : tone === 'rose'
      ? 'text-rose-700'
      : 'text-slate-900';

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-col justify-between">
      <span className="text-xs text-slate-500 leading-snug">{label}</span>
      <span className={`text-lg font-bold font-mono tabular-nums mt-1.5 ${valueTone}`}>
        {value}
      </span>
      {sub && <span className="text-[11px] text-slate-400 mt-1 truncate">{sub}</span>}
    </div>
  );
}

function ChartCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
      <div>
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        <p className="text-xs text-slate-500">{subtitle}</p>
      </div>
      <div>{children}</div>
    </div>
  );
}

function NoChartData({
  icon: Icon,
  message,
}: {
  icon: React.ComponentType<{ className?: string }>;
  message: string;
}) {
  return (
    <div className="h-[230px] flex flex-col items-center justify-center text-slate-400 text-xs gap-2">
      <Icon className="w-6 h-6" />
      <span>{message}</span>
    </div>
  );
}
