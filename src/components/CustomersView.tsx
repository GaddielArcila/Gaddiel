import React from 'react';
import { Eye, Plus, Users, X } from 'lucide-react';
import { createCustomer, updateCustomer } from '../services/erpService';
import type {
  BusinessSettings,
  CurrencyCode,
  Customer,
  Reservation,
  Sale,
} from '../types/erp';
import {
  diffDays,
  formatCurrency,
  formatDisplayDate,
  generateSequentialCode,
} from '../utils/formatters';
import { EmptyState, Pagination, SearchInput, StatusText } from './ui/DataTableControls';

type SegmentTag =
  | 'VIP'
  | 'Mayor comprador'
  | 'Frecuente'
  | 'Nuevo'
  | 'Inactivo'
  | 'Con reserva pendiente';

export function CustomersView({
  ownerId,
  userEmail,
  today,
  currency,
  settings,
  customers,
  sales,
  reservations,
}: {
  ownerId: string;
  userEmail: string;
  today: string;
  currency: CurrencyCode;
  settings: BusinessSettings | null;
  customers: Customer[];
  sales: Sale[];
  reservations: Reservation[];
}) {
  const [search, setSearch] = React.useState('');
  const [segmentFilter, setSegmentFilter] = React.useState<string>('all');
  const [page, setPage] = React.useState(1);

  const [modalOpen, setModalOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<Customer | null>(null);
  const [detailCustomerId, setDetailCustomerId] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  // Form
  const [fullName, setFullName] = React.useState('');
  const [dniCe, setDniCe] = React.useState('');
  const [whatsapp, setWhatsapp] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [address, setAddress] = React.useState('');
  const [birthDate, setBirthDate] = React.useState('');
  const [preferences, setPreferences] = React.useState('');
  const [observations, setObservations] = React.useState('');
  const [status, setStatus] = React.useState<'activo' | 'inactivo'>('activo');
  const [loyaltyPoints, setLoyaltyPoints] = React.useState(0);

  const segCfg = settings?.segmentationConfig || {
    frequentMinPurchases: 3,
    vipMinSpent: 500,
    inactiveDays: 30,
  };

  // Calcular analítica real por cliente
  const customerMetrics = React.useMemo(() => {
    const map = new Map<
      string,
      {
        purchasesCount: number;
        totalSpent: number;
        reservationsCount: number;
        pendingReservations: number;
        pendingPayments: number;
        deliveriesCount: number;
        cancellationsCount: number;
        firstPurchase: string;
        lastPurchase: string;
        favoriteProduct: string;
        avgTicket: number;
        segments: SegmentTag[];
      }
    >();

    // Calcular primero gasto por cliente para identificar Mayor comprador
    const spentMap = new Map<string, number>();

    for (const c of customers) {
      const cSales = sales.filter((s) => s.status === 'confirmada' && s.customerId === c.id);
      const cRes = reservations.filter((r) => r.customerId === c.id);
      const cResDelivered = cRes.filter((r) => r.deliveryStatus === 'entregada');
      const cResPending = cRes.filter(
        (r) => r.deliveryStatus !== 'entregada' && r.deliveryStatus !== 'cancelada'
      );
      const cResCancelled = cRes.filter((r) => r.deliveryStatus === 'cancelada');

      const salesSpent = cSales.reduce((a, s) => a + s.total, 0);
      const resSpent = cResDelivered.reduce((a, r) => a + r.total, 0);
      const totalSpent = salesSpent + resSpent;
      spentMap.set(c.id, totalSpent);

      const pendingSalesDebt = cSales.reduce((a, s) => a + s.pendingDebt, 0);
      const pendingResDebt = cRes
        .filter((r) => r.deliveryStatus !== 'cancelada')
        .reduce((a, r) => a + r.balancePending, 0);

      const purchaseDates = [
        ...cSales.map((s) => s.saleDate),
        ...cResDelivered.map((r) => r.actualDeliveryDate || r.expectedDeliveryDate),
      ].sort();

      const prodCounts = new Map<string, number>();
      for (const s of cSales) {
        for (const it of s.items) {
          prodCounts.set(it.productName, (prodCounts.get(it.productName) ?? 0) + it.quantity);
        }
      }
      for (const r of cResDelivered) {
        for (const it of r.items) {
          prodCounts.set(
            it.productName,
            (prodCounts.get(it.productName) ?? 0) + it.deliveredQuantity
          );
        }
      }
      const favoriteProduct =
        Array.from(prodCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '—';

      const totalOrders = cSales.length + cResDelivered.length;
      const avgTicket = totalOrders > 0 ? totalSpent / totalOrders : 0;

      const segments: SegmentTag[] = [];
      if (totalSpent >= segCfg.vipMinSpent) segments.push('VIP');
      if (totalOrders >= segCfg.frequentMinPurchases) segments.push('Frecuente');
      if (totalOrders <= 1 && diffDays(today, c.registeredDate) <= 15) segments.push('Nuevo');
      const lastDate = purchaseDates[purchaseDates.length - 1] || '';
      if (
        c.status === 'inactivo' ||
        (lastDate && diffDays(today, lastDate) >= segCfg.inactiveDays)
      ) {
        segments.push('Inactivo');
      }
      if (cResPending.length > 0) segments.push('Con reserva pendiente');

      map.set(c.id, {
        purchasesCount: totalOrders,
        totalSpent,
        reservationsCount: cRes.length,
        pendingReservations: cResPending.length,
        pendingPayments: pendingSalesDebt + pendingResDebt,
        deliveriesCount: cResDelivered.length,
        cancellationsCount: cResCancelled.length,
        firstPurchase: purchaseDates[0] || '',
        lastPurchase: lastDate,
        favoriteProduct,
        avgTicket,
        segments,
      });
    }

    // Marcar Top 20% o el mayor comprador con gasto > 0
    const maxSpent = Math.max(0, ...Array.from(spentMap.values()));
    if (maxSpent > 0) {
      for (const [cid, sp] of spentMap.entries()) {
        if (sp >= maxSpent * 0.8) {
          map.get(cid)?.segments.push('Mayor comprador');
        }
      }
    }

    return map;
  }, [customers, sales, reservations, segCfg, today]);

  const openNew = () => {
    setEditing(null);
    setFullName('');
    setDniCe('');
    setWhatsapp('');
    setEmail('');
    setAddress('');
    setBirthDate('');
    setPreferences('');
    setObservations('');
    setStatus('activo');
    setLoyaltyPoints(0);
    setErrorMsg(null);
    setModalOpen(true);
  };

  const openEdit = (c: Customer) => {
    setEditing(c);
    setFullName(c.fullName);
    setDniCe(c.dniCe || '');
    setWhatsapp(c.whatsapp);
    setEmail(c.email);
    setAddress(c.address);
    setBirthDate(c.birthDate);
    setPreferences(c.preferences);
    setObservations(c.observations);
    setStatus(c.status);
    setLoyaltyPoints(c.loyaltyPoints);
    setErrorMsg(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    try {
      if (editing) {
        await updateCustomer(ownerId, userEmail, editing, {
          fullName,
          dniCe,
          phone: whatsapp,
          whatsapp,
          email,
          address,
          birthDate,
          preferences,
          observations,
          status,
          loyaltyPoints,
        });
      } else {
        const code = generateSequentialCode('CLI', customers.length);
        await createCustomer(ownerId, userEmail, {
          customerCode: code,
          fullName,
          dniCe,
          phone: whatsapp,
          whatsapp,
          email,
          address,
          birthDate,
          preferences,
          observations,
          registeredDate: today,
        });
      }
      setModalOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al guardar cliente.');
    } finally {
      setSaving(false);
    }
  };

  const filtered = customers.filter((c) => {
    const metrics = customerMetrics.get(c.id);
    if (segmentFilter !== 'all') {
      if (!metrics?.segments.includes(segmentFilter as SegmentTag)) return false;
    }
    if (
      search &&
      !c.fullName.toLowerCase().includes(search.toLowerCase()) &&
      !c.customerCode.toLowerCase().includes(search.toLowerCase()) &&
      !c.phone.includes(search) &&
      !c.whatsapp.includes(search)
    ) {
      return false;
    }
    return true;
  });

  const detailCustomer = customers.find((c) => c.id === detailCustomerId);
  const detailMetrics = detailCustomer ? customerMetrics.get(detailCustomer.id) : undefined;
  const pageSize = 10;
  const paginated = filtered.slice((page - 1) * pageSize, page * pageSize);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          Segmentación automática configurable en Configuración (Frecuente ≥ {segCfg.frequentMinPurchases} compras · VIP ≥ {formatCurrency(segCfg.vipMinSpent, currency)}).
        </p>
        <button
          type="button"
          onClick={openNew}
          className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 inline-flex items-center gap-2 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          Nuevo Cliente
        </button>
      </div>

      {customers.length === 0 ? (
        <EmptyState
          icon={Users}
          title="Base de clientes vacía"
          description="Registra a tus clientes para llevar su historial de compras, reservas, pagos pendientes, preferencias de panetón y segmentación."
          actionLabel="Registrar primer cliente"
          onAction={openNew}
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
              placeholder="Buscar por nombre, código o teléfono..."
            />
            <select
              value={segmentFilter}
              onChange={(e) => {
                setSegmentFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
            >
              <option value="all">Todos los segmentos</option>
              <option value="VIP">VIP</option>
              <option value="Mayor comprador">Mayor comprador</option>
              <option value="Frecuente">Frecuente</option>
              <option value="Nuevo">Nuevo</option>
              <option value="Con reserva pendiente">Con reserva pendiente</option>
              <option value="Inactivo">Inactivo</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Cliente</th>
                  <th className="px-4 py-3 font-medium">Contacto</th>
                  <th className="px-4 py-3 font-medium">Segmentación</th>
                  <th className="px-4 py-3 font-medium text-right">Compras</th>
                  <th className="px-4 py-3 font-medium text-right">Total Gastado</th>
                  <th className="px-4 py-3 font-medium text-right">Saldo Pend.</th>
                  <th className="px-4 py-3 font-medium text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginated.map((c) => {
                  const m = customerMetrics.get(c.id);
                  return (
                    <tr key={c.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <span className="font-medium text-slate-900 block">{c.fullName}</span>
                        <span className="font-mono text-xs text-slate-500">{c.customerCode}</span>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        <span className="font-mono block">{c.phone || c.whatsapp || '—'}</span>
                        {c.email && <span className="text-slate-400">{c.email}</span>}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        {m && m.segments.length > 0 ? m.segments.join(' · ') : 'Regular'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {m?.purchasesCount ?? 0}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                        {formatCurrency(m?.totalSpent ?? 0, currency)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        <span
                          className={
                            (m?.pendingPayments ?? 0) > 0 ? 'text-amber-700 font-semibold' : 'text-slate-400'
                          }
                        >
                          {formatCurrency(m?.pendingPayments ?? 0, currency)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          onClick={() => setDetailCustomerId(c.id)}
                          className="p-1 text-slate-600 hover:text-slate-900 inline-flex align-middle"
                          title="Ver historial completo"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(c)}
                          className="text-xs text-slate-700 hover:text-slate-900 underline"
                        >
                          Editar
                        </button>
                      </td>
                    </tr>
                  );
                })}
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

      {/* Modal Historial del Cliente */}
      {detailCustomer && detailMetrics && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[90vh] flex flex-col shadow-xl">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {detailCustomer.fullName}
                </h3>
                <p className="text-xs text-slate-500">
                  {detailCustomer.customerCode} · Registrado el{' '}
                  {formatDisplayDate(detailCustomer.registeredDate)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailCustomerId(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <span className="text-slate-500 block">Total gastado</span>
                  <span className="font-mono font-bold text-slate-900">
                    {formatCurrency(detailMetrics.totalSpent, currency)}
                  </span>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <span className="text-slate-500 block">Ticket promedio</span>
                  <span className="font-mono font-bold text-slate-900">
                    {formatCurrency(detailMetrics.avgTicket, currency)}
                  </span>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <span className="text-slate-500 block">Compras / Entregas</span>
                  <span className="font-mono font-bold text-slate-900">
                    {detailMetrics.purchasesCount} ({detailMetrics.deliveriesCount} res.)
                  </span>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <span className="text-slate-500 block">Pagos pendientes</span>
                  <span className="font-mono font-bold text-amber-700">
                    {formatCurrency(detailMetrics.pendingPayments, currency)}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 text-xs border-t border-slate-200 pt-4">
                <div>
                  <span className="text-slate-500 block">Primera / Última compra</span>
                  <span className="font-mono text-slate-800">
                    {detailMetrics.firstPurchase
                      ? `${formatDisplayDate(detailMetrics.firstPurchase)} → ${formatDisplayDate(
                          detailMetrics.lastPurchase
                        )}`
                      : 'Sin compras'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Producto preferido</span>
                  <span className="font-medium text-slate-800">
                    {detailMetrics.favoriteProduct}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Reservas (Pend / Canc)</span>
                  <span className="font-mono text-slate-800">
                    Total: {detailMetrics.reservationsCount} · Pend:{' '}
                    {detailMetrics.pendingReservations} · Canc: {detailMetrics.cancellationsCount}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Puntos fidelización / Estado</span>
                  <span className="font-mono text-slate-800">
                    {detailCustomer.loyaltyPoints} pts ·{' '}
                    <StatusText
                      tone={detailCustomer.status === 'activo' ? 'emerald' : 'slate'}
                      label={detailCustomer.status}
                    />
                  </span>
                </div>
              </div>

              <div className="text-xs text-slate-600 space-y-1 border-t border-slate-200 pt-4">
                <p>
                  <strong>Teléfono / WhatsApp:</strong> {detailCustomer.phone || '—'} /{' '}
                  {detailCustomer.whatsapp || '—'}
                </p>
                <p>
                  <strong>Dirección:</strong> {detailCustomer.address || '—'}
                </p>
                <p>
                  <strong>Cumpleaños:</strong>{' '}
                  {detailCustomer.birthDate ? formatDisplayDate(detailCustomer.birthDate) : '—'}
                </p>
                <p>
                  <strong>Preferencias:</strong> {detailCustomer.preferences || '—'}
                </p>
                <p>
                  <strong>Observaciones:</strong> {detailCustomer.observations || '—'}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Crear / Editar Cliente */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-xl w-full max-h-[90vh] flex flex-col shadow-xl">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {editing ? 'Editar Cliente' : 'Registrar Nuevo Cliente'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 overflow-y-auto space-y-4">
              {errorMsg && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                  {errorMsg}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Nombre completo *
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">DNI / CE</label>
                  <input
                    type="text"
                    value={dniCe}
                    onChange={(e) => setDniCe(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Teléfono WhatsApp *
                  </label>
                  <input
                    type="text"
                    required
                    value={whatsapp}
                    onChange={(e) => setWhatsapp(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Correo</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Fecha de nacimiento
                  </label>
                  <input
                    type="date"
                    value={birthDate}
                    onChange={(e) => setBirthDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Dirección</label>
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Preferencias de producto
                  </label>
                  <input
                    type="text"
                    value={preferences}
                    onChange={(e) => setPreferences(e.target.value)}
                    placeholder="Ej: Prefiere panetón de chocolate en caja regalo"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                {editing && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Estado</label>
                      <select
                        value={status}
                        onChange={(e) => setStatus(e.target.value as 'activo' | 'inactivo')}
                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                      >
                        <option value="activo">Activo</option>
                        <option value="inactivo">Inactivo</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Puntos fidelización
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={loyaltyPoints}
                        onChange={(e) => setLoyaltyPoints(Number(e.target.value))}
                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                      />
                    </div>
                  </>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Observaciones</label>
                <textarea
                  rows={2}
                  value={observations}
                  onChange={(e) => setObservations(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-sm border border-slate-200 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg"
                >
                  {saving ? 'Guardando...' : 'Guardar Cliente'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
