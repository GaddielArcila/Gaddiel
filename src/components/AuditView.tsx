import React from 'react';
import { Download, History } from 'lucide-react';
import * as XLSX from 'xlsx';
import type { AuditLog, CurrencyCode, InventoryMovement, PriceHistory } from '../types/erp';
import { formatCurrency } from '../utils/formatters';
import { EmptyState, Pagination, SearchInput, StatusText } from './ui/DataTableControls';

type AuditSource = 'modificacion' | 'movimiento' | 'precio';

interface UnifiedAuditRow {
  id: string;
  source: AuditSource;
  sourceLabel: string;
  timestampMs: number;
  dateIso: string;
  dateTimeDisplay: string;
  module: string;
  action: string;
  description: string;
  referenceCode: string;
  userEmail: string;
  tone: 'emerald' | 'amber' | 'rose' | 'slate' | 'blue';
}

const MOVEMENT_LABELS: Record<InventoryMovement['type'], string> = {
  entrada_produccion: 'Entrada por producción',
  salida_venta: 'Salida por venta',
  salida_reserva: 'Salida por entrega de reserva',
  ajuste_positivo: 'Ajuste positivo (+)',
  ajuste_negativo: 'Ajuste negativo (-)',
  devolucion: 'Devolución a inventario',
  merma: 'Merma',
  producto_danado: 'Producto dañado',
  anulacion: 'Anulación / Reversión',
};

export function AuditView({
  today,
  timezone,
  currency,
  auditLogs,
  movements,
  priceHistory,
}: {
  today: string;
  timezone: string;
  currency: CurrencyCode;
  auditLogs: AuditLog[];
  movements: InventoryMovement[];
  priceHistory: PriceHistory[];
}) {
  const [search, setSearch] = React.useState('');
  const [sourceFilter, setSourceFilter] = React.useState<'todos' | AuditSource>('todos');
  const [moduleFilter, setModuleFilter] = React.useState<string>('todos');
  const [userFilter, setUserFilter] = React.useState<string>('todos');
  const [dateFrom, setDateFrom] = React.useState('');
  const [dateTo, setDateTo] = React.useState('');
  const [page, setPage] = React.useState(1);
  const pageSize = 20;

  const formatTs = React.useCallback(
    (ms: number) => {
      if (!ms) return { display: '—', iso: '' };
      const d = new Date(ms);
      const display = d.toLocaleString('es-PE', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true,
      });
      const iso = new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(d);
      return { display, iso };
    },
    [timezone]
  );

  const unifiedRows = React.useMemo<UnifiedAuditRow[]>(() => {
    const rows: UnifiedAuditRow[] = [];

    for (const log of auditLogs) {
      const ms = log.createdAt?.toMillis ? log.createdAt.toMillis() : 0;
      const { display, iso } = formatTs(ms);
      const lowerAction = log.action.toLowerCase();
      const tone: UnifiedAuditRow['tone'] =
        lowerAction.includes('anular') ||
        lowerAction.includes('cancelar') ||
        lowerAction.includes('eliminar') ||
        lowerAction.includes('reiniciar') ||
        lowerAction.includes('desactivar')
          ? 'rose'
          : lowerAction.includes('actualizar') || lowerAction.includes('editar')
          ? 'amber'
          : 'blue';

      rows.push({
        id: `log_${log.id}`,
        source: 'modificacion',
        sourceLabel: 'Modificación',
        timestampMs: ms,
        dateIso: iso,
        dateTimeDisplay: display,
        module: log.module,
        action: log.action,
        description: log.description,
        referenceCode: log.referenceCode || '—',
        userEmail: log.userEmail,
        tone,
      });
    }

    for (const mv of movements) {
      const ms = mv.createdAt?.toMillis ? mv.createdAt.toMillis() : 0;
      const { display, iso } = formatTs(ms);
      const isPositive =
        mv.type === 'entrada_produccion' ||
        mv.type === 'ajuste_positivo' ||
        mv.type === 'devolucion';
      const tone: UnifiedAuditRow['tone'] =
        mv.type === 'merma' || mv.type === 'producto_danado' || mv.type === 'anulacion'
          ? 'rose'
          : isPositive
          ? 'emerald'
          : 'amber';

      rows.push({
        id: `mov_${mv.id}`,
        source: 'movimiento',
        sourceLabel: 'Mov. Stock',
        timestampMs: ms,
        dateIso: iso || mv.movementDate,
        dateTimeDisplay: display !== '—' ? display : mv.movementDate,
        module: 'inventario',
        action: MOVEMENT_LABELS[mv.type] || mv.type,
        description: `${mv.productName} (${mv.lotCode}): ${mv.quantity} uds · Físico ${mv.stockBefore} → ${mv.stockAfter}, Comprometido ${mv.committedBefore} → ${mv.committedAfter}. Motivo: ${mv.reason}`,
        referenceCode: mv.referenceCode || mv.movementCode,
        userEmail: mv.responsibleUser,
        tone,
      });
    }

    for (const ph of priceHistory) {
      const ms = ph.createdAt?.toMillis ? ph.createdAt.toMillis() : 0;
      const { display, iso } = formatTs(ms);
      rows.push({
        id: `ph_${ph.id}`,
        source: 'precio',
        sourceLabel: 'Precio / Costo',
        timestampMs: ms,
        dateIso: iso,
        dateTimeDisplay: display,
        module: 'productos',
        action: 'Cambio de tarifa / costo',
        description: `${ph.productName}: Precio ${formatCurrency(ph.previousPrice, currency)} → ${formatCurrency(ph.newPrice, currency)} | Costo est. ${formatCurrency(ph.previousCost, currency)} → ${formatCurrency(ph.newCost, currency)}${ph.reason ? ` (${ph.reason})` : ''}`,
        referenceCode: ph.productId,
        userEmail: ph.changedBy,
        tone: 'slate',
      });
    }

    return rows.sort((a, b) => b.timestampMs - a.timestampMs);
  }, [auditLogs, movements, priceHistory, formatTs, currency]);

  const distinctModules = React.useMemo(
    () => Array.from(new Set(unifiedRows.map((r) => r.module))).sort(),
    [unifiedRows]
  );

  const distinctUsers = React.useMemo(
    () => Array.from(new Set(unifiedRows.map((r) => r.userEmail).filter(Boolean))).sort(),
    [unifiedRows]
  );

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return unifiedRows.filter((row) => {
      if (sourceFilter !== 'todos' && row.source !== sourceFilter) return false;
      if (moduleFilter !== 'todos' && row.module !== moduleFilter) return false;
      if (userFilter !== 'todos' && row.userEmail !== userFilter) return false;
      if (dateFrom && row.dateIso && row.dateIso < dateFrom) return false;
      if (dateTo && row.dateIso && row.dateIso > dateTo) return false;
      if (q) {
        const match =
          row.action.toLowerCase().includes(q) ||
          row.description.toLowerCase().includes(q) ||
          row.referenceCode.toLowerCase().includes(q) ||
          row.userEmail.toLowerCase().includes(q) ||
          row.module.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [unifiedRows, sourceFilter, moduleFilter, userFilter, dateFrom, dateTo, search]);

  React.useEffect(() => {
    setPage(1);
  }, [search, sourceFilter, moduleFilter, userFilter, dateFrom, dateTo]);

  const paginated = filtered.slice((page - 1) * pageSize, page * pageSize);

  const todayCount = React.useMemo(
    () => unifiedRows.filter((r) => r.dateIso === today).length,
    [unifiedRows, today]
  );

  const handleExportExcel = () => {
    const data = filtered.map((r) => ({
      'Fecha y Hora': r.dateTimeDisplay,
      Origen: r.sourceLabel,
      Módulo: r.module.toUpperCase(),
      'Acción / Movimiento': r.action,
      Descripción: r.description,
      Referencia: r.referenceCode,
      Usuario: r.userEmail,
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Auditoria');
    XLSX.writeFile(wb, `auditoria_sistema_${today}.xlsx`);
  };

  return (
    <div className="space-y-5">
      {/* KPIs de Auditoría */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs text-slate-500">Total de Eventos</span>
          <p className="text-2xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {unifiedRows.length}
          </p>
          <span className="text-[11px] text-slate-500">Modificaciones y movimientos</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs text-slate-500">Eventos de Hoy</span>
          <p className="text-2xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {todayCount}
          </p>
          <span className="text-[11px] text-slate-500">Actividad del día</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs text-slate-500">Movimientos de Inventario</span>
          <p className="text-2xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {movements.length}
          </p>
          <span className="text-[11px] text-slate-500">Trazabilidad Kardex</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs text-slate-500">Cambios de Precio / Costo</span>
          <p className="text-2xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {priceHistory.length}
          </p>
          <span className="text-[11px] text-slate-500">Historial tarifario</span>
        </div>
      </div>

      {/* Filtros y búsqueda */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Buscar por acción, descripción, lote, referencia o usuario..."
          />
          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={handleExportExcel}
            className="px-3.5 py-2 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-40 inline-flex items-center gap-2 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Exportar Excel ({filtered.length})
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Tipo de registro</label>
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value as 'todos' | AuditSource)}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
            >
              <option value="todos">Todos los eventos</option>
              <option value="modificacion">Modificaciones del sistema</option>
              <option value="movimiento">Movimientos de inventario</option>
              <option value="precio">Cambios de precio y costo</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Módulo</label>
            <select
              value={moduleFilter}
              onChange={(e) => setModuleFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
            >
              <option value="todos">Todos los módulos</option>
              {distinctModules.map((m) => (
                <option key={m} value={m}>
                  {m.toUpperCase()}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Usuario</label>
            <select
              value={userFilter}
              onChange={(e) => setUserFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
            >
              <option value="todos">Todos los usuarios</option>
              {distinctUsers.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Desde</label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
            />
          </div>

          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Hasta</label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
            />
          </div>
        </div>
      </div>

      {/* Tabla unificada de auditoría */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={History}
          title="Sin eventos de auditoría"
          description="Aquí aparecerán en tiempo real todas las modificaciones de configuración, altas/ediciones de productos, cambios de precios, ventas, reservas y movimientos de inventario."
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium whitespace-nowrap">Fecha y Hora</th>
                  <th className="px-4 py-3 font-medium">Origen</th>
                  <th className="px-4 py-3 font-medium">Módulo</th>
                  <th className="px-4 py-3 font-medium">Acción / Movimiento</th>
                  <th className="px-4 py-3 font-medium">Detalle</th>
                  <th className="px-4 py-3 font-medium">Referencia</th>
                  <th className="px-4 py-3 font-medium">Usuario</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {paginated.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70 align-top">
                    <td className="px-4 py-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {row.dateTimeDisplay}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <StatusText tone={row.tone} label={row.sourceLabel} />
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-700 uppercase whitespace-nowrap">
                      {row.module}
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900 whitespace-nowrap">
                      {row.action}
                    </td>
                    <td className="px-4 py-3 text-slate-600 min-w-[260px] max-w-md">
                      {row.description}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-500 whitespace-nowrap">
                      {row.referenceCode}
                    </td>
                    <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{row.userEmail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Pagination
            page={page}
            totalItems={filtered.length}
            pageSize={pageSize}
            onPageChange={setPage}
          />
        </div>
      )}
    </div>
  );
}
