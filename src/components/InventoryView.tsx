import React from 'react';
import { AlertTriangle, Boxes, History, SlidersHorizontal, Ticket, X } from 'lucide-react';
import { adjustInventoryLot } from '../services/erpService';
import {
  isProductionRole,
  type CurrencyCode,
  type ErpRole,
  type InventoryMovement,
  type Lot,
  type MovementType,
  type NavModule,
  type Product,
  type Production,
  type Reservation,
} from '../types/erp';
import { formatCurrency, formatDisplayDate, addDays } from '../utils/formatters';
import { EmptyState, Pagination, SearchInput, StatusText } from './ui/DataTableControls';
import { LotTicketsModal, type LotTicketData } from './LotTicketsModal';

const MOVEMENT_LABELS: Record<MovementType, string> = {
  entrada_produccion: 'Entrada por producción',
  salida_venta: 'Salida por venta',
  salida_reserva: 'Salida por entrega de reserva',
  ajuste_positivo: 'Ajuste positivo',
  ajuste_negativo: 'Ajuste negativo',
  devolucion: 'Devolución',
  merma: 'Merma',
  producto_danado: 'Producto dañado',
  anulacion: 'Anulación / Reversión',
};

export function InventoryView({
  ownerId,
  userEmail,
  userRole = 'administrador',
  businessName = 'Mi Panadería',
  lotExpirationDays = 20,
  timezone,
  currency,
  products,
  lots,
  productions = [],
  movements,
  reservations,
  onNavigate,
}: {
  ownerId: string;
  userEmail: string;
  userRole?: ErpRole;
  businessName?: string;
  lotExpirationDays?: number;
  timezone: string;
  currency: CurrencyCode;
  products: Product[];
  lots: Lot[];
  productions?: Production[];
  movements: InventoryMovement[];
  reservations: Reservation[];
  onNavigate: (m: NavModule) => void;
}) {
  const canAdjustInventory = userRole === 'administrador' || isProductionRole(userRole);
  const [tab, setTab] = React.useState<'lotes' | 'resumen' | 'kardex'>('lotes');
  const [ticketTarget, setTicketTarget] = React.useState<LotTicketData | null>(null);
  const [search, setSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState('all');
  const [movTypeFilter, setMovTypeFilter] = React.useState('all');
  const [page, setPage] = React.useState(1);

  // Ajuste manual modal
  const [adjustModal, setAdjustModal] = React.useState(false);
  const [selectedLotId, setSelectedLotId] = React.useState('');
  const [adjustType, setAdjustType] = React.useState<
    'ajuste_positivo' | 'ajuste_negativo' | 'merma' | 'producto_danado' | 'devolucion'
  >('ajuste_positivo');
  const [adjustQty, setAdjustQty] = React.useState(1);
  const [adjustReason, setAdjustReason] = React.useState('');
  const [adjustObs, setAdjustObs] = React.useState('');
  const [adjustLocation, setAdjustLocation] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const productsById = React.useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const activeLots = React.useMemo(() => lots.filter((l) => l.status !== 'anulado'), [lots]);

  // Alertas: reservas pendientes no confirmadas que requieren más stock del disponible
  const unconfirmedShortageAlerts = React.useMemo(() => {
    const availByProduct = new Map<string, number>();
    for (const l of activeLots) {
      availByProduct.set(l.productId, (availByProduct.get(l.productId) ?? 0) + l.availableStock);
    }
    const alerts: string[] = [];
    for (const r of reservations) {
      if (r.deliveryStatus !== 'pendiente') continue;
      for (const it of r.items) {
        const avail = availByProduct.get(it.productId) ?? 0;
        if (it.quantity > avail) {
          alerts.push(
            `Reserva ${r.reservationNumber} requiere ${it.quantity} uds de ${it.productName} (disponible: ${avail})`
          );
        }
      }
    }
    return alerts;
  }, [activeLots, reservations]);

  const openAdjustModal = (lot?: Lot) => {
    const target = lot || activeLots[0];
    setSelectedLotId(target?.id || '');
    setAdjustLocation(target?.location || 'Almacén Principal');
    setAdjustType('ajuste_positivo');
    setAdjustQty(1);
    setAdjustReason('');
    setAdjustObs('');
    setErrorMsg(null);
    setAdjustModal(true);
  };

  const selectedLot = activeLots.find((l) => l.id === selectedLotId);
  const isIncrease = adjustType === 'ajuste_positivo' || adjustType === 'devolucion';
  const resultingPhysical = selectedLot
    ? isIncrease
      ? selectedLot.physicalStock + (adjustQty || 0)
      : selectedLot.physicalStock - (adjustQty || 0)
    : 0;
  const resultingAvailable = selectedLot ? resultingPhysical - selectedLot.committedStock : 0;

  const handleConfirmAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLot) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const minStock = productsById.get(selectedLot.productId)?.minStock ?? 10;
      await adjustInventoryLot(ownerId, userEmail, {
        lotId: selectedLot.id,
        productMinStock: minStock,
        type: adjustType,
        quantity: adjustQty,
        reason: adjustReason,
        observations: adjustObs,
        location: adjustLocation,
        timezone,
        movementCount: movements.length,
      });
      setAdjustModal(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo aplicar el ajuste.');
    } finally {
      setSaving(false);
    }
  };

  const filteredLots = lots.filter((l) => {
    if (statusFilter !== 'all' && l.status !== statusFilter) return false;
    if (
      search &&
      !l.lotCode.toLowerCase().includes(search.toLowerCase()) &&
      !l.productName.toLowerCase().includes(search.toLowerCase()) &&
      !l.location.toLowerCase().includes(search.toLowerCase())
    ) {
      return false;
    }
    return true;
  });

  const filteredMovements = movements.filter((m) => {
    if (movTypeFilter !== 'all' && m.type !== movTypeFilter) return false;
    if (
      search &&
      !m.movementCode.toLowerCase().includes(search.toLowerCase()) &&
      !m.lotCode.toLowerCase().includes(search.toLowerCase()) &&
      !m.productName.toLowerCase().includes(search.toLowerCase()) &&
      !m.reason.toLowerCase().includes(search.toLowerCase())
    ) {
      return false;
    }
    return true;
  });

  // Resumen consolidado por producto
  const productSummary = React.useMemo(() => {
    return products.map((p) => {
      const pLots = activeLots.filter((l) => l.productId === p.id);
      const phys = pLots.reduce((a, l) => a + l.physicalStock, 0);
      const comm = pLots.reduce((a, l) => a + l.committedStock, 0);
      const avail = pLots.reduce((a, l) => a + l.availableStock, 0);
      return {
        product: p,
        lotsCount: pLots.length,
        phys,
        comm,
        avail,
        low: avail <= p.minStock,
        exhausted: avail <= 0,
      };
    });
  }, [products, activeLots]);

  const lowOrEmptyCount = productSummary.filter((s) => s.low).length;
  const pageSize = 12;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => {
              setTab('lotes');
              setPage(1);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              tab === 'lotes' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Control por Lotes ({lots.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('resumen');
              setPage(1);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              tab === 'resumen' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Resumen por Producto
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('kardex');
              setPage(1);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors inline-flex items-center gap-1.5 ${
              tab === 'kardex' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Movimientos ({movements.length})
          </button>
        </div>

        {canAdjustInventory && (
          <button
            type="button"
            onClick={() => openAdjustModal()}
            disabled={activeLots.length === 0}
            className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-2 whitespace-nowrap"
          >
            <SlidersHorizontal className="w-4 h-4" />
            Ajuste Manual de Stock
          </button>
        )}
      </div>

      {/* Alertas de Inventario */}
      {(lowOrEmptyCount > 0 || unconfirmedShortageAlerts.length > 0) && (
        <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-700" />
            <span>Alertas de Stock y Disponibilidad</span>
          </div>
          {lowOrEmptyCount > 0 && (
            <p className="text-xs text-amber-800">
              • {lowOrEmptyCount} producto(s) se encuentran con stock bajo o agotado respecto a su
              stock mínimo configurado.
            </p>
          )}
          {unconfirmedShortageAlerts.map((msg, i) => (
            <p key={i} className="text-xs text-rose-800">
              • {msg}
            </p>
          ))}
        </div>
      )}

      {lots.length === 0 && movements.length === 0 ? (
        <EmptyState
          icon={Boxes}
          title="Inventario sin lotes registrados"
          description="El inventario se alimenta automáticamente al confirmar un lote en el módulo de Producción. No se permiten ingresos directos sin trazabilidad."
          actionLabel={canAdjustInventory ? 'Ir a Producción' : undefined}
          onAction={canAdjustInventory ? () => onNavigate('produccion') : undefined}
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center gap-3">
            <SearchInput
              value={search}
              onChange={(v) => {
                setSearch(v);
                setPage(1);
              }}
              placeholder="Buscar por lote, producto, ubicación o motivo..."
            />
            {tab === 'lotes' && (
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">Todos los estados</option>
                <option value="disponible">Disponible</option>
                <option value="stock_bajo">Stock bajo</option>
                <option value="agotado">Agotado</option>
                <option value="anulado">Anulado</option>
              </select>
            )}
            {tab === 'kardex' && (
              <select
                value={movTypeFilter}
                onChange={(e) => {
                  setMovTypeFilter(e.target.value);
                  setPage(1);
                }}
                className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">Todos los movimientos</option>
                {Object.entries(MOVEMENT_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
            )}
          </div>

          {tab === 'lotes' && (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3 font-medium">Lote</th>
                      <th className="px-4 py-3 font-medium">Producto</th>
                      <th className="px-4 py-3 font-medium">F. Prod.</th>
                      <th className="px-4 py-3 font-medium">F. Venc.</th>
                      <th className="px-4 py-3 font-medium text-right">Físico</th>
                      <th className="px-4 py-3 font-medium text-right">Comprometido</th>
                      <th className="px-4 py-3 font-medium text-right">Disponible</th>
                      <th className="px-4 py-3 font-medium">Ubicación</th>
                      <th className="px-4 py-3 font-medium">Estado</th>
                      <th className="px-4 py-3 font-medium text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredLots
                      .slice((page - 1) * pageSize, page * pageSize)
                      .map((l) => (
                        <tr key={l.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900">
                            {l.lotCode}
                          </td>
                          <td className="px-4 py-3">
                            <span className="font-medium text-slate-900 block">
                              {l.productName}
                            </span>
                            <span className="text-xs text-slate-500">{l.variant}</span>
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-slate-600">
                            {formatDisplayDate(l.productionDate)}
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-slate-700 font-semibold">
                            {formatDisplayDate(addDays(l.productionDate, lotExpirationDays))}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums font-medium">
                            {l.physicalStock}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-amber-700">
                            {l.committedStock}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-slate-900">
                            {l.availableStock}
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-600">{l.location}</td>
                          <td className="px-4 py-3">
                            <StatusText
                              tone={
                                l.status === 'disponible'
                                  ? 'emerald'
                                  : l.status === 'stock_bajo'
                                  ? 'amber'
                                  : l.status === 'agotado'
                                  ? 'rose'
                                  : 'slate'
                              }
                              label={
                                l.status === 'disponible'
                                  ? 'Disponible'
                                  : l.status === 'stock_bajo'
                                  ? 'Stock bajo'
                                  : l.status === 'agotado'
                                  ? 'Agotado'
                                  : 'Anulado'
                              }
                            />
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            {l.status !== 'anulado' && (
                              <div className="inline-flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const prod = productions.find((p) => p.lotId === l.id);
                                    const entryMov = movements.find(
                                      (m) => m.lotId === l.id && m.type === 'entrada_produccion'
                                    );
                                    const qtyProduced =
                                      prod?.quantityProduced ?? entryMov?.quantity ?? l.physicalStock;
                                    const prodMeta = productsById.get(l.productId);
                                    setTicketTarget({
                                      lotCode: l.lotCode,
                                      productName: l.productName,
                                      variant: l.variant,
                                      weightGrams: prod?.weightGrams ?? prodMeta?.weightGrams,
                                      productionDate: l.productionDate,
                                      quantityProduced: Math.max(1, qtyProduced),
                                      location: l.location,
                                      responsible: prod?.responsible,
                                    });
                                  }}
                                  className="p-1 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors inline-flex items-center"
                                  title="Generar tickets de lote (3.5 × 2 cm)"
                                  aria-label={`Generar tickets para lote ${l.lotCode}`}
                                >
                                  <Ticket className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openAdjustModal(l)}
                                  className="text-xs text-slate-700 hover:text-slate-900 underline"
                                >
                                  Ajustar
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
              <Pagination
                page={page}
                totalItems={filteredLots.length}
                pageSize={pageSize}
                onPageChange={setPage}
              />
            </>
          )}

          {tab === 'resumen' && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-medium">Producto</th>
                    <th className="px-4 py-3 font-medium text-right">Lotes Activos</th>
                    <th className="px-4 py-3 font-medium text-right">Stock Físico</th>
                    <th className="px-4 py-3 font-medium text-right">Comprometido</th>
                    <th className="px-4 py-3 font-medium text-right">Disponible</th>
                    <th className="px-4 py-3 font-medium text-right">Stock Mín.</th>
                    <th className="px-4 py-3 font-medium">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {productSummary.map((row) => (
                    <tr key={row.product.id}>
                      <td className="px-4 py-3">
                        <span className="font-medium text-slate-900 block">
                          {row.product.name}
                        </span>
                        <span className="text-xs text-slate-500">{row.product.presentation}</span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {row.lotsCount}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-medium">
                        {row.phys}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-amber-700">
                        {row.comm}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold">
                        {row.avail}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500">
                        {row.product.minStock}
                      </td>
                      <td className="px-4 py-3">
                        <StatusText
                          tone={row.exhausted ? 'rose' : row.low ? 'amber' : 'emerald'}
                          label={
                            row.exhausted ? 'Agotado' : row.low ? 'Stock bajo' : 'Óptimo'
                          }
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'kardex' && (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3 font-medium">Código / Fecha</th>
                      <th className="px-4 py-3 font-medium">Producto / Lote</th>
                      <th className="px-4 py-3 font-medium">Tipo de Movimiento</th>
                      <th className="px-4 py-3 font-medium text-right">Cantidad</th>
                      <th className="px-4 py-3 font-medium text-right">Stock Ant. → Post.</th>
                      <th className="px-4 py-3 font-medium">Motivo y Referencia</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredMovements
                      .slice((page - 1) * pageSize, page * pageSize)
                      .map((m) => (
                        <tr key={m.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3">
                            <span className="font-mono text-xs font-semibold block">
                              {m.movementCode}
                            </span>
                            <span className="font-mono text-xs text-slate-500">
                              {formatDisplayDate(m.movementDate)}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <span className="font-medium text-slate-900 block">
                              {m.productName}
                            </span>
                            <span className="font-mono text-xs text-slate-500">{m.lotCode}</span>
                          </td>
                          <td className="px-4 py-3">
                            <StatusText
                              tone={
                                m.type === 'entrada_produccion' ||
                                m.type === 'ajuste_positivo' ||
                                m.type === 'devolucion'
                                  ? 'emerald'
                                  : m.type === 'anulacion'
                                  ? 'slate'
                                  : 'amber'
                              }
                              label={MOVEMENT_LABELS[m.type]}
                            />
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                            {m.stockAfter >= m.stockBefore ? '+' : '-'}
                            {m.quantity}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-xs">
                            {m.stockBefore} → <strong>{m.stockAfter}</strong>
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-600 max-w-xs">
                            <span className="block text-slate-900">{m.reason}</span>
                            {m.referenceCode && (
                              <span className="font-mono text-slate-400">
                                Ref: {m.referenceCode} · {m.responsibleUser}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
              <Pagination
                page={page}
                totalItems={filteredMovements.length}
                pageSize={pageSize}
                onPageChange={setPage}
              />
            </>
          )}
        </div>
      )}

      {/* Modal Ajuste Manual de Inventario */}
      {adjustModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full shadow-xl">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                Ajuste Manual de Inventario
              </h3>
              <button
                type="button"
                onClick={() => setAdjustModal(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmAdjustment} className="p-6 space-y-4">
              {errorMsg && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                  {errorMsg}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Seleccionar Producto y Lote *
                </label>
                <select
                  value={selectedLotId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedLotId(id);
                    const found = activeLots.find((l) => l.id === id);
                    if (found) setAdjustLocation(found.location);
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  {activeLots.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.lotCode} — {l.productName} (Fís: {l.physicalStock}, Disp: {l.availableStock})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Tipo de ajuste *
                  </label>
                  <select
                    value={adjustType}
                    onChange={(e) =>
                      setAdjustType(
                        e.target.value as
                          | 'ajuste_positivo'
                          | 'ajuste_negativo'
                          | 'merma'
                          | 'producto_danado'
                          | 'devolucion'
                      )
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="ajuste_positivo">Aumentar stock (+)</option>
                    <option value="devolucion">Devolución de cliente (+)</option>
                    <option value="ajuste_negativo">Disminuir stock (-)</option>
                    <option value="merma">Merma (-)</option>
                    <option value="producto_danado">Producto dañado (-)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Cantidad *
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={adjustQty}
                    onChange={(e) => setAdjustQty(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
              </div>

              {selectedLot && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <span className="text-slate-500 block">Stock físico actual</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {selectedLot.physicalStock} uds
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Físico resultante</span>
                    <span
                      className={`font-mono font-bold ${
                        resultingPhysical < selectedLot.committedStock
                          ? 'text-rose-700'
                          : 'text-slate-900'
                      }`}
                    >
                      {resultingPhysical} uds
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Disponible resultante</span>
                    <span
                      className={`font-mono font-bold ${
                        resultingAvailable < 0 ? 'text-rose-700' : 'text-emerald-700'
                      }`}
                    >
                      {resultingAvailable} uds
                    </span>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Motivo obligatorio *
                </label>
                <input
                  type="text"
                  required
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  placeholder="Ej: Conteo físico semanal / empaque averiado"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Ubicación</label>
                  <input
                    type="text"
                    value={adjustLocation}
                    onChange={(e) => setAdjustLocation(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Observaciones
                  </label>
                  <input
                    type="text"
                    value={adjustObs}
                    onChange={(e) => setAdjustObs(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setAdjustModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving || !adjustReason.trim() || resultingAvailable < 0}
                  className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50"
                >
                  {saving ? 'Aplicando...' : 'Confirmar Ajuste'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <LotTicketsModal
        data={ticketTarget}
        businessName={businessName}
        lotExpirationDays={lotExpirationDays}
        onClose={() => setTicketTarget(null)}
      />
    </div>
  );
}
