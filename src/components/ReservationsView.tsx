import React from 'react';
import {
  Banknote,
  CalendarClock,
  CheckCircle2,
  MessageCircle,
  PackageCheck,
  Pencil,
  Plus,
  Printer,
  Trash2,
  Truck,
  X,
  XCircle,
} from 'lucide-react';
import {
  addReservationPayment,
  cancelReservation,
  confirmReservation,
  createReservation,
  deliverReservation,
  markReservationReady,
  updateReservationShipping,
  updateReservationStatus,
} from '../services/erpService';
import type {
  BusinessSettings,
  CurrencyCode,
  Customer,
  ErpRole,
  Lot,
  NavModule,
  PrintableDocumentData,
  Product,
  Reservation,
  ReservationDeliveryStatus,
  ReservationItem,
} from '../types/erp';
import {
  addDays,
  formatCurrency,
  formatDisplayDate,
  formatDisplayTime12h,
  generateSequentialCode,
} from '../utils/formatters';
import {
  ConfirmDialog,
  EmptyState,
  Pagination,
  SearchInput,
  StatusText,
} from './ui/DataTableControls';
import { PickupSection } from './ui/PickupSection';

interface DraftResLine {
  productId: string;
  lotId: string;
  quantity: number;
  agreedUnitPrice: number;
}

const DELIVERY_LABELS: Record<Reservation['deliveryStatus'], string> = {
  pendiente: 'Pendiente',
  confirmada: 'Confirmada',
  lista: 'Lista p/ entregar',
  entrega_parcial: 'Entrega parcial',
  entregada: 'Entregada',
  cancelada: 'Cancelada',
};

const HOURS_12 = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'));
const MINUTES_60 = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));

function parseTime24To12Parts(time24: string): {
  hour12: string;
  minute: string;
  period: 'AM' | 'PM';
} {
  const match = (time24 || '').trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return { hour12: '04', minute: '00', period: 'PM' };
  const h24 = Math.min(23, Math.max(0, Number(match[1])));
  const min = String(Math.min(59, Math.max(0, Number(match[2])))).padStart(2, '0');
  const period: 'AM' | 'PM' = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return { hour12: String(h12).padStart(2, '0'), minute: min, period };
}

function buildTime24From12Parts(hour12: string, minute: string, period: 'AM' | 'PM'): string {
  const h = Math.min(12, Math.max(1, Number(hour12) || 12));
  let h24 = h % 12;
  if (period === 'PM') h24 += 12;
  return `${String(h24).padStart(2, '0')}:${minute.padStart(2, '0')}`;
}

export function ReservationsView({
  ownerId,
  userEmail,
  userRole = 'administrador',
  today,
  currency,
  settings,
  products,
  lots,
  customers,
  reservations,
  movementCount,
  onPrintSummary,
  onNavigate,
}: {
  ownerId: string;
  userEmail: string;
  userRole?: ErpRole;
  today: string;
  currency: CurrencyCode;
  settings: BusinessSettings | null;
  products: Product[];
  lots: Lot[];
  customers: Customer[];
  reservations: Reservation[];
  movementCount: number;
  onPrintSummary: (doc: PrintableDocumentData) => void;
  onNavigate: (m: NavModule) => void;
}) {
  const isAdmin = userRole === 'administrador';
  const [search, setSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState('all');
  const [page, setPage] = React.useState(1);

  // Nueva reserva
  const [newModal, setNewModal] = React.useState(false);
  const [customerId, setCustomerId] = React.useState('');
  const [expectedDeliveryDate, setExpectedDeliveryDate] = React.useState(() => addDays(today, 2));
  const [hasDeliveryTime, setHasDeliveryTime] = React.useState(true);
  const [expectedDeliveryTime, setExpectedDeliveryTime] = React.useState('16:00');
  const [advancePaid, setAdvancePaid] = React.useState(0);
  const [paymentMethod, setPaymentMethod] = React.useState(
    settings?.paymentMethods[0] || 'Yape'
  );
  const [confirmImmediately, setConfirmImmediately] = React.useState(true);
  const [observations, setObservations] = React.useState('');
  const [lines, setLines] = React.useState<DraftResLine[]>([]);
  const [pickupOption, setPickupOption] = React.useState('');
  const [pickupNotes, setPickupNotes] = React.useState('');
  const [isNationalShipping, setIsNationalShipping] = React.useState(false);
  const [shippingDepartment, setShippingDepartment] = React.useState('');
  const [shippingProvince, setShippingProvince] = React.useState('');
  const [shippingDistrict, setShippingDistrict] = React.useState('');
  const [shippingAddress, setShippingAddress] = React.useState('');
  const [transportAgency, setTransportAgency] = React.useState('');
  const [shippingTracking, setShippingTracking] = React.useState('');

  // Modal abono
  const [payTarget, setPayTarget] = React.useState<Reservation | null>(null);
  const [payAmount, setPayAmount] = React.useState(0);
  const [payMethod, setPayMethod] = React.useState('Yape');
  const [payNote, setPayNote] = React.useState('');

  // Modal entrega parcial/total
  const [deliverTarget, setDeliverTarget] = React.useState<Reservation | null>(null);
  const [deliverQtys, setDeliverQtys] = React.useState<number[]>([]);
  const [deliverLotIds, setDeliverLotIds] = React.useState<string[]>([]);
  const [deliverExtraPay, setDeliverExtraPay] = React.useState(0);
  const [deliverPayMethod, setDeliverPayMethod] = React.useState('Efectivo');

  // Actualizar guía de envío
  const [shippingTarget, setShippingTarget] = React.useState<Reservation | null>(null);
  const [editTracking, setEditTracking] = React.useState('');
  const [editAgency, setEditAgency] = React.useState('');

  // Cancelar
  const [cancelTarget, setCancelTarget] = React.useState<Reservation | null>(null);

  // Modificar estado (Solo Administrador)
  const [statusTarget, setStatusTarget] = React.useState<Reservation | null>(null);
  const [nextStatus, setNextStatus] = React.useState<ReservationDeliveryStatus>('confirmada');
  const [statusReason, setStatusReason] = React.useState('');

  const [saving, setSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const productsById = React.useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const activeProducts = React.useMemo(() => {
    const active = products.filter((p) => p.status === 'activo');
    return active.length > 0 ? active : products;
  }, [products]);
  const activeLots = React.useMemo(
    () => lots.filter((l) => l.status !== 'anulado' && l.availableStock > 0),
    [lots]
  );

  const paymentMethods = settings?.paymentMethods || [
    'Efectivo',
    'Yape',
    'Plin',
    'Transferencia',
    'Tarjeta',
    'Otro',
  ];

  const openNewModal = () => {
    const firstCust = customers[0];
    const firstProd = activeProducts[0];
    setCustomerId(firstCust?.id || '');
    setExpectedDeliveryDate(addDays(today, 2));
    setHasDeliveryTime(true);
    setExpectedDeliveryTime('16:00');
    setAdvancePaid(0);
    setPaymentMethod(paymentMethods[0] || 'Efectivo');
    setConfirmImmediately(true);
    setPickupOption('');
    setPickupNotes('');
    setIsNationalShipping(false);
    setShippingDepartment('');
    setShippingProvince('');
    setShippingDistrict('');
    setShippingAddress('');
    setTransportAgency('');
    setShippingTracking('');
    setObservations('');
    setErrorMsg(null);
    if (firstProd) {
      setLines([
        {
          productId: firstProd.id,
          lotId: '',
          quantity: 1,
          agreedUnitPrice: firstProd.suggestedPrice ?? 32,
        },
      ]);
    } else {
      setLines([]);
    }
    setNewModal(true);
  };

  const draftTotal = lines.reduce((a, l) => a + l.quantity * l.agreedUnitPrice, 0);

  const handleSelectPickupOption = (nextOption: string) => {
    const prevWasCourier = /shalom|olva/i.test(pickupOption);
    const nextIsCourier = /shalom|olva/i.test(nextOption);
    setPickupOption(nextOption);
    if (nextIsCourier) {
      setIsNationalShipping(true);
      setTransportAgency(nextOption.trim());
    } else if (prevWasCourier) {
      setIsNationalShipping(false);
      setTransportAgency((prevAgency) =>
        /shalom|olva/i.test(prevAgency) ? '' : prevAgency
      );
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cust = customers.find((c) => c.id === customerId);
    if (!cust) {
      setErrorMsg('Seleccione un cliente válido.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      const lotsById = new Map(activeLots.map((l) => [l.id, l]));
      const resItems: ReservationItem[] = lines.map((line) => {
        const prod = productsById.get(line.productId);
        if (!prod) throw new Error('Seleccione un producto válido.');
        const selectedLot = line.lotId ? lotsById.get(line.lotId) : undefined;
        if (line.lotId && !selectedLot) {
          throw new Error(`El lote seleccionado para ${prod.name} ya no está disponible.`);
        }
        if (selectedLot && confirmImmediately && line.quantity > selectedLot.availableStock) {
          throw new Error(
            `Stock disponible insuficiente en lote ${selectedLot.lotCode} (Disp: ${selectedLot.availableStock}).`
          );
        }
        return {
          productId: prod.id,
          productName: prod.name,
          variant: prod.presentation,
          lotId: selectedLot ? selectedLot.id : '',
          lotCode: selectedLot ? selectedLot.lotCode : 'Por asignar',
          quantity: line.quantity,
          deliveredQuantity: 0,
          agreedUnitPrice: line.agreedUnitPrice,
          unitCost:
            selectedLot && selectedLot.unitCost > 0
              ? selectedLot.unitCost
              : prod.estimatedCost ?? 0,
          subtotal: Number((line.quantity * line.agreedUnitPrice).toFixed(2)),
        };
      });

      const code = generateSequentialCode('RES', reservations.length);
      await createReservation(ownerId, userEmail, {
        reservationNumber: code,
        createdDate: today,
        customer: cust,
        pickupOption,
        pickupNotes,
        isNationalShipping,
        shippingDepartment,
        shippingProvince,
        shippingDistrict,
        shippingAddress,
        transportAgency,
        shippingTracking,
        items: resItems,
        advancePaid,
        expectedDeliveryDate,
        expectedDeliveryTime: hasDeliveryTime ? expectedDeliveryTime : '',
        paymentMethod,
        confirmImmediately,
        observations,
        productsById,
      });
      setNewModal(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo crear la reserva.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    setSaving(true);
    try {
      await addReservationPayment(
        ownerId,
        userEmail,
        payTarget,
        payAmount,
        payMethod,
        today,
        payNote
      );
      setPayTarget(null);
    } finally {
      setSaving(false);
    }
  };

  const handleDeliver = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deliverTarget) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await deliverReservation(
        ownerId,
        userEmail,
        deliverTarget,
        deliverQtys,
        deliverExtraPay,
        deliverPayMethod,
        today,
        productsById,
        movementCount,
        deliverLotIds
      );
      setDeliverTarget(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al procesar entrega.');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateShipping = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shippingTarget) return;
    setSaving(true);
    try {
      await updateReservationShipping(
        ownerId,
        userEmail,
        shippingTarget,
        editTracking,
        editAgency
      );
      setShippingTarget(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al actualizar guía.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmCancel = async (reason: string) => {
    if (!cancelTarget) return;
    setSaving(true);
    try {
      await cancelReservation(ownerId, userEmail, cancelTarget, reason, productsById);
      setCancelTarget(null);
    } finally {
      setSaving(false);
    }
  };

  const handleChangeStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusTarget) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await updateReservationStatus(statusTarget, nextStatus, statusReason);
      setStatusTarget(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo cambiar el estado.');
    } finally {
      setSaving(false);
    }
  };

  const plus3Days = addDays(today, 3);
  const filtered = reservations.filter((r) => {
    const isOverdue =
      r.deliveryStatus !== 'entregada' &&
      r.deliveryStatus !== 'cancelada' &&
      r.expectedDeliveryDate < today;
    const isUpcoming =
      r.deliveryStatus !== 'entregada' &&
      r.deliveryStatus !== 'cancelada' &&
      r.expectedDeliveryDate >= today &&
      r.expectedDeliveryDate <= plus3Days;

    if (statusFilter === 'pendientes_activas') {
      if (r.deliveryStatus === 'entregada' || r.deliveryStatus === 'cancelada') return false;
    } else if (statusFilter === 'atrasadas') {
      if (!isOverdue) return false;
    } else if (statusFilter === 'proximas') {
      if (!isUpcoming) return false;
    } else if (statusFilter !== 'all' && r.deliveryStatus !== statusFilter) {
      return false;
    }

    if (
      search &&
      !r.reservationNumber.toLowerCase().includes(search.toLowerCase()) &&
      !r.customerName.toLowerCase().includes(search.toLowerCase())
    ) {
      return false;
    }
    return true;
  });

  const pageSize = 10;
  const paginated = filtered.slice((page - 1) * pageSize, page * pageSize);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          Puedes seleccionar el lote al momento de reservar o dejarlo para descontar después al entregar.
        </p>
        <button
          type="button"
          onClick={openNewModal}
          disabled={customers.length === 0 || activeProducts.length === 0}
          className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-2 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          Nueva Reserva
        </button>
      </div>

      {errorMsg && !newModal && !deliverTarget && !statusTarget && !shippingTarget && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center justify-between">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="underline">
            Cerrar
          </button>
        </div>
      )}

      {customers.length === 0 || (activeProducts.length === 0 && reservations.length === 0) ? (
        <EmptyState
          icon={CalendarClock}
          title={
            customers.length === 0
              ? 'Registra un cliente para crear reservas'
              : 'Registra al menos un producto para crear reservas'
          }
          description={
            customers.length === 0
              ? 'Las reservas requieren asociarse a un cliente registrado con datos de contacto y entrega.'
              : 'Agrega panetones en el catálogo de Productos para poder tomar pedidos anticipados.'
          }
          actionLabel={customers.length === 0 ? 'Ir a Clientes' : 'Ir a Productos'}
          onAction={() => onNavigate(customers.length === 0 ? 'clientes' : 'productos')}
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
              placeholder="Buscar por N° reserva o cliente..."
            />
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
            >
              <option value="all">Todos los estados</option>
              <option value="pendientes_activas">Activas (por entregar)</option>
              <option value="proximas">Próximas (3 días)</option>
              <option value="atrasadas">Atrasadas</option>
              <option value="pendiente">Pendiente confirmar</option>
              <option value="confirmada">Confirmada</option>
              <option value="lista">Lista para entregar</option>
              <option value="entrega_parcial">Entrega parcial</option>
              <option value="entregada">Entregada</option>
              <option value="cancelada">Cancelada</option>
            </select>
          </div>

          {filtered.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No hay reservas que coincidan con los filtros actuales.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-medium">N° Reserva / Entrega</th>
                    <th className="px-4 py-3 font-medium">Cliente</th>
                    <th className="px-4 py-3 font-medium">Productos</th>
                    <th className="px-4 py-3 font-medium text-right">Total</th>
                    <th className="px-4 py-3 font-medium text-right">Adelanto / Saldo</th>
                    <th className="px-4 py-3 font-medium">Pago</th>
                    <th className="px-4 py-3 font-medium">Estado Entrega</th>
                    <th className="px-4 py-3 font-medium text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginated.map((r) => {
                    const isOverdue =
                      r.deliveryStatus !== 'entregada' &&
                      r.deliveryStatus !== 'cancelada' &&
                      r.expectedDeliveryDate < today;
                    const totalQty = r.items.reduce((a, it) => a + it.quantity, 0);
                    const deliveredQty = r.items.reduce((a, it) => a + it.deliveredQuantity, 0);

                    return (
                      <tr key={r.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <span className="font-mono text-xs font-semibold text-slate-900 block">
                            {r.reservationNumber}
                          </span>
                          <span
                            className={`font-mono text-xs ${
                              isOverdue ? 'text-rose-700 font-semibold' : 'text-slate-500'
                            }`}
                          >
                            {formatDisplayDate(r.expectedDeliveryDate)}{' '}
                            {r.expectedDeliveryTime
                              ? formatDisplayTime12h(r.expectedDeliveryTime)
                              : ''}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className="font-medium text-slate-900 block">
                            {r.customerName}
                          </span>
                          <span className="font-mono text-xs text-slate-500">
                            {r.customerPhone}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          <span className="font-mono font-medium text-slate-800 block">
                            {deliveredQty}/{totalQty} entregados
                          </span>
                          <span className="truncate max-w-[220px] block">
                            {r.items
                              .map(
                                (it) =>
                                  `${it.productName} (${it.quantity}${
                                    it.lotId ? ` · ${it.lotCode}` : ''
                                  })`
                              )
                              .join(', ')}
                          </span>
                          {r.pickupOption && (
                            <span className="block text-[11px] text-slate-500 mt-0.5 truncate max-w-[200px]">
                              Recojo: {r.pickupOption}
                              {r.pickupNotes ? ` (${r.pickupNotes})` : ''}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                          {formatCurrency(r.total, currency)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-xs">
                          <span className="block text-emerald-700">
                            {formatCurrency(r.advancePaid, currency)}
                          </span>
                          <span className="block text-amber-700 font-medium">
                            Saldo: {formatCurrency(r.balancePending, currency)}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <StatusText
                            tone={
                              r.paymentStatus === 'pagada'
                                ? 'emerald'
                                : r.paymentStatus === 'parcial'
                                ? 'amber'
                                : 'rose'
                            }
                            label={
                              r.paymentStatus === 'pagada'
                                ? 'Pagada'
                                : r.paymentStatus === 'parcial'
                                ? 'Parcial'
                                : 'Pendiente'
                            }
                          />
                        </td>
                        <td className="px-4 py-3 space-y-1">
                          <div className="flex items-center gap-1.5">
                            <StatusText
                              tone={
                                r.deliveryStatus === 'entregada'
                                  ? 'emerald'
                                  : r.deliveryStatus === 'cancelada'
                                  ? 'rose'
                                  : r.deliveryStatus === 'lista'
                                  ? 'blue'
                                  : 'amber'
                              }
                              label={DELIVERY_LABELS[r.deliveryStatus]}
                            />
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => {
                                  setStatusTarget(r);
                                  setNextStatus(r.deliveryStatus);
                                  setStatusReason('');
                                  setErrorMsg(null);
                                }}
                                className="p-1 text-slate-400 hover:text-slate-900 rounded"
                                title="Modificar estado de reserva (Administrador)"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                          {isOverdue && (
                            <span className="block text-[11px] font-semibold text-rose-700">
                              Atrasada
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              const cust = customers.find((c) => c.id === r.customerId);
                              onPrintSummary({
                                kind: 'reserva',
                                code: r.reservationNumber,
                                dateStr: `Creada: ${formatDisplayDate(r.createdDate)}`,
                                customerName: r.customerName,
                                customerPhone: cust?.whatsapp || cust?.phone || r.customerPhone,
                                customerAddress: cust?.address || r.shippingAddress || '',
                                customerDniCe: cust?.dniCe || '',
                                shippingSummary: r.isNationalShipping
                                  ? `Envío Nacional — Dpto: ${r.shippingDepartment || '—'}, Prov: ${r.shippingProvince || '—'}, Dist: ${r.shippingDistrict || '—'}, Dir: ${r.shippingAddress || '—'}, Agencia: ${r.transportAgency || '—'}, Guía: ${r.shippingTracking || '—'}`
                                  : undefined,
                                paymentMethod: r.paymentMethod,
                                paymentStatus: r.paymentStatus,
                                deliveryInfo: `Entrega: ${formatDisplayDate(
                                  r.expectedDeliveryDate
                                )}${
                                  r.expectedDeliveryTime
                                    ? ' ' + formatDisplayTime12h(r.expectedDeliveryTime)
                                    : ''
                                } (${DELIVERY_LABELS[r.deliveryStatus]})${
                                  r.pickupOption
                                    ? ` · Recojo: ${r.pickupOption}${r.pickupNotes ? ` (${r.pickupNotes})` : ''}`
                                    : ''
                                }`,
                                items: r.items.map((it) => ({
                                  name: it.productName,
                                  lotCode: it.lotCode || 'Por asignar',
                                  qty: it.quantity,
                                  unitPrice: it.agreedUnitPrice,
                                  discount: 0,
                                  subtotal: it.subtotal,
                                })),
                                subtotal: r.total,
                                discountTotal: 0,
                                total: r.total,
                                paidAmount: r.advancePaid,
                                pendingBalance: r.balancePending,
                                observations: r.observations,
                              });
                            }}
                            className="p-1 text-slate-600 hover:text-slate-900 inline-flex align-middle"
                            title="Imprimir resumen"
                          >
                            <Printer className="w-4 h-4" />
                          </button>

                          {r.isNationalShipping && (() => {
                            const cust = customers.find((c) => c.id === r.customerId);
                            const phoneClean = (cust?.whatsapp || cust?.phone || r.customerPhone || '').replace(/[^0-9]/g, '');
                            const customerDisplay = r.customerName.trim() || 'cliente';
                            const msg = encodeURIComponent(
                              `Hola ${customerDisplay}! Te escribimos de BORGOROSSO para informarte sobre el envío nacional de tu reserva #${r.reservationNumber}.\n\n📦 *Datos de Despacho:*\n• Agencia / Courier: ${r.transportAgency || 'Pendiente'}\n• N° de Guía / Tracking: ${r.shippingTracking || 'Pendiente'}\n• Destino: ${r.shippingDepartment || ''} - ${r.shippingProvince || ''} (${r.shippingAddress || ''})\n\n¡Gracias por tu reserva!`
                            );
                            const waUrl = phoneClean ? `https://wa.me/${phoneClean}?text=${msg}` : `https://wa.me/?text=${msg}`;
                            return (
                              <>
                                {!(r.shippingTracking || '').trim() && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setShippingTarget(r);
                                      setEditTracking(r.shippingTracking || '');
                                      setEditAgency(r.transportAgency || '');
                                    }}
                                    className="p-1 text-sky-700 hover:text-sky-900 inline-flex align-middle"
                                    title="Actualizar Guía / Tracking de Envío"
                                  >
                                    <Truck className="w-4 h-4" />
                                  </button>
                                )}
                                <a
                                  href={waUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="p-1 text-emerald-700 hover:text-emerald-900 inline-flex align-middle"
                                  title="Enviar datos de envío por WhatsApp"
                                >
                                  <MessageCircle className="w-4 h-4" />
                                </a>
                              </>
                            );
                          })()}

                          {r.deliveryStatus === 'pendiente' && (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await confirmReservation(ownerId, userEmail, r, productsById);
                                } catch (err) {
                                  setErrorMsg(err instanceof Error ? err.message : 'Error');
                                }
                              }}
                              className="p-1 text-sky-700 hover:text-sky-900 inline-flex align-middle"
                              title="Confirmar reserva"
                            >
                              <CheckCircle2 className="w-4 h-4" />
                            </button>
                          )}

                          {r.deliveryStatus === 'confirmada' && (
                            <button
                              type="button"
                              onClick={() => markReservationReady(ownerId, userEmail, r)}
                              className="text-[11px] text-sky-700 hover:underline px-1"
                            >
                              Marcar lista
                            </button>
                          )}

                          {r.deliveryStatus !== 'cancelada' && r.paymentStatus !== 'pagada' && (
                            <button
                              type="button"
                              onClick={() => {
                                setPayTarget(r);
                                setPayAmount(r.balancePending);
                                setPayMethod(r.paymentMethod);
                                setPayNote('');
                              }}
                              className="p-1 text-emerald-700 hover:text-emerald-900 inline-flex align-middle"
                              title="Registrar pago / abono"
                            >
                              <Banknote className="w-4 h-4" />
                            </button>
                          )}

                          {r.deliveryStatus !== 'entregada' && r.deliveryStatus !== 'cancelada' && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setDeliverTarget(r);
                                  setDeliverQtys(
                                    r.items.map((it) => Math.max(0, it.quantity - it.deliveredQuantity))
                                  );
                                  setDeliverLotIds(
                                    r.items.map((it) => {
                                      if (it.lotId) return it.lotId;
                                      const firstMatch = activeLots.find((l) => l.productId === it.productId);
                                      return firstMatch?.id || '';
                                    })
                                  );
                                  setDeliverExtraPay(r.balancePending);
                                  setDeliverPayMethod(r.paymentMethod);
                                  setErrorMsg(null);
                                }}
                                className="p-1 text-slate-900 hover:text-amber-700 inline-flex align-middle"
                                title="Registrar entrega"
                              >
                                <PackageCheck className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setCancelTarget(r)}
                                className="p-1 text-rose-600 hover:text-rose-800 inline-flex align-middle"
                                title="Cancelar reserva"
                              >
                                <XCircle className="w-4 h-4" />
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <Pagination
            page={page}
            totalItems={filtered.length}
            pageSize={pageSize}
            onPageChange={setPage}
          />
        </div>
      )}

      {/* Modal Nueva Reserva */}
      {newModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[92vh] flex flex-col shadow-xl">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                Crear Reserva / Pedido Anticipado
              </h3>
              <button
                type="button"
                onClick={() => setNewModal(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="p-6 overflow-y-auto space-y-4">
              {errorMsg && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                  {errorMsg}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Cliente *</label>
                  <select
                    required
                    value={customerId}
                    onChange={(e) => setCustomerId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.fullName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Fecha entrega prevista *
                  </label>
                  <input
                    type="date"
                    required
                    value={expectedDeliveryDate}
                    onChange={(e) => setExpectedDeliveryDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1 flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={hasDeliveryTime}
                      onChange={(e) => setHasDeliveryTime(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    Hora de entrega (12h)
                  </label>
                  {(() => {
                    const { hour12, minute, period } = parseTime24To12Parts(expectedDeliveryTime);
                    return (
                      <div
                        className={`flex items-center gap-1 px-2 py-1.5 border border-slate-200 rounded-lg font-mono text-sm ${
                          !hasDeliveryTime ? 'opacity-50 bg-slate-100' : 'bg-white'
                        }`}
                      >
                        <select
                          disabled={!hasDeliveryTime}
                          value={hour12}
                          onChange={(e) =>
                            setExpectedDeliveryTime(
                              buildTime24From12Parts(e.target.value, minute, period)
                            )
                          }
                          aria-label="Hora"
                          className="bg-transparent focus:outline-none py-0.5"
                        >
                          {HOURS_12.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                        <span className="text-slate-400">:</span>
                        <select
                          disabled={!hasDeliveryTime}
                          value={minute}
                          onChange={(e) =>
                            setExpectedDeliveryTime(
                              buildTime24From12Parts(hour12, e.target.value, period)
                            )
                          }
                          aria-label="Minutos"
                          className="bg-transparent focus:outline-none py-0.5"
                        >
                          {MINUTES_60.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                        <select
                          disabled={!hasDeliveryTime}
                          value={period}
                          onChange={(e) =>
                            setExpectedDeliveryTime(
                              buildTime24From12Parts(
                                hour12,
                                minute,
                                e.target.value as 'AM' | 'PM'
                              )
                            )
                          }
                          aria-label="AM o PM"
                          className="ml-auto bg-slate-100 rounded px-1.5 py-0.5 text-xs font-semibold text-slate-700 focus:outline-none"
                        >
                          <option value="AM">AM</option>
                          <option value="PM">PM</option>
                        </select>
                      </div>
                    );
                  })()}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800">Productos reservados</span>
                  <button
                    type="button"
                    onClick={() => {
                      const prod = activeProducts[0];
                      if (!prod) return;
                      setLines([
                        ...lines,
                        {
                          productId: prod.id,
                          lotId: '',
                          quantity: 1,
                          agreedUnitPrice: prod.suggestedPrice ?? 32,
                        },
                      ]);
                    }}
                    className="text-xs font-medium text-slate-900 underline"
                  >
                    + Agregar producto
                  </button>
                </div>

                {lines.map((line, idx) => {
                  const matchingLots = activeLots.filter((l) => l.productId === line.productId);
                  const selectedLot = line.lotId
                    ? matchingLots.find((l) => l.id === line.lotId)
                    : undefined;
                  const totalAvailForProd = matchingLots.reduce(
                    (acc, l) => acc + l.availableStock,
                    0
                  );
                  return (
                    <div
                      key={idx}
                      className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end bg-slate-50 p-3 rounded-lg border border-slate-200"
                    >
                      <div className="sm:col-span-4">
                        <label className="block text-[11px] text-slate-600 mb-1">
                          Producto *
                        </label>
                        <select
                          value={line.productId}
                          onChange={(e) => {
                            const prod = productsById.get(e.target.value);
                            const copy = [...lines];
                            copy[idx] = {
                              ...copy[idx],
                              productId: e.target.value,
                              lotId: '',
                              agreedUnitPrice: prod?.suggestedPrice ?? copy[idx].agreedUnitPrice,
                            };
                            setLines(copy);
                          }}
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                        >
                          {activeProducts.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} · {p.presentation}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] text-slate-600 mb-1">
                          Lote de stock
                        </label>
                        <select
                          value={line.lotId}
                          onChange={(e) => {
                            const nextLotId = e.target.value;
                            const nextLot = matchingLots.find((l) => l.id === nextLotId);
                            const copy = [...lines];
                            copy[idx] = {
                              ...copy[idx],
                              lotId: nextLotId,
                              quantity:
                                nextLot && confirmImmediately
                                  ? Math.min(copy[idx].quantity, Math.max(1, nextLot.availableStock))
                                  : copy[idx].quantity,
                            };
                            setLines(copy);
                          }}
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white font-mono"
                        >
                          <option value="">Descontar después (al entregar)</option>
                          {matchingLots.map((l) => (
                            <option key={l.id} value={l.id}>
                              {l.lotCode} (Disp: {l.availableStock})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] text-slate-600 mb-1">
                          Cant. ({selectedLot ? `Máx: ${selectedLot.availableStock}` : `Disp: ${totalAvailForProd}`})
                        </label>
                        <input
                          type="number"
                          min="1"
                          max={selectedLot && confirmImmediately ? selectedLot.availableStock : undefined}
                          required
                          value={line.quantity}
                          onChange={(e) => {
                            const rawQty = Math.max(1, Number(e.target.value));
                            const boundedQty =
                              selectedLot && confirmImmediately
                                ? Math.min(rawQty, Math.max(1, selectedLot.availableStock))
                                : rawQty;
                            const copy = [...lines];
                            copy[idx] = { ...copy[idx], quantity: boundedQty };
                            setLines(copy);
                          }}
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white font-mono"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] text-slate-600 mb-1">
                          P. Acordado ({currency})
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          required
                          value={line.agreedUnitPrice}
                          onChange={(e) => {
                            const copy = [...lines];
                            copy[idx] = { ...copy[idx], agreedUnitPrice: Number(e.target.value) };
                            setLines(copy);
                          }}
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white font-mono"
                        />
                      </div>
                      <div className="sm:col-span-1 flex justify-end">
                        {lines.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                            className="p-1.5 text-rose-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-slate-200 pt-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Adelanto ({currency})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max={draftTotal}
                    value={advancePaid}
                    onChange={(e) => setAdvancePaid(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Método de pago
                  </label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    {paymentMethods.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 flex flex-col justify-center">
                  <span className="text-xs text-slate-500">Total / Saldo</span>
                  <span className="text-sm font-bold font-mono tabular-nums text-slate-900">
                    {formatCurrency(draftTotal, currency)} · Saldo:{' '}
                    {formatCurrency(Math.max(0, draftTotal - advancePaid), currency)}
                  </span>
                </div>
              </div>

              <PickupSection
                settings={settings}
                pickupOption={pickupOption}
                onChangePickupOption={handleSelectPickupOption}
                pickupNotes={pickupNotes}
                onChangePickupNotes={setPickupNotes}
                onError={setErrorMsg}
              />

              {isNationalShipping && (
                <div className="border border-slate-200 rounded-lg p-4 bg-slate-50 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800">
                      Envío Nacional (Despacho a otro departamento / provincia)
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">Departamento</label>
                      <input
                        type="text"
                        value={shippingDepartment}
                        onChange={(e) => setShippingDepartment(e.target.value)}
                        placeholder="Ej: Arequipa"
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">Provincia</label>
                      <input
                        type="text"
                        value={shippingProvince}
                        onChange={(e) => setShippingProvince(e.target.value)}
                        placeholder="Ej: Arequipa"
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">Distrito</label>
                      <input
                        type="text"
                        value={shippingDistrict}
                        onChange={(e) => setShippingDistrict(e.target.value)}
                        placeholder="Ej: Yanahuara"
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] text-slate-600 mb-1">Dirección de destino</label>
                      <input
                        type="text"
                        value={shippingAddress}
                        onChange={(e) => setShippingAddress(e.target.value)}
                        placeholder="Ej: Av. Ejército 123"
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">Agencia / Courier</label>
                      <input
                        type="text"
                        value={transportAgency}
                        onChange={(e) => setTransportAgency(e.target.value)}
                        placeholder="Ej: Marvisur / Olva"
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-slate-600 mb-1">N° de Guía / Tracking</label>
                      <input
                        type="text"
                        value={shippingTracking}
                        onChange={(e) => setShippingTracking(e.target.value)}
                        placeholder="Ej: GUIA-987654"
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white font-mono"
                      />
                    </div>
                  </div>
                </div>
              )}

              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={confirmImmediately}
                  onChange={(e) => setConfirmImmediately(e.target.checked)}
                  className="rounded border-slate-300"
                />
                {lines.some((l) => Boolean(l.lotId))
                  ? 'Confirmar reserva inmediatamente (separa el stock de los lotes seleccionados)'
                  : 'Confirmar reserva inmediatamente (el lote se asignará y descontará al entregar)'}
              </label>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Observaciones</label>
                <input
                  type="text"
                  value={observations}
                  onChange={(e) => setObservations(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setNewModal(false)}
                  className="px-4 py-2 text-sm border border-slate-200 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving || lines.length === 0}
                  className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg"
                >
                  {saving ? 'Guardando...' : 'Guardar Reserva'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Pago / Abono */}
      {payTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">
              Registrar Pago — {payTarget.reservationNumber}
            </h3>
            <form onSubmit={handleAddPayment} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Monto ({currency}) — Máx {formatCurrency(payTarget.balancePending, currency)}
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={payTarget.balancePending}
                  required
                  value={payAmount}
                  onChange={(e) => setPayAmount(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Método</label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  {paymentMethods.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nota</label>
                <input
                  type="text"
                  value={payNote}
                  onChange={(e) => setPayNote(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPayTarget(null)}
                  className="px-4 py-2 text-sm border border-slate-200 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg"
                >
                  {saving ? 'Guardando...' : 'Registrar Abono'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Entrega Parcial / Total */}
      {deliverTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-xl w-full p-6 space-y-4 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">
              Entregar Reserva — {deliverTarget.reservationNumber}
            </h3>
            {errorMsg && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {errorMsg}
              </div>
            )}
            <form onSubmit={handleDeliver} className="space-y-4">
              <div className="space-y-2">
                {deliverTarget.items.map((it, idx) => {
                  const remaining = it.quantity - it.deliveredQuantity;
                  const matchingLots = activeLots.filter((l) => l.productId === it.productId);
                  return (
                    <div
                      key={idx}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 p-3 rounded-lg border border-slate-200 text-xs"
                    >
                      <div className="flex-1 space-y-1.5">
                        <span className="font-medium text-slate-900 block">{it.productName}</span>
                        <span className="font-mono text-slate-500 block">
                          Pendiente: {remaining} uds
                        </span>
                        {it.lotId ? (
                          <span className="font-mono text-slate-600 block">
                            Lote asignado: {it.lotCode}
                          </span>
                        ) : (
                          <div>
                            <label className="block text-[11px] text-slate-600 mb-0.5">
                              Seleccionar lote para despacho *
                            </label>
                            {matchingLots.length > 0 ? (
                              <select
                                value={deliverLotIds[idx] ?? ''}
                                onChange={(e) => {
                                  const copy = [...deliverLotIds];
                                  copy[idx] = e.target.value;
                                  setDeliverLotIds(copy);
                                }}
                                className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white font-mono"
                              >
                                <option value="">Seleccionar lote...</option>
                                {matchingLots.map((l) => (
                                  <option key={l.id} value={l.id}>
                                    {l.lotCode} (Disp: {l.availableStock})
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span className="text-rose-700 font-medium">
                                Sin lotes disponibles todavía para este producto.
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                      <input
                        type="number"
                        min="0"
                        max={remaining}
                        value={deliverQtys[idx] ?? 0}
                        onChange={(e) => {
                          const copy = [...deliverQtys];
                          copy[idx] = Math.max(0, Math.min(remaining, Number(e.target.value)));
                          setDeliverQtys(copy);
                        }}
                        className="w-24 px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white font-mono text-right"
                      />
                    </div>
                  );
                })}
              </div>

              {deliverTarget.balancePending > 0 && (
                <div className="grid grid-cols-2 gap-3 border-t border-slate-200 pt-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Cobro adicional en entrega ({currency})
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max={deliverTarget.balancePending}
                      value={deliverExtraPay}
                      onChange={(e) => setDeliverExtraPay(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Método de pago
                    </label>
                    <select
                      value={deliverPayMethod}
                      onChange={(e) => setDeliverPayMethod(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                    >
                      {paymentMethods.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDeliverTarget(null)}
                  className="px-4 py-2 text-sm border border-slate-200 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg"
                >
                  {saving ? 'Procesando...' : 'Confirmar Entrega y Descontar Stock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Actualizar Guía de Envío de Reserva */}
      {shippingTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">
              Actualizar Guía de Envío — {shippingTarget.reservationNumber}
            </h3>
            <p className="text-xs text-slate-600">
              Cliente: <strong>{shippingTarget.customerName}</strong>
              {shippingTarget.shippingDepartment && (
                <span className="block">
                  Destino: {shippingTarget.shippingDepartment} / {shippingTarget.shippingProvince || ''}
                </span>
              )}
            </p>
            <form onSubmit={handleUpdateShipping} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Agencia de Transporte / Courier
                </label>
                <input
                  type="text"
                  value={editAgency}
                  onChange={(e) => setEditAgency(e.target.value)}
                  placeholder="Ej: Marvisur, Olva Courier, Shalom"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  N° de Guía / Tracking
                </label>
                <input
                  type="text"
                  value={editTracking}
                  onChange={(e) => setEditTracking(e.target.value)}
                  placeholder="Ej: GUIA-123456"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono bg-white"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShippingTarget(null)}
                  className="px-4 py-2 text-sm border border-slate-200 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg"
                >
                  {saving ? 'Guardando...' : 'Guardar Guía'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Modificar Estado de Reserva (Administrador) */}
      {statusTarget && isAdmin && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                Modificar Estado — {statusTarget.reservationNumber}
              </h3>
              <button
                type="button"
                onClick={() => setStatusTarget(null)}
                className="p-1 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {errorMsg && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {errorMsg}
              </div>
            )}
            <p className="text-xs text-slate-600">
              Cliente: <strong>{statusTarget.customerName}</strong> · Estado actual:{' '}
              <strong>{DELIVERY_LABELS[statusTarget.deliveryStatus]}</strong>
            </p>
            <form onSubmit={handleChangeStatus} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nuevo estado de reserva
                </label>
                <select
                  value={nextStatus}
                  onChange={(e) => setNextStatus(e.target.value as ReservationDeliveryStatus)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  {(Object.keys(DELIVERY_LABELS) as ReservationDeliveryStatus[]).map((st) => (
                    <option key={st} value={st}>
                      {DELIVERY_LABELS[st]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Motivo / Observación (opcional)
                </label>
                <input
                  type="text"
                  value={statusReason}
                  onChange={(e) => setStatusReason(e.target.value)}
                  placeholder="Ej: Ajuste de estado autorizado por administración"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setStatusTarget(null)}
                  className="px-4 py-2 text-sm border border-slate-200 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving || nextStatus === statusTarget.deliveryStatus}
                  className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg disabled:opacity-50"
                >
                  {saving ? 'Guardando...' : 'Actualizar Estado'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title={`Cancelar Reserva ${cancelTarget?.reservationNumber || ''}`}
        message="Al cancelar la reserva se liberará automáticamente todo el stock comprometido para que vuelva a estar disponible para la venta."
        confirmLabel="Confirmar cancelación"
        danger
        requireReason
        loading={saving}
        onConfirm={handleConfirmCancel}
        onCancel={() => setCancelTarget(null)}
      />
    </div>
  );
}
