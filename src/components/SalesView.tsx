import React from 'react';
import { Banknote, MessageCircle, Pencil, Plus, Printer, RotateCcw, ShoppingBag, Trash2, Truck, X } from 'lucide-react';
import { annulSale, createSale, registerSalePayment, updateSaleCustomer, updateSaleShipping } from '../services/erpService';
import type {
  BusinessSettings,
  CurrencyCode,
  Customer,
  Lot,
  NavModule,
  PrintableDocumentData,
  Product,
  Sale,
  SaleItem,
  SpecialPrice,
} from '../types/erp';
import {
  formatCurrency,
  formatDisplayDate,
  generateSequentialCode,
  getNowDateTimeInTimezone,
} from '../utils/formatters';
import {
  ConfirmDialog,
  EmptyState,
  Pagination,
  SearchInput,
  StatusText,
} from './ui/DataTableControls';
import { PickupSection } from './ui/PickupSection';

interface DraftSaleLine {
  lotId: string;
  quantity: number;
  unitPrice: number;
  discount: number;
}

export function SalesView({
  ownerId,
  userEmail,
  today,
  timezone,
  currency,
  settings,
  products,
  lots,
  customers,
  specialPrices,
  sales,
  movementCount,
  onPrintSummary,
  onNavigate,
}: {
  ownerId: string;
  userEmail: string;
  today: string;
  timezone: string;
  currency: CurrencyCode;
  settings: BusinessSettings | null;
  products: Product[];
  lots: Lot[];
  customers: Customer[];
  specialPrices: SpecialPrice[];
  sales: Sale[];
  movementCount: number;
  onPrintSummary: (doc: PrintableDocumentData) => void;
  onNavigate: (m: NavModule) => void;
}) {
  const [search, setSearch] = React.useState('');
  const [dateFilter, setDateFilter] = React.useState('');
  const [productFilter, setProductFilter] = React.useState('all');
  const [paymentFilter, setPaymentFilter] = React.useState('all');
  const [page, setPage] = React.useState(1);

  // Nueva venta modal
  const [saleModal, setSaleModal] = React.useState(false);
  const [customerMode, setCustomerMode] = React.useState<'registrado' | 'ocasional' | 'rapida'>(
    'rapida'
  );
  const [customerId, setCustomerId] = React.useState('');
  const [occasionalName, setOccasionalName] = React.useState('');
  const [saleDate, setSaleDate] = React.useState(today);
  const [paymentMethod, setPaymentMethod] = React.useState(
    settings?.paymentMethods[0] || 'Efectivo'
  );
  const [lines, setLines] = React.useState<DraftSaleLine[]>([]);
  const [isFullPayment, setIsFullPayment] = React.useState(true);
  const [paidAmount, setPaidAmount] = React.useState(0);
  const [observations, setObservations] = React.useState('');
  const [pickupOption, setPickupOption] = React.useState('');
  const [pickupNotes, setPickupNotes] = React.useState('');
  const [isNationalShipping, setIsNationalShipping] = React.useState(false);
  const [shippingDepartment, setShippingDepartment] = React.useState('');
  const [shippingProvince, setShippingProvince] = React.useState('');
  const [shippingDistrict, setShippingDistrict] = React.useState('');
  const [shippingAddress, setShippingAddress] = React.useState('');
  const [transportAgency, setTransportAgency] = React.useState('');
  const [shippingTracking, setShippingTracking] = React.useState('');
  const [collectPaymentMethod, setCollectPaymentMethod] = React.useState('Efectivo');

  // Cobro pendiente modal
  const [collectTarget, setCollectTarget] = React.useState<Sale | null>(null);
  const [collectAmount, setCollectAmount] = React.useState(0);
  const [collectNote, setCollectNote] = React.useState('');

  // Anular venta
  const [annulTarget, setAnnulTarget] = React.useState<Sale | null>(null);

  // Actualizar guía / tracking de envío
  const [shippingTarget, setShippingTarget] = React.useState<Sale | null>(null);
  const [editTracking, setEditTracking] = React.useState('');
  const [editAgency, setEditAgency] = React.useState('');

  // Editar cliente en venta rápida / ocasional
  const [editCustomerTarget, setEditCustomerTarget] = React.useState<Sale | null>(null);
  const [editCustomerMode, setEditCustomerMode] = React.useState<'registrado' | 'ocasional'>('ocasional');
  const [editCustomerId, setEditCustomerId] = React.useState('');
  const [editCustomerName, setEditCustomerName] = React.useState('');

  const [saving, setSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const productsById = React.useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const lotsById = React.useMemo(() => new Map(lots.map((l) => [l.id, l])), [lots]);
  const availableLots = React.useMemo(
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

  const resolveDefaultUnitPrice = React.useCallback(
    (productId: string, qty: number, custId: string): number => {
      const prod = productsById.get(productId);
      if (!prod) return 0;

      if (custId) {
        const sp = specialPrices.find(
          (s) => s.active && s.customerId === custId && s.productId === productId
        );
        if (sp) return sp.specialPrice;
      }

      if (prod.volumePricing && prod.volumePricing.length > 0) {
        const matching = [...prod.volumePricing]
          .filter((v) => qty >= v.minQty)
          .sort((a, b) => b.minQty - a.minQty)[0];
        if (matching) return matching.unitPrice;
      }

      return prod.suggestedPrice;
    },
    [productsById, specialPrices]
  );

  const openNewSale = () => {
    const firstLot = availableLots[0];
    setCustomerMode('rapida');
    setCustomerId('');
    setOccasionalName('');
    setSaleDate(today);
    setPaymentMethod(paymentMethods[0] || 'Efectivo');
    setIsFullPayment(true);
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
    if (firstLot) {
      const unitPrice = resolveDefaultUnitPrice(firstLot.productId, 1, '');
      setLines([{ lotId: firstLot.id, quantity: 1, unitPrice, discount: 0 }]);
      setPaidAmount(unitPrice);
    } else {
      setLines([]);
      setPaidAmount(0);
    }
    setSaleModal(true);
  };

  const draftSubtotal = lines.reduce((acc, l) => acc + l.quantity * l.unitPrice, 0);
  const draftDiscount = lines.reduce((acc, l) => acc + l.discount, 0);
  const draftTotal = Math.max(0, draftSubtotal - draftDiscount);

  React.useEffect(() => {
    if (isFullPayment) {
      setPaidAmount(Number(draftTotal.toFixed(2)));
    }
  }, [draftTotal, isFullPayment]);

  const handleCustomerChange = (newMode: 'registrado' | 'ocasional' | 'rapida', newCustId: string) => {
    setCustomerMode(newMode);
    setCustomerId(newCustId);
    const activeCust = newMode === 'registrado' ? newCustId : '';
    setLines((prev) =>
      prev.map((line) => {
        const lot = lotsById.get(line.lotId);
        if (!lot) return line;
        return {
          ...line,
          unitPrice: resolveDefaultUnitPrice(lot.productId, line.quantity, activeCust),
        };
      })
    );
  };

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

  const handleSubmitSale = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    try {
      const saleItems: SaleItem[] = lines.map((line) => {
        const lot = lotsById.get(line.lotId);
        if (!lot) throw new Error('Seleccione un lote válido.');
        const prod = productsById.get(lot.productId);
        const unitCost = lot.unitCost > 0 ? lot.unitCost : prod?.estimatedCost ?? 0;
        const subtotal = Math.max(0, line.quantity * line.unitPrice - line.discount);
        return {
          productId: lot.productId,
          productName: lot.productName,
          variant: lot.variant,
          lotId: lot.id,
          lotCode: lot.lotCode,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          unitCost,
          discount: line.discount,
          subtotal,
        };
      });

      const selectedCustomer = customers.find((c) => c.id === customerId);
      const finalCustId = customerMode === 'registrado' && selectedCustomer ? selectedCustomer.id : '';
      const finalCustName =
        customerMode === 'registrado' && selectedCustomer
          ? selectedCustomer.fullName
          : customerMode === 'ocasional' && occasionalName.trim()
          ? occasionalName.trim()
          : 'Venta Rápida';

      const saleNumber = generateSequentialCode('VTA', sales.length);
      await createSale(ownerId, userEmail, {
        saleNumber,
        saleDate,
        saleDateTime: getNowDateTimeInTimezone(timezone),
        customerId: finalCustId,
        customerName: finalCustName,
        isOccasional: customerMode !== 'registrado',
        pickupOption,
        pickupNotes,
        isNationalShipping,
        shippingDepartment,
        shippingProvince,
        shippingDistrict,
        shippingAddress,
        transportAgency,
        shippingTracking,
        items: saleItems,
        paidAmount: isFullPayment ? draftTotal : paidAmount,
        paymentMethod,
        observations,
        productsById,
        movementCount,
      });
      setSaleModal(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo registrar la venta.');
    } finally {
      setSaving(false);
    }
  };

  const handleCollectPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!collectTarget) return;
    setSaving(true);
    try {
      await registerSalePayment(
        ownerId,
        userEmail,
        collectTarget,
        collectAmount,
        collectPaymentMethod,
        collectNote
      );
      setCollectTarget(null);
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateShipping = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shippingTarget) return;
    setSaving(true);
    try {
      await updateSaleShipping(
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

  const handleUpdateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editCustomerTarget) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      if (editCustomerMode === 'registrado') {
        const selectedCust = customers.find((c) => c.id === editCustomerId);
        if (!selectedCust) {
          throw new Error('Selecciona un cliente registrado válido.');
        }
        await updateSaleCustomer(ownerId, userEmail, editCustomerTarget, {
          customerId: selectedCust.id,
          customerName: selectedCust.fullName,
          isOccasional: false,
        });
      } else {
        const trimmedName = editCustomerName.trim();
        await updateSaleCustomer(ownerId, userEmail, editCustomerTarget, {
          customerId: '',
          customerName: trimmedName || 'Venta Rápida',
          isOccasional: true,
        });
      }
      setEditCustomerTarget(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al actualizar cliente.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmAnnul = async (reason: string) => {
    if (!annulTarget) return;
    setSaving(true);
    try {
      await annulSale(
        ownerId,
        userEmail,
        annulTarget,
        reason,
        timezone,
        productsById,
        movementCount
      );
      setAnnulTarget(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo anular la venta.');
      setAnnulTarget(null);
    } finally {
      setSaving(false);
    }
  };

  const filtered = sales.filter((s) => {
    if (dateFilter && s.saleDate !== dateFilter) return false;
    if (paymentFilter !== 'all' && s.paymentMethod !== paymentFilter) return false;
    if (
      productFilter !== 'all' &&
      !s.items.some((it) => it.productId === productFilter)
    ) {
      return false;
    }
    if (
      search &&
      !s.saleNumber.toLowerCase().includes(search.toLowerCase()) &&
      !s.customerName.toLowerCase().includes(search.toLowerCase()) &&
      !s.items.some((it) => it.productName.toLowerCase().includes(search.toLowerCase()))
    ) {
      return false;
    }
    return true;
  });

  const confirmedFiltered = filtered.filter((s) => s.status === 'confirmada');
  const totalIngresos = confirmedFiltered.reduce((a, s) => a + s.total, 0);
  const totalCobrado = confirmedFiltered.reduce((a, s) => a + s.paidAmount, 0);
  const totalDeuda = confirmedFiltered.reduce((a, s) => a + s.pendingDebt, 0);

  const pageSize = 10;
  const paginated = filtered.slice((page - 1) * pageSize, page * pageSize);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid grid-cols-3 gap-3 text-xs">
          <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2">
            <span className="text-slate-500 block">Ventas confirmadas</span>
            <span className="font-mono tabular-nums font-bold text-slate-900">
              {formatCurrency(totalIngresos, currency)}
            </span>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2">
            <span className="text-slate-500 block">Cobrado</span>
            <span className="font-mono tabular-nums font-bold text-emerald-700">
              {formatCurrency(totalCobrado, currency)}
            </span>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2">
            <span className="text-slate-500 block">Deuda pendiente</span>
            <span className="font-mono tabular-nums font-bold text-amber-700">
              {formatCurrency(totalDeuda, currency)}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={openNewSale}
          disabled={availableLots.length === 0}
          className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-2 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          Registrar Venta
        </button>
      </div>

      {availableLots.length === 0 && sales.length === 0 ? (
        <EmptyState
          icon={ShoppingBag}
          title="Sin stock disponible para ventas directas"
          description="Para registrar ventas primero debes tener lotes de panetones con stock disponible en inventario."
          actionLabel="Ir a Producción"
          onAction={() => onNavigate('produccion')}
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
              placeholder="Buscar por N° venta, cliente o producto..."
            />
            <select
              value={productFilter}
              onChange={(e) => {
                setProductFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
            >
              <option value="all">Todos los productos</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              value={paymentFilter}
              onChange={(e) => {
                setPaymentFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
            >
              <option value="all">Todos los métodos</option>
              {paymentMethods.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => {
                setDateFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
            />
          </div>

          {filtered.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No hay ventas registradas para los filtros seleccionados.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-medium">N° Venta / Fecha</th>
                    <th className="px-4 py-3 font-medium">Cliente</th>
                    <th className="px-4 py-3 font-medium">Detalle</th>
                    <th className="px-4 py-3 font-medium text-right">Total</th>
                    <th className="px-4 py-3 font-medium text-right">Pagado / Deuda</th>
                    <th className="px-4 py-3 font-medium">Pago</th>
                    <th className="px-4 py-3 font-medium">Estado</th>
                    <th className="px-4 py-3 font-medium text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginated.map((s) => {
                    const totalQty = s.items.reduce((a, it) => a + it.quantity, 0);
                    return (
                      <tr key={s.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <span className="font-mono text-xs font-semibold text-slate-900 block">
                            {s.saleNumber}
                          </span>
                          <span className="font-mono text-xs text-slate-500">
                            {formatDisplayDate(s.saleDate)}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-slate-900">
                              {s.customerName}
                            </span>
                            {s.isOccasional && s.status === 'confirmada' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditCustomerTarget(s);
                                  setEditCustomerMode('ocasional');
                                  setEditCustomerId('');
                                  setEditCustomerName(
                                    s.customerName === 'Venta Rápida' ? '' : s.customerName
                                  );
                                  setErrorMsg(null);
                                }}
                                className="p-1 text-slate-400 hover:text-slate-900 rounded"
                                title="Editar cliente de venta rápida"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                          <span className="text-xs text-slate-500">
                            {s.isOccasional ? 'Ocasional / Rápida' : 'Registrado'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          <span className="font-mono font-medium text-slate-800">
                            {totalQty} ud(s)
                          </span>
                          <span className="block truncate max-w-[200px]">
                            {s.items.map((it) => `${it.productName} (${it.quantity})`).join(', ')}
                          </span>
                          {s.pickupOption && (
                            <span className="block text-[11px] text-slate-500 mt-0.5 truncate max-w-[200px]">
                              Recojo: {s.pickupOption}
                              {s.pickupNotes ? ` (${s.pickupNotes})` : ''}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                          {formatCurrency(s.total, currency)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-xs">
                          <span className="block text-emerald-700">
                            {formatCurrency(s.paidAmount, currency)}
                          </span>
                          {s.pendingDebt > 0 && (
                            <span className="block text-amber-700 font-semibold">
                              Debe: {formatCurrency(s.pendingDebt, currency)}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <span className="block text-slate-700">{s.paymentMethod}</span>
                          <StatusText
                            tone={
                              s.paymentStatus === 'pagado'
                                ? 'emerald'
                                : s.paymentStatus === 'parcial'
                                ? 'amber'
                                : 'rose'
                            }
                            label={
                              s.paymentStatus === 'pagado'
                                ? 'Pagado'
                                : s.paymentStatus === 'parcial'
                                ? 'Parcial'
                                : 'Pendiente'
                            }
                          />
                        </td>
                        <td className="px-4 py-3">
                          <StatusText
                            tone={s.status === 'confirmada' ? 'emerald' : 'rose'}
                            label={s.status === 'confirmada' ? 'Confirmada' : 'Anulada'}
                          />
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                          <button
                            type="button"
                            onClick={() => {
                              const cust = customers.find((c) => c.id === s.customerId);
                              onPrintSummary({
                                kind: 'venta',
                                code: s.saleNumber,
                                dateStr: formatDisplayDate(s.saleDate),
                                customerName: s.customerName,
                                customerPhone: cust?.whatsapp || cust?.phone || '',
                                customerAddress: cust?.address || s.shippingAddress || '',
                                customerDniCe: cust?.dniCe || '',
                                shippingSummary: s.isNationalShipping
                                  ? `Envío Nacional — Dpto: ${s.shippingDepartment || '—'}, Prov: ${s.shippingProvince || '—'}, Dist: ${s.shippingDistrict || '—'}, Dir: ${s.shippingAddress || '—'}, Agencia: ${s.transportAgency || '—'}, Guía: ${s.shippingTracking || '—'}`
                                  : undefined,
                                paymentMethod: s.paymentMethod,
                                paymentStatus: s.paymentStatus,
                                deliveryInfo: s.pickupOption
                                  ? `Recojo: ${s.pickupOption}${s.pickupNotes ? ` (${s.pickupNotes})` : ''}`
                                  : undefined,
                                items: s.items.map((it) => ({
                                  name: it.productName,
                                  lotCode: it.lotCode,
                                  qty: it.quantity,
                                  unitPrice: it.unitPrice,
                                  discount: it.discount,
                                  subtotal: it.subtotal,
                                })),
                                subtotal: s.subtotal,
                                discountTotal: s.discountTotal,
                                total: s.total,
                                paidAmount: s.paidAmount,
                                pendingBalance: s.pendingDebt,
                                observations: s.observations,
                              });
                            }}
                            className="p-1 text-slate-600 hover:text-slate-900 inline-flex align-middle"
                            title="Imprimir resumen interno"
                          >
                            <Printer className="w-4 h-4" />
                          </button>

                          {s.isNationalShipping && (() => {
                            const cust = customers.find((c) => c.id === s.customerId);
                            const phoneClean = (cust?.whatsapp || cust?.phone || '').replace(/[^0-9]/g, '');
                            const rawName = (cust?.fullName || s.customerName || '').trim();
                            const isQuickSale =
                              !rawName ||
                              rawName.toLowerCase() === 'venta rápida' ||
                              rawName.toLowerCase() === 'venta rapida';
                            const customerDisplay = isQuickSale ? 'cliente' : rawName;
                            const msg = encodeURIComponent(
                              `Hola ${customerDisplay}! Te escribimos de BORGOROSSO para informarte sobre el envío nacional de tu pedido #${s.saleNumber}.\n\n📦 *Datos de Despacho:*\n• Agencia / Courier: ${s.transportAgency || 'Pendiente'}\n• N° de Guía / Tracking: ${s.shippingTracking || 'Pendiente'}\n• Destino: ${s.shippingDepartment || ''} - ${s.shippingProvince || ''} (${s.shippingAddress || ''})\n\n¡Gracias por tu compra!`
                            );
                            const waUrl = phoneClean ? `https://wa.me/${phoneClean}?text=${msg}` : `https://wa.me/?text=${msg}`;
                            return (
                              <>
                                {!(s.shippingTracking || '').trim() && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setShippingTarget(s);
                                      setEditTracking(s.shippingTracking || '');
                                      setEditAgency(s.transportAgency || '');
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

                          {s.status === 'confirmada' && s.pendingDebt > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setCollectTarget(s);
                                setCollectAmount(s.pendingDebt);
                                setCollectPaymentMethod(paymentMethods[0] || 'Efectivo');
                                setCollectNote('');
                              }}
                              className="p-1 text-emerald-700 hover:text-emerald-900 inline-flex align-middle"
                              title="Registrar cobro"
                            >
                              <Banknote className="w-4 h-4" />
                            </button>
                          )}

                          {s.status === 'confirmada' && (
                            <button
                              type="button"
                              onClick={() => setAnnulTarget(s)}
                              className="p-1 text-rose-600 hover:text-rose-800 inline-flex align-middle"
                              title="Anular venta"
                            >
                              <RotateCcw className="w-4 h-4" />
                            </button>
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

      {/* Modal Nueva Venta */}
      {saleModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[92vh] flex flex-col shadow-xl">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Registrar Nueva Venta</h3>
              <button
                type="button"
                onClick={() => setSaleModal(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitSale} className="p-6 overflow-y-auto space-y-5">
              {errorMsg && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                  {errorMsg}
                </div>
              )}

              {/* Tipo de cliente */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Tipo de cliente
                  </label>
                  <select
                    value={customerMode}
                    onChange={(e) =>
                      handleCustomerChange(
                        e.target.value as 'registrado' | 'ocasional' | 'rapida',
                        customerId
                      )
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="rapida">Venta rápida (sin cliente)</option>
                    <option value="registrado">Cliente registrado</option>
                    <option value="ocasional">Cliente ocasional (nombre)</option>
                  </select>
                </div>

                {customerMode === 'registrado' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Cliente *
                    </label>
                    <select
                      required
                      value={customerId}
                      onChange={(e) => handleCustomerChange('registrado', e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="">Seleccionar cliente...</option>
                      {customers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.fullName}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {customerMode === 'ocasional' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Nombre ocasional
                    </label>
                    <input
                      type="text"
                      value={occasionalName}
                      onChange={(e) => setOccasionalName(e.target.value)}
                      placeholder="Ej: Sr. Pérez"
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Fecha *</label>
                  <input
                    type="date"
                    required
                    value={saleDate}
                    onChange={(e) => setSaleDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
              </div>

              {/* Líneas de productos */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800">
                    Productos y Lotes ({lines.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const lot = availableLots[0];
                      if (!lot) return;
                      const activeCust = customerMode === 'registrado' ? customerId : '';
                      setLines([
                        ...lines,
                        {
                          lotId: lot.id,
                          quantity: 1,
                          unitPrice: resolveDefaultUnitPrice(lot.productId, 1, activeCust),
                          discount: 0,
                        },
                      ]);
                    }}
                    className="text-xs font-medium text-slate-900 underline"
                  >
                    + Agregar línea
                  </button>
                </div>

                <div className="space-y-2">
                  {lines.map((line, idx) => {
                    const lot = lotsById.get(line.lotId);
                    const lineSub = Math.max(0, line.quantity * line.unitPrice - line.discount);
                    return (
                      <div
                        key={idx}
                        className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end bg-slate-50 p-3 rounded-lg border border-slate-200"
                      >
                        <div className="sm:col-span-5">
                          <label className="block text-[11px] text-slate-600 mb-1">
                            Producto y Lote
                          </label>
                          <select
                            value={line.lotId}
                            onChange={(e) => {
                              const newLotId = e.target.value;
                              const newLot = lotsById.get(newLotId);
                              const activeCust = customerMode === 'registrado' ? customerId : '';
                              const copy = [...lines];
                              copy[idx] = {
                                ...copy[idx],
                                lotId: newLotId,
                                unitPrice: newLot
                                  ? resolveDefaultUnitPrice(
                                      newLot.productId,
                                      copy[idx].quantity,
                                      activeCust
                                    )
                                  : copy[idx].unitPrice,
                              };
                              setLines(copy);
                            }}
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                          >
                            {availableLots.map((l) => (
                              <option key={l.id} value={l.id}>
                                {l.productName} · {l.lotCode} (Disp: {l.availableStock})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-[11px] text-slate-600 mb-1">
                            Cant. (máx {lot?.availableStock ?? 0})
                          </label>
                          <input
                            type="number"
                            min="1"
                            max={lot?.availableStock ?? 9999}
                            required
                            value={line.quantity}
                            onChange={(e) => {
                              const qty = Math.max(1, Number(e.target.value));
                              const activeCust = customerMode === 'registrado' ? customerId : '';
                              const copy = [...lines];
                              copy[idx] = {
                                ...copy[idx],
                                quantity: qty,
                                unitPrice: lot
                                  ? resolveDefaultUnitPrice(lot.productId, qty, activeCust)
                                  : copy[idx].unitPrice,
                              };
                              setLines(copy);
                            }}
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white font-mono"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-[11px] text-slate-600 mb-1">
                            P. Unit ({currency})
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            required
                            value={line.unitPrice}
                            onChange={(e) => {
                              const copy = [...lines];
                              copy[idx] = { ...copy[idx], unitPrice: Number(e.target.value) };
                              setLines(copy);
                            }}
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white font-mono"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-[11px] text-slate-600 mb-1">
                            Desc. ({currency})
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={line.discount}
                            onChange={(e) => {
                              const copy = [...lines];
                              copy[idx] = { ...copy[idx], discount: Number(e.target.value) };
                              setLines(copy);
                            }}
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white font-mono"
                          />
                        </div>

                        <div className="sm:col-span-1 flex items-center justify-between sm:justify-end gap-2">
                          <span className="text-xs font-mono font-semibold text-slate-800 sm:hidden">
                            {formatCurrency(lineSub, currency)}
                          </span>
                          {lines.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                              className="p-1.5 text-rose-600 hover:text-rose-800"
                              title="Quitar"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Pago y Totales */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-slate-200 pt-4">
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Método de pago *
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

                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={isFullPayment}
                      onChange={(e) => setIsFullPayment(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    Pago completo inmediato
                  </label>

                  {!isFullPayment && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Monto pagado ahora ({currency})
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max={draftTotal}
                        value={paidAmount}
                        onChange={(e) => setPaidAmount(Number(e.target.value))}
                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                      />
                    </div>
                  )}
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-1.5 text-xs">
                  <div className="flex justify-between text-slate-600">
                    <span>Subtotal</span>
                    <span className="font-mono tabular-nums">
                      {formatCurrency(draftSubtotal, currency)}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Descuentos</span>
                    <span className="font-mono tabular-nums">
                      -{formatCurrency(draftDiscount, currency)}
                    </span>
                  </div>
                  <div className="flex justify-between text-base font-bold text-slate-900 border-t border-slate-200 pt-2">
                    <span>Total Venta</span>
                    <span className="font-mono tabular-nums">
                      {formatCurrency(draftTotal, currency)}
                    </span>
                  </div>
                  <div className="flex justify-between text-amber-700 font-medium pt-1">
                    <span>Deuda pendiente</span>
                    <span className="font-mono tabular-nums">
                      {formatCurrency(
                        Math.max(0, draftTotal - (isFullPayment ? draftTotal : paidAmount)),
                        currency
                      )}
                    </span>
                  </div>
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

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Observaciones</label>
                <input
                  type="text"
                  value={observations}
                  onChange={(e) => setObservations(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setSaleModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving || lines.length === 0}
                  className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50"
                >
                  {saving ? 'Procesando...' : 'Confirmar Venta y Descontar Stock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Actualizar Guía de Envío */}
      {shippingTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">
              Actualizar Guía de Envío — {shippingTarget.saleNumber}
            </h3>
            <p className="text-xs text-slate-600">
              Cliente: <strong>{shippingTarget.customerName}</strong>
              {shippingTarget.shippingDepartment && (
                <span className="block">Destino: {shippingTarget.shippingDepartment} / {shippingTarget.shippingProvince || ''}</span>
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

      {/* Modal Editar Cliente (Venta Rápida / Ocasional) */}
      {editCustomerTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">
              Editar Cliente — {editCustomerTarget.saleNumber}
            </h3>
            {errorMsg && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {errorMsg}
              </div>
            )}
            <form onSubmit={handleUpdateCustomer} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Asignar cliente como
                </label>
                <select
                  value={editCustomerMode}
                  onChange={(e) =>
                    setEditCustomerMode(e.target.value as 'registrado' | 'ocasional')
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  <option value="ocasional">Escribir nombre del cliente</option>
                  <option value="registrado">Seleccionar cliente registrado</option>
                </select>
              </div>

              {editCustomerMode === 'ocasional' ? (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Nombre del cliente *
                  </label>
                  <input
                    type="text"
                    required
                    value={editCustomerName}
                    onChange={(e) => setEditCustomerName(e.target.value)}
                    placeholder="Ej: María López"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Cliente registrado *
                  </label>
                  <select
                    required
                    value={editCustomerId}
                    onChange={(e) => setEditCustomerId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="">Seleccionar cliente...</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.fullName}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditCustomerTarget(null)}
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

      {/* Modal Cobro Deuda */}
      {collectTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">
              Registrar Cobro — {collectTarget.saleNumber}
            </h3>
            <p className="text-xs text-slate-600">
              Saldo pendiente actual:{' '}
              <strong className="font-mono">
                {formatCurrency(collectTarget.pendingDebt, currency)}
              </strong>
            </p>
            <form onSubmit={handleCollectPayment} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Monto cobrado ({currency}) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={collectTarget.pendingDebt}
                  required
                  value={collectAmount}
                  onChange={(e) => setCollectAmount(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Método de cobro *
                </label>
                <select
                  value={collectPaymentMethod}
                  onChange={(e) => setCollectPaymentMethod(e.target.value)}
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
                <label className="block text-xs font-medium text-slate-700 mb-1">Nota / Observación</label>
                <input
                  type="text"
                  value={collectNote}
                  onChange={(e) => setCollectNote(e.target.value)}
                  placeholder="Ej: Transferencia BCP confirmada"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCollectTarget(null)}
                  className="px-4 py-2 text-sm border border-slate-200 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg"
                >
                  {saving ? 'Guardando...' : 'Registrar cobro'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(annulTarget)}
        title={`Anular Venta ${annulTarget?.saleNumber || ''}`}
        message="Al anular esta venta, las unidades vendidas se reingresarán automáticamente a sus lotes originales mediante un movimiento de reversión."
        confirmLabel="Confirmar anulación"
        danger
        requireReason
        loading={saving}
        onConfirm={handleConfirmAnnul}
        onCancel={() => setAnnulTarget(null)}
      />
    </div>
  );
}
