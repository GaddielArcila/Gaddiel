import React from 'react';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import type {
  BusinessSettings,
  CurrencyCode,
  Customer,
  InventoryMovement,
  Lot,
  Product,
  Production,
  ProductionPlan,
  Reservation,
  Sale,
} from '../types/erp';
import { exportReportToExcel, exportReportToPDF } from '../utils/exports';
import { computeDemandForecast } from '../utils/forecasting';
import { addDays, formatCurrency, formatDisplayDate } from '../utils/formatters';

type ReportKey =
  | 'ventas_dia'
  | 'ventas_periodo'
  | 'ventas_producto'
  | 'ventas_cliente'
  | 'produccion_periodo'
  | 'inventario_actual'
  | 'movimientos_inventario'
  | 'reservas_todas'
  | 'reservas_pendientes'
  | 'reservas_entregadas'
  | 'clientes_frecuentes'
  | 'productos_mas_vendidos'
  | 'ganancias_estimadas'
  | 'costos'
  | 'pagos_recibidos'
  | 'deudas_pendientes'
  | 'prediccion_demanda'
  | 'plan_produccion';

const REPORT_CATALOG: Array<{ key: ReportKey; label: string; category: string }> = [
  { key: 'ventas_dia', label: '1. Ventas por día', category: 'Ventas' },
  { key: 'ventas_periodo', label: '2. Ventas por periodo (detalle)', category: 'Ventas' },
  { key: 'ventas_producto', label: '3. Ventas por producto', category: 'Ventas' },
  { key: 'ventas_cliente', label: '4. Ventas por cliente', category: 'Ventas' },
  { key: 'produccion_periodo', label: '5. Producción por periodo', category: 'Producción' },
  { key: 'inventario_actual', label: '6. Inventario actual (lotes)', category: 'Inventario' },
  { key: 'movimientos_inventario', label: '7. Movimientos de inventario (Kardex)', category: 'Inventario' },
  { key: 'reservas_todas', label: '8. Reservas (todas)', category: 'Reservas' },
  { key: 'reservas_pendientes', label: '9. Reservas pendientes', category: 'Reservas' },
  { key: 'reservas_entregadas', label: '10. Reservas entregadas', category: 'Reservas' },
  { key: 'clientes_frecuentes', label: '11. Clientes frecuentes y VIP', category: 'Clientes' },
  { key: 'productos_mas_vendidos', label: '12. Productos más vendidos', category: 'Analítica' },
  { key: 'ganancias_estimadas', label: '13. Ganancias estimadas', category: 'Finanzas' },
  { key: 'costos', label: '14. Costos de producción', category: 'Finanzas' },
  { key: 'pagos_recibidos', label: '15. Pagos recibidos', category: 'Finanzas' },
  { key: 'deudas_pendientes', label: '16. Deudas pendientes', category: 'Finanzas' },
  { key: 'prediccion_demanda', label: '17. Predicción de demanda (7 días)', category: 'Planificación' },
  { key: 'plan_produccion', label: '18. Plan de producción guardado', category: 'Planificación' },
];

export function ReportsView({
  today,
  currency,
  settings,
  products,
  lots,
  productions,
  movements,
  customers,
  sales,
  reservations,
  productionPlans,
}: {
  today: string;
  currency: CurrencyCode;
  settings: BusinessSettings | null;
  products: Product[];
  lots: Lot[];
  productions: Production[];
  movements: InventoryMovement[];
  customers: Customer[];
  sales: Sale[];
  reservations: Reservation[];
  productionPlans: ProductionPlan[];
}) {
  const [selectedReport, setSelectedReport] = React.useState<ReportKey>('ventas_dia');
  const [startDate, setStartDate] = React.useState(() => addDays(today, -30));
  const [endDate, setEndDate] = React.useState(() => today);
  const [productFilter, setProductFilter] = React.useState('all');
  const [customerFilter, setCustomerFilter] = React.useState('all');
  const [statusFilter, setStatusFilter] = React.useState('all');

  const reportData = React.useMemo((): {
    title: string;
    headers: string[];
    rows: (string | number)[][];
  } => {
    const inDateRange = (d: string) => (!d ? true : d >= startDate && d <= endDate);
    const activeSales = sales.filter(
      (s) =>
        inDateRange(s.saleDate) &&
        (statusFilter === 'all' || s.status === statusFilter) &&
        (customerFilter === 'all' || s.customerId === customerFilter) &&
        (productFilter === 'all' || s.items.some((it) => it.productId === productFilter))
    );

    const activeRes = reservations.filter(
      (r) =>
        inDateRange(r.createdDate) &&
        (customerFilter === 'all' || r.customerId === customerFilter) &&
        (productFilter === 'all' || r.items.some((it) => it.productId === productFilter))
    );

    switch (selectedReport) {
      case 'ventas_dia': {
        const byDay = new Map<string, { ops: number; units: number; total: number; paid: number }>();
        for (const s of activeSales.filter((x) => x.status === 'confirmada')) {
          const cur = byDay.get(s.saleDate) ?? { ops: 0, units: 0, total: 0, paid: 0 };
          cur.ops += 1;
          cur.units += s.items.reduce((a, it) => a + it.quantity, 0);
          cur.total += s.total;
          cur.paid += s.paidAmount;
          byDay.set(s.saleDate, cur);
        }
        return {
          title: 'Ventas por Día',
          headers: ['Fecha', 'Operaciones', 'Unidades', `Total (${currency})`, `Cobrado (${currency})`],
          rows: Array.from(byDay.entries())
            .sort((a, b) => b[0].localeCompare(a[0]))
            .map(([d, v]) => [
              formatDisplayDate(d),
              v.ops,
              v.units,
              Number(v.total.toFixed(2)),
              Number(v.paid.toFixed(2)),
            ]),
        };
      }

      case 'ventas_periodo': {
        return {
          title: 'Ventas por Periodo',
          headers: ['N° Venta', 'Fecha', 'Cliente', 'Método', 'Estado', 'Total', 'Pagado', 'Deuda'],
          rows: activeSales.map((s) => [
            s.saleNumber,
            formatDisplayDate(s.saleDate),
            s.customerName,
            s.paymentMethod,
            s.status,
            Number(s.total.toFixed(2)),
            Number(s.paidAmount.toFixed(2)),
            Number(s.pendingDebt.toFixed(2)),
          ]),
        };
      }

      case 'ventas_producto': {
        const map = new Map<string, { name: string; qty: number; rev: number }>();
        for (const s of activeSales.filter((x) => x.status === 'confirmada')) {
          for (const it of s.items) {
            if (productFilter !== 'all' && it.productId !== productFilter) continue;
            const cur = map.get(it.productId) ?? { name: it.productName, qty: 0, rev: 0 };
            cur.qty += it.quantity;
            cur.rev += it.subtotal;
            map.set(it.productId, cur);
          }
        }
        return {
          title: 'Ventas por Producto',
          headers: ['Producto', 'Unidades Vendidas', `Ingresos (${currency})`],
          rows: Array.from(map.values())
            .sort((a, b) => b.rev - a.rev)
            .map((v) => [v.name, v.qty, Number(v.rev.toFixed(2))]),
        };
      }

      case 'ventas_cliente': {
        const map = new Map<string, { name: string; ops: number; total: number; debt: number }>();
        for (const s of activeSales.filter((x) => x.status === 'confirmada')) {
          const key = s.customerId || s.customerName;
          const cur = map.get(key) ?? { name: s.customerName, ops: 0, total: 0, debt: 0 };
          cur.ops += 1;
          cur.total += s.total;
          cur.debt += s.pendingDebt;
          map.set(key, cur);
        }
        return {
          title: 'Ventas por Cliente',
          headers: ['Cliente', 'Compras', `Total (${currency})`, `Deuda Pendiente (${currency})`],
          rows: Array.from(map.values())
            .sort((a, b) => b.total - a.total)
            .map((v) => [v.name, v.ops, Number(v.total.toFixed(2)), Number(v.debt.toFixed(2))]),
        };
      }

      case 'produccion_periodo': {
        const rows = productions
          .filter(
            (p) =>
              inDateRange(p.productionDate) &&
              (productFilter === 'all' || p.productId === productFilter) &&
              (statusFilter === 'all' || p.status === statusFilter)
          )
          .map((p) => [
            p.productionCode,
            p.lotCode,
            formatDisplayDate(p.productionDate),
            p.productName,
            p.quantityProduced,
            Number(p.totalCost.toFixed(2)),
            Number(p.unitCost.toFixed(2)),
            p.status,
          ]);
        return {
          title: 'Producción por Periodo',
          headers: ['Código', 'Lote', 'Fecha', 'Producto', 'Cantidad', 'Costo Total', 'Costo Unit.', 'Estado'],
          rows,
        };
      }

      case 'inventario_actual': {
        const rows = lots
          .filter(
            (l) =>
              (productFilter === 'all' || l.productId === productFilter) &&
              (statusFilter === 'all' || l.status === statusFilter)
          )
          .map((l) => [
            l.lotCode,
            l.productName,
            l.variant,
            formatDisplayDate(l.productionDate),
            l.physicalStock,
            l.committedStock,
            l.availableStock,
            l.location,
            l.status,
          ]);
        return {
          title: 'Inventario Actual por Lotes',
          headers: ['Lote', 'Producto', 'Variante', 'F. Prod.', 'Físico', 'Comprometido', 'Disponible', 'Ubicación', 'Estado'],
          rows,
        };
      }

      case 'movimientos_inventario': {
        const rows = movements
          .filter(
            (m) =>
              inDateRange(m.movementDate) &&
              (productFilter === 'all' || m.productId === productFilter)
          )
          .map((m) => [
            m.movementCode,
            formatDisplayDate(m.movementDate),
            m.productName,
            m.lotCode,
            m.type,
            m.quantity,
            m.stockBefore,
            m.stockAfter,
            m.reason,
          ]);
        return {
          title: 'Movimientos de Inventario (Kardex)',
          headers: ['Código', 'Fecha', 'Producto', 'Lote', 'Tipo', 'Cant.', 'Ant.', 'Post.', 'Motivo'],
          rows,
        };
      }

      case 'reservas_todas':
      case 'reservas_pendientes':
      case 'reservas_entregadas': {
        const rows = activeRes
          .filter((r) => {
            if (selectedReport === 'reservas_pendientes') {
              return r.deliveryStatus !== 'entregada' && r.deliveryStatus !== 'cancelada';
            }
            if (selectedReport === 'reservas_entregadas') {
              return r.deliveryStatus === 'entregada';
            }
            return statusFilter === 'all' || r.deliveryStatus === statusFilter;
          })
          .map((r) => [
            r.reservationNumber,
            r.customerName,
            formatDisplayDate(r.expectedDeliveryDate),
            r.items.reduce((a, it) => a + it.quantity, 0),
            Number(r.total.toFixed(2)),
            Number(r.advancePaid.toFixed(2)),
            Number(r.balancePending.toFixed(2)),
            r.paymentStatus,
            r.deliveryStatus,
          ]);
        return {
          title:
            selectedReport === 'reservas_pendientes'
              ? 'Reservas Pendientes'
              : selectedReport === 'reservas_entregadas'
              ? 'Reservas Entregadas'
              : 'Reservas Generales',
          headers: ['N° Reserva', 'Cliente', 'F. Entrega', 'Unidades', 'Total', 'Adelanto', 'Saldo', 'Pago', 'Entrega'],
          rows,
        };
      }

      case 'clientes_frecuentes': {
        const minCompras = settings?.segmentationConfig.frequentMinPurchases ?? 3;
        const rows = customers
          .map((c) => {
            const cSales = sales.filter((s) => s.status === 'confirmada' && s.customerId === c.id);
            const cRes = reservations.filter(
              (r) => r.deliveryStatus === 'entregada' && r.customerId === c.id
            );
            const count = cSales.length + cRes.length;
            const spent =
              cSales.reduce((a, s) => a + s.total, 0) + cRes.reduce((a, r) => a + r.total, 0);
            return { c, count, spent };
          })
          .filter((x) => x.count >= minCompras || x.spent > 0)
          .sort((a, b) => b.spent - a.spent)
          .map((x) => [
            x.c.customerCode,
            x.c.fullName,
            x.c.phone || x.c.whatsapp || '—',
            x.count,
            Number(x.spent.toFixed(2)),
          ]);
        return {
          title: 'Clientes Frecuentes y Mayores Compradores',
          headers: ['Código', 'Cliente', 'Teléfono', 'Pedidos', `Total Gastado (${currency})`],
          rows,
        };
      }

      case 'productos_mas_vendidos': {
        const map = new Map<string, { name: string; qty: number; rev: number }>();
        for (const s of activeSales.filter((x) => x.status === 'confirmada')) {
          for (const it of s.items) {
            const cur = map.get(it.productId) ?? { name: it.productName, qty: 0, rev: 0 };
            cur.qty += it.quantity;
            cur.rev += it.subtotal;
            map.set(it.productId, cur);
          }
        }
        for (const r of reservations.filter(
          (x) => x.deliveryStatus === 'entregada' && inDateRange(x.actualDeliveryDate || x.expectedDeliveryDate)
        )) {
          for (const it of r.items) {
            const cur = map.get(it.productId) ?? { name: it.productName, qty: 0, rev: 0 };
            cur.qty += it.deliveredQuantity;
            cur.rev += it.deliveredQuantity * it.agreedUnitPrice;
            map.set(it.productId, cur);
          }
        }
        return {
          title: 'Productos Más Vendidos',
          headers: ['Producto', 'Unidades Vendidas', `Ingresos (${currency})`],
          rows: Array.from(map.values())
            .sort((a, b) => b.qty - a.qty)
            .map((v) => [v.name, v.qty, Number(v.rev.toFixed(2))]),
        };
      }

      case 'ganancias_estimadas': {
        const rows = products.map((p) => {
          let rev = 0;
          let cost = 0;
          let qty = 0;
          for (const s of activeSales.filter((x) => x.status === 'confirmada')) {
            for (const it of s.items) {
              if (it.productId === p.id) {
                qty += it.quantity;
                rev += it.subtotal;
                cost += it.quantity * it.unitCost;
              }
            }
          }
          const profit = rev - cost;
          const margin = rev > 0 ? (profit / rev) * 100 : 0;
          return [
            p.name,
            qty,
            Number(rev.toFixed(2)),
            Number(cost.toFixed(2)),
            Number(profit.toFixed(2)),
            `${margin.toFixed(1)}%`,
          ];
        });
        return {
          title: 'Ganancias Estimadas por Producto',
          headers: ['Producto', 'Unidades', 'Ingresos', 'Costo Est.', 'Ganancia Bruta', 'Margen %'],
          rows,
        };
      }

      case 'costos': {
        const rows = productions
          .filter((p) => p.status === 'confirmada' && inDateRange(p.productionDate))
          .map((p) => [
            p.lotCode,
            formatDisplayDate(p.productionDate),
            p.productName,
            p.quantityProduced,
            Number(p.costBreakdown.ingredients.toFixed(2)),
            Number(p.costBreakdown.packaging.toFixed(2)),
            Number(p.costBreakdown.labor.toFixed(2)),
            Number(p.costBreakdown.other.toFixed(2)),
            Number(p.totalCost.toFixed(2)),
            Number(p.unitCost.toFixed(2)),
          ]);
        return {
          title: 'Costos de Producción',
          headers: ['Lote', 'Fecha', 'Producto', 'Cant.', 'Ingred.', 'Empaq.', 'Mano Obra', 'Otros', 'Total', 'Unit.'],
          rows,
        };
      }

      case 'pagos_recibidos': {
        const rows: (string | number)[][] = [];
        for (const s of activeSales.filter((x) => x.status === 'confirmada' && x.paidAmount > 0)) {
          rows.push([
            'Venta',
            s.saleNumber,
            formatDisplayDate(s.saleDate),
            s.customerName,
            s.paymentMethod,
            Number(s.paidAmount.toFixed(2)),
          ]);
        }
        for (const r of activeRes.filter((x) => x.deliveryStatus !== 'cancelada')) {
          for (const pay of r.payments) {
            rows.push([
              'Reserva',
              r.reservationNumber,
              formatDisplayDate(pay.date),
              r.customerName,
              pay.method,
              Number(pay.amount.toFixed(2)),
            ]);
          }
        }
        return {
          title: 'Pagos Recibidos',
          headers: ['Origen', 'Referencia', 'Fecha', 'Cliente', 'Método', `Monto (${currency})`],
          rows,
        };
      }

      case 'deudas_pendientes': {
        const rows: (string | number)[][] = [];
        for (const s of sales.filter((x) => x.status === 'confirmada' && x.pendingDebt > 0)) {
          rows.push([
            'Venta',
            s.saleNumber,
            formatDisplayDate(s.saleDate),
            s.customerName,
            Number(s.total.toFixed(2)),
            Number(s.paidAmount.toFixed(2)),
            Number(s.pendingDebt.toFixed(2)),
          ]);
        }
        for (const r of reservations.filter(
          (x) => x.deliveryStatus !== 'cancelada' && x.balancePending > 0
        )) {
          rows.push([
            'Reserva',
            r.reservationNumber,
            formatDisplayDate(r.expectedDeliveryDate),
            r.customerName,
            Number(r.total.toFixed(2)),
            Number(r.advancePaid.toFixed(2)),
            Number(r.balancePending.toFixed(2)),
          ]);
        }
        return {
          title: 'Deudas y Saldos Pendientes',
          headers: ['Origen', 'Referencia', 'Fecha Ref.', 'Cliente', 'Total', 'Pagado', 'Saldo Pend.'],
          rows,
        };
      }

      case 'prediccion_demanda': {
        const forecasts = computeDemandForecast({
          products,
          lots,
          sales,
          reservations,
          today,
          horizonDays: 7,
          selectedProductId: productFilter,
        });
        const rows: (string | number)[][] = [];
        for (const pf of forecasts) {
          for (const r of pf.rows) {
            rows.push([
              pf.productName,
              formatDisplayDate(r.date),
              r.weekdayName,
              r.estimatedFreeDemand,
              r.confirmedReservations,
              r.projectedAvailableStock,
              r.recommendedProduction,
              r.confidenceLevel,
            ]);
          }
        }
        return {
          title: 'Predicción de Demanda (7 días)',
          headers: ['Producto', 'Fecha', 'Día', 'Demanda Libre', 'Reservas', 'Stock Proy.', 'Prod. Recom.', 'Confianza'],
          rows,
        };
      }

      case 'plan_produccion': {
        const rows = productionPlans
          .filter(
            (pl) =>
              (productFilter === 'all' || pl.productId === productFilter) &&
              (statusFilter === 'all' || pl.status === statusFilter)
          )
          .map((pl) => [
            pl.planCode,
            formatDisplayDate(pl.targetDate),
            pl.productName,
            pl.estimatedDemand,
            pl.confirmedReservations,
            pl.recommendedQty,
            pl.plannedQty,
            pl.status,
          ]);
        return {
          title: 'Plan de Producción Guardado',
          headers: ['Código', 'Fecha Obj.', 'Producto', 'Demanda', 'Reservas', 'Recomendado', 'Planificado', 'Estado'],
          rows,
        };
      }
    }
  }, [
    selectedReport,
    startDate,
    endDate,
    productFilter,
    customerFilter,
    statusFilter,
    currency,
    sales,
    reservations,
    productions,
    lots,
    movements,
    customers,
    products,
    productionPlans,
    settings,
    today,
  ]);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
        {/* Lista de 18 reportes */}
        <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-1 h-fit">
          <div className="px-2 py-1.5 text-xs font-semibold text-slate-500">
            Catálogo de Reportes (18)
          </div>
          {REPORT_CATALOG.map((rep) => (
            <button
              key={rep.key}
              type="button"
              onClick={() => setSelectedReport(rep.key)}
              className={`w-full text-left px-3 py-2 rounded-lg text-xs font-medium transition-colors flex items-center justify-between ${
                selectedReport === rep.key
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span className="truncate">{rep.label}</span>
            </button>
          ))}
        </div>

        {/* Filtros y Vista Previa */}
        <div className="lg:col-span-3 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">{reportData.title}</h2>
                <p className="text-xs text-slate-500 font-mono">
                  {reportData.rows.length} registro(s) · Moneda: {currency}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={reportData.rows.length === 0}
                  onClick={() =>
                    exportReportToExcel({
                      fileName: `PanetonERP_${selectedReport}_${today}`,
                      sheetName: reportData.title,
                      headers: reportData.headers,
                      rows: reportData.rows,
                    })
                  }
                  className="px-3.5 py-2 text-xs font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Exportar Excel
                </button>
                <button
                  type="button"
                  disabled={reportData.rows.length === 0}
                  onClick={() =>
                    exportReportToPDF({
                      fileName: `PanetonERP_${selectedReport}_${today}`,
                      title: `${settings?.businessName || 'PanetónERP'} — ${reportData.title}`,
                      subtitle: `Periodo: ${formatDisplayDate(startDate)} al ${formatDisplayDate(
                        endDate
                      )} · Generado: ${formatDisplayDate(today)}`,
                      headers: reportData.headers,
                      rows: reportData.rows,
                    })
                  }
                  className="px-3.5 py-2 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Exportar PDF
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-3 border-t border-slate-100 text-xs">
              <div>
                <label className="block text-slate-500 mb-1">Desde</label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Hasta</label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Producto</label>
                <select
                  value={productFilter}
                  onChange={(e) => setProductFilter(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="all">Todos</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Cliente</label>
                <select
                  value={customerFilter}
                  onChange={(e) => setCustomerFilter(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="all">Todos</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.fullName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Estado</label>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="all">Todos</option>
                  <option value="confirmada">Confirmada</option>
                  <option value="anulada">Anulada</option>
                  <option value="pendiente">Pendiente</option>
                  <option value="entregada">Entregada</option>
                  <option value="disponible">Disponible</option>
                  <option value="stock_bajo">Stock bajo</option>
                </select>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {reportData.rows.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500 flex flex-col items-center gap-2">
                <Download className="w-5 h-5 text-slate-400" />
                <span>No hay datos para este reporte con los filtros seleccionados.</span>
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[540px]">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 sticky top-0">
                    <tr>
                      {reportData.headers.map((h, i) => (
                        <th key={i} className="px-3.5 py-2.5 font-medium whitespace-nowrap">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportData.rows.map((row, rIdx) => (
                      <tr key={rIdx} className="hover:bg-slate-50/70">
                        {row.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className={`px-3.5 py-2.5 whitespace-nowrap ${
                              typeof cell === 'number' ? 'font-mono tabular-nums text-slate-900' : 'text-slate-700'
                            }`}
                          >
                            {typeof cell === 'number' &&
                            (reportData.headers[cIdx]?.includes(currency) ||
                              reportData.headers[cIdx]?.toLowerCase().includes('total') ||
                              reportData.headers[cIdx]?.toLowerCase().includes('costo') ||
                              reportData.headers[cIdx]?.toLowerCase().includes('adelanto') ||
                              reportData.headers[cIdx]?.toLowerCase().includes('saldo') ||
                              reportData.headers[cIdx]?.toLowerCase().includes('pagado') ||
                              reportData.headers[cIdx]?.toLowerCase().includes('deuda') ||
                              reportData.headers[cIdx]?.toLowerCase().includes('ganancia') ||
                              reportData.headers[cIdx]?.toLowerCase().includes('ingresos'))
                              ? formatCurrency(cell, currency)
                              : String(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
