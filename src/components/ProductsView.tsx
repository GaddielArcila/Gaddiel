import React from 'react';
import { AlertTriangle, History, PackageCheck, Plus, Tag, Trash2, X } from 'lucide-react';
import {
  createProduct,
  createSpecialPrice,
  removeSpecialPrice,
  toggleSpecialPrice,
  updateProduct,
} from '../services/erpService';
import type {
  CurrencyCode,
  Customer,
  ErpRole,
  Lot,
  PriceHistory,
  Product,
  SpecialPrice,
  VolumePriceTier,
} from '../types/erp';
import { formatCurrency, formatDisplayDate } from '../utils/formatters';
import { EmptyState, SearchInput, StatusText } from './ui/DataTableControls';

const BASE_PRODUCT_TYPES = ['Panetón Clásico', 'Panetón de Chocolate'];

const PRODUCT_IMAGE_PRESETS = [
  {
    label: 'Panetón Clásico',
    url: '/src/assets/images/paneton_clasico_1796020276026.jpg',
  },
  {
    label: 'Panetón de Chocolate',
    url: '/src/assets/images/paneton_chocolate_1796020276099.jpg',
  },
];

export function ProductsView({
  ownerId,
  userEmail,
  userRole = 'administrador',
  currency,
  products,
  lots,
  customers,
  specialPrices,
  priceHistory,
}: {
  ownerId: string;
  userEmail: string;
  userRole?: ErpRole;
  currency: CurrencyCode;
  products: Product[];
  lots: Lot[];
  customers: Customer[];
  specialPrices: SpecialPrice[];
  priceHistory: PriceHistory[];
}) {
  const canManageProducts = userRole === 'administrador' || userRole === 'panadero';
  const canManageSpecialPrices = userRole === 'administrador' || userRole === 'caja';
  const [tab, setTab] = React.useState<'catalogo' | 'especiales' | 'historial'>('catalogo');
  const [search, setSearch] = React.useState('');
  const [modalOpen, setModalOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<Product | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  // Form states
  const [name, setName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [type, setType] = React.useState(BASE_PRODUCT_TYPES[0]);
  const [customTypes, setCustomTypes] = React.useState<string[]>([]);
  const [addingType, setAddingType] = React.useState(false);
  const [newTypeInput, setNewTypeInput] = React.useState('');
  const [weightGrams, setWeightGrams] = React.useState(900);
  const [presentation, setPresentation] = React.useState('Caja x 900g');
  const [suggestedPrice, setSuggestedPrice] = React.useState(32);
  const [estimatedCost, setEstimatedCost] = React.useState(16);
  const [minStock, setMinStock] = React.useState(15);
  const [maxStock, setMaxStock] = React.useState(200);
  const [imageUrl, setImageUrl] = React.useState(PRODUCT_IMAGE_PRESETS[0].url);
  const [status, setStatus] = React.useState<'activo' | 'inactivo'>('activo');
  const [volumePricing, setVolumePricing] = React.useState<VolumePriceTier[]>([]);
  const [priceReason, setPriceReason] = React.useState('');

  // Special Price form
  const [spProductId, setSpProductId] = React.useState('');
  const [spCustomerId, setSpCustomerId] = React.useState('');
  const [spPrice, setSpPrice] = React.useState(28);
  const [spNotes, setSpNotes] = React.useState('');

  const availableTypes = React.useMemo(() => {
    const set = new Set<string>(BASE_PRODUCT_TYPES);
    for (const p of products) {
      if (p.type?.trim()) set.add(p.type.trim());
    }
    for (const ct of customTypes) {
      if (ct.trim()) set.add(ct.trim());
    }
    return Array.from(set);
  }, [products, customTypes]);

  const openNew = () => {
    setEditing(null);
    setName('');
    setDescription('');
    setType(BASE_PRODUCT_TYPES[0]);
    setAddingType(false);
    setNewTypeInput('');
    setWeightGrams(900);
    setPresentation('Caja x 900g');
    setSuggestedPrice(32);
    setEstimatedCost(16);
    setMinStock(15);
    setMaxStock(200);
    setImageUrl(PRODUCT_IMAGE_PRESETS[0].url);
    setStatus('activo');
    setVolumePricing([]);
    setPriceReason('');
    setErrorMsg(null);
    setModalOpen(true);
  };

  const openEdit = (p: Product) => {
    setEditing(p);
    setName(p.name);
    setDescription(p.description);
    setType(p.type);
    setAddingType(false);
    setNewTypeInput('');
    setWeightGrams(p.weightGrams);
    setPresentation(p.presentation);
    setSuggestedPrice(p.suggestedPrice);
    setEstimatedCost(p.estimatedCost);
    setMinStock(p.minStock);
    setMaxStock(p.maxStock);
    setImageUrl(p.imageUrl || PRODUCT_IMAGE_PRESETS[0].url);
    setStatus(p.status);
    setVolumePricing(p.volumePricing || []);
    setPriceReason('');
    setErrorMsg(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    try {
      if (editing) {
        await updateProduct(ownerId, userEmail, editing, {
          name,
          description,
          type,
          weightGrams,
          presentation,
          suggestedPrice,
          estimatedCost,
          minStock,
          maxStock,
          imageUrl,
          volumePricing,
          status,
          priceChangeReason: priceReason,
        });
      } else {
        await createProduct(ownerId, userEmail, {
          name,
          description,
          type,
          weightGrams,
          presentation,
          suggestedPrice,
          estimatedCost,
          minStock,
          maxStock,
          imageUrl,
          volumePricing,
        });
      }
      setModalOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al guardar producto.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddSpecialPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    const prod = products.find((p) => p.id === spProductId);
    const cust = customers.find((c) => c.id === spCustomerId);
    if (!prod || !cust) return;
    setSaving(true);
    try {
      await createSpecialPrice(ownerId, userEmail, {
        productId: prod.id,
        productName: prod.name,
        customerId: cust.id,
        customerName: cust.fullName,
        specialPrice: spPrice,
        notes: spNotes,
      });
      setSpNotes('');
    } finally {
      setSaving(false);
    }
  };

  const filteredProducts = products.filter(
    (p) =>
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      p.type.toLowerCase().includes(search.toLowerCase()) ||
      p.presentation.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => setTab('catalogo')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              tab === 'catalogo' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Catálogo ({products.length})
          </button>
          {canManageSpecialPrices && (
            <button
              type="button"
              onClick={() => setTab('especiales')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                tab === 'especiales' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Precios Especiales ({specialPrices.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => setTab('historial')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              tab === 'historial' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Historial de Precios
          </button>
        </div>

        {canManageProducts && (
          <button
            type="button"
            onClick={openNew}
            className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 inline-flex items-center gap-2 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Nuevo Producto
          </button>
        )}
      </div>

      {tab === 'catalogo' && (
        <>
          <div className="flex items-center gap-3">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Buscar por nombre, tipo o presentación..."
            />
          </div>

          {filteredProducts.length === 0 ? (
            <div className="space-y-4">
              <EmptyState
                icon={PackageCheck}
                title="Sin productos registrados"
                description="Maneja inicialmente tus dos tipos base (Panetón Clásico y Panetón de Chocolate) y agrega nuevas variedades o presentaciones cuando lo requieras."
                actionLabel={canManageProducts ? 'Crear primer producto' : undefined}
                onAction={canManageProducts ? openNew : undefined}
              />
              {products.length === 0 && canManageProducts && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={async () => {
                      setSaving(true);
                      try {
                        await createProduct(ownerId, userEmail, {
                          name: 'Panetón Clásico',
                          description: 'Panetón tradicional artesanal con pasas y frutas confitadas.',
                          type: 'Panetón Clásico',
                          weightGrams: 900,
                          presentation: 'Caja x 900g',
                          suggestedPrice: 30,
                          estimatedCost: 15,
                          minStock: 15,
                          maxStock: 200,
                          imageUrl: PRODUCT_IMAGE_PRESETS[0].url,
                          volumePricing: [],
                        });
                        await createProduct(ownerId, userEmail, {
                          name: 'Panetón de Chocolate',
                          description: 'Panetón artesanal relleno con chispas de chocolate.',
                          type: 'Panetón de Chocolate',
                          weightGrams: 900,
                          presentation: 'Caja x 900g',
                          suggestedPrice: 34,
                          estimatedCost: 17,
                          minStock: 15,
                          maxStock: 200,
                          imageUrl: PRODUCT_IMAGE_PRESETS[1].url,
                          volumePricing: [],
                        });
                      } finally {
                        setSaving(false);
                      }
                    }}
                    className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50"
                  >
                    {saving
                      ? 'Creando productos base...'
                      : 'Cargar rápido: Panetón Clásico y Panetón de Chocolate'}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredProducts.map((p) => {
                const pLots = lots.filter((l) => l.productId === p.id && l.status !== 'anulado');
                const avail = pLots.reduce((a, l) => a + l.availableStock, 0);
                const phys = pLots.reduce((a, l) => a + l.physicalStock, 0);
                const negativeMargin = p.estimatedCost > 0 && p.suggestedPrice < p.estimatedCost;
                const marginPct =
                  p.suggestedPrice > 0 && p.estimatedCost > 0
                    ? ((p.suggestedPrice - p.estimatedCost) / p.suggestedPrice) * 100
                    : null;

                return (
                  <div
                    key={p.id}
                    className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
                  >
                    <div className="aspect-[4/3] bg-slate-100 relative overflow-hidden">
                      {p.imageUrl ? (
                        <img
                          src={p.imageUrl}
                          alt={p.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-slate-400">
                          <PackageCheck className="w-10 h-10" />
                        </div>
                      )}
                    </div>

                    <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-base font-semibold text-slate-900">{p.name}</h3>
                          <StatusText
                            tone={p.status === 'activo' ? 'emerald' : 'slate'}
                            label={p.status === 'activo' ? 'Activo' : 'Inactivo'}
                          />
                        </div>
                        <p className="text-xs text-slate-500 mt-1">
                          {p.type} · {p.weightGrams}g · {p.presentation}
                        </p>
                        {p.description && (
                          <p className="text-xs text-slate-600 mt-2 line-clamp-2">{p.description}</p>
                        )}
                      </div>

                      {negativeMargin && (
                        <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                          <span>Precio sugerido menor al costo estimado.</span>
                        </div>
                      )}

                      <div className="border-t border-slate-100 pt-3 grid grid-cols-3 gap-2 text-xs">
                        <div>
                          <span className="text-slate-500 block">Precio venta</span>
                          <span className="font-mono tabular-nums font-semibold text-slate-900">
                            {formatCurrency(p.suggestedPrice, currency)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Costo est.</span>
                          <span className="font-mono tabular-nums text-slate-700">
                            {p.estimatedCost > 0
                              ? formatCurrency(p.estimatedCost, currency)
                              : 'Sin definir'}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Disponible</span>
                          <span
                            className={`font-mono tabular-nums font-semibold ${
                              avail <= p.minStock ? 'text-amber-700' : 'text-emerald-700'
                            }`}
                          >
                            {avail} / {phys} uds
                          </span>
                        </div>
                      </div>

                      {marginPct !== null && (
                        <div className="text-[11px] text-slate-500 flex items-center justify-between">
                          <span>Margen bruto estimado</span>
                          <span className="font-mono tabular-nums font-medium text-slate-700">
                            {marginPct.toFixed(1)}%
                          </span>
                        </div>
                      )}

                      {p.volumePricing && p.volumePricing.length > 0 && (
                        <div className="text-[11px] text-slate-500 border-t border-slate-100 pt-2">
                          Por volumen:{' '}
                          {p.volumePricing
                            .map((v) => `${v.minQty}+ uds → ${formatCurrency(v.unitPrice, currency)}`)
                            .join(' · ')}
                        </div>
                      )}

                      {canManageProducts && (
                        <button
                          type="button"
                          onClick={() => openEdit(p)}
                          className="w-full py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors"
                        >
                          Editar producto y precios
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {tab === 'especiales' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form
            onSubmit={handleAddSpecialPrice}
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 h-fit"
          >
            <div className="flex items-center gap-2">
              <Tag className="w-4 h-4 text-slate-700" />
              <h3 className="text-sm font-semibold text-slate-900">
                Asignar Precio Especial por Cliente
              </h3>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Cliente *</label>
              <select
                required
                value={spCustomerId}
                onChange={(e) => setSpCustomerId(e.target.value)}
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
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Producto *</label>
              <select
                required
                value={spProductId}
                onChange={(e) => setSpProductId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value="">Seleccionar producto...</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} (Sug: {formatCurrency(p.suggestedPrice, currency)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Precio Especial ({currency}) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={spPrice}
                onChange={(e) => setSpPrice(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Notas</label>
              <input
                type="text"
                value={spNotes}
                onChange={(e) => setSpNotes(e.target.value)}
                placeholder="Ej: Convenio distribuidor..."
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <button
              type="submit"
              disabled={saving || customers.length === 0 || products.length === 0}
              className="w-full py-2 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50"
            >
              Guardar tarifa especial
            </button>
          </form>

          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">Tarifas Especiales Activas</h3>
            </div>
            {specialPrices.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No hay precios especiales registrados para clientes aún.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Cliente</th>
                      <th className="px-4 py-2.5 font-medium">Producto</th>
                      <th className="px-4 py-2.5 font-medium text-right">Tarifa</th>
                      <th className="px-4 py-2.5 font-medium">Estado</th>
                      <th className="px-4 py-2.5 font-medium text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {specialPrices.map((sp) => (
                      <tr key={sp.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-medium text-slate-900">{sp.customerName}</td>
                        <td className="px-4 py-2.5 text-slate-600">{sp.productName}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums font-medium">
                          {formatCurrency(sp.specialPrice, currency)}
                        </td>
                        <td className="px-4 py-2.5">
                          <StatusText
                            tone={sp.active ? 'emerald' : 'slate'}
                            label={sp.active ? 'Activa' : 'Inactiva'}
                          />
                        </td>
                        <td className="px-4 py-2.5 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => toggleSpecialPrice(ownerId, userEmail, sp)}
                            className="text-xs text-slate-600 hover:text-slate-900 underline"
                          >
                            {sp.active ? 'Desactivar' : 'Activar'}
                          </button>
                          <button
                            type="button"
                            onClick={() => removeSpecialPrice(ownerId, userEmail, sp)}
                            className="p-1 text-rose-600 hover:text-rose-800 inline-flex align-middle"
                            title="Eliminar"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'historial' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center gap-2">
            <History className="w-4 h-4 text-slate-600" />
            <h3 className="text-sm font-semibold text-slate-900">
              Historial de Evolución de Precios y Costos
            </h3>
          </div>
          {priceHistory.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Aún no se registran cambios históricos de precios.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Producto</th>
                    <th className="px-4 py-2.5 font-medium text-right">Precio Anterior</th>
                    <th className="px-4 py-2.5 font-medium text-right">Precio Nuevo</th>
                    <th className="px-4 py-2.5 font-medium text-right">Costo Anterior</th>
                    <th className="px-4 py-2.5 font-medium text-right">Costo Nuevo</th>
                    <th className="px-4 py-2.5 font-medium">Motivo</th>
                    <th className="px-4 py-2.5 font-medium">Fecha</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {priceHistory.map((h) => {
                    const dt = h.createdAt?.toDate
                      ? h.createdAt.toDate().toISOString().slice(0, 10)
                      : '';
                    return (
                      <tr key={h.id}>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{h.productName}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-500">
                          {formatCurrency(h.previousPrice, currency)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                          {formatCurrency(h.newPrice, currency)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-500">
                          {formatCurrency(h.previousCost, currency)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatCurrency(h.newCost, currency)}
                        </td>
                        <td className="px-4 py-2.5 text-xs text-slate-600">{h.reason}</td>
                        <td className="px-4 py-2.5 text-xs font-mono text-slate-500">
                          {formatDisplayDate(dt)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Modal Crear / Editar Producto */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[90vh] flex flex-col shadow-xl">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {editing ? 'Editar Producto' : 'Nuevo Producto de Panetón'}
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
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Nombre *</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ej: Panetón Clásico Artesanal"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium text-slate-700">
                      Tipo de producto *
                    </label>
                    <button
                      type="button"
                      onClick={() => setAddingType((v) => !v)}
                      className="text-[11px] font-medium text-slate-700 hover:text-slate-900 underline"
                    >
                      {addingType ? 'Usar lista' : '+ Agregar otro tipo'}
                    </button>
                  </div>
                  {addingType ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        maxLength={60}
                        value={newTypeInput}
                        onChange={(e) => setNewTypeInput(e.target.value)}
                        placeholder="Ej: Panetón Integral / Mini"
                        className="flex-1 px-3 py-2 text-sm border border-slate-200 rounded-lg"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const trimmed = newTypeInput.trim();
                          if (!trimmed) return;
                          setCustomTypes((prev) =>
                            prev.includes(trimmed) ? prev : [...prev, trimmed]
                          );
                          setType(trimmed);
                          setNewTypeInput('');
                          setAddingType(false);
                        }}
                        className="px-3 py-2 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 whitespace-nowrap"
                      >
                        Agregar
                      </button>
                    </div>
                  ) : (
                    <select
                      value={type}
                      onChange={(e) => {
                        const val = e.target.value;
                        setType(val);
                        if (!editing) {
                          if (val === 'Panetón Clásico') {
                            setImageUrl(PRODUCT_IMAGE_PRESETS[0].url);
                          } else if (val === 'Panetón de Chocolate') {
                            setImageUrl(PRODUCT_IMAGE_PRESETS[1].url);
                          }
                        }
                      }}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                    >
                      {availableTypes.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Presentación *
                  </label>
                  <input
                    type="text"
                    required
                    value={presentation}
                    onChange={(e) => setPresentation(e.target.value)}
                    placeholder="Caja x 900g / Bolsa"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Peso (gramos) *
                  </label>
                  <input
                    type="number"
                    min="50"
                    required
                    value={weightGrams}
                    onChange={(e) => setWeightGrams(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Precio de venta sugerido ({currency}) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={suggestedPrice}
                    onChange={(e) => setSuggestedPrice(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Costo estimado de producción ({currency})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={estimatedCost}
                    onChange={(e) => setEstimatedCost(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Stock mínimo alerta *
                  </label>
                  <input
                    type="number"
                    min="0"
                    required
                    value={minStock}
                    onChange={(e) => setMinStock(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Stock máximo objetivo
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={maxStock}
                    onChange={(e) => setMaxStock(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
              </div>

              {suggestedPrice < estimatedCost && estimatedCost > 0 && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    Advertencia: El precio de venta sugerido es inferior al costo estimado.
                  </span>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Fotografía del producto
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {PRODUCT_IMAGE_PRESETS.map((preset) => (
                    <button
                      key={preset.url}
                      type="button"
                      onClick={() => setImageUrl(preset.url)}
                      className={`p-2 rounded-lg border text-left transition-colors ${
                        imageUrl === preset.url
                          ? 'border-slate-900 bg-slate-50'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <img
                        src={preset.url}
                        alt={preset.label}
                        referrerPolicy="no-referrer"
                        className="w-full h-16 object-cover rounded mb-1.5"
                      />
                      <span className="text-[11px] font-medium text-slate-700 line-clamp-1">
                        {preset.label}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Descripción</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>

              {/* Precios por volumen */}
              <div className="border-t border-slate-200 pt-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800">
                    Precios por volumen (opcional)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setVolumePricing([
                        ...volumePricing,
                        { minQty: 6, unitPrice: Math.max(0, suggestedPrice - 2) },
                      ])
                    }
                    className="text-xs font-medium text-slate-700 underline"
                  >
                    + Agregar escala
                  </button>
                </div>
                {volumePricing.map((tier, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="number"
                      min="2"
                      value={tier.minQty}
                      onChange={(e) => {
                        const copy = [...volumePricing];
                        copy[idx] = { ...copy[idx], minQty: Number(e.target.value) };
                        setVolumePricing(copy);
                      }}
                      className="w-28 px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                      placeholder="Desde uds"
                    />
                    <span className="text-xs text-slate-500">uds →</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={tier.unitPrice}
                      onChange={(e) => {
                        const copy = [...volumePricing];
                        copy[idx] = { ...copy[idx], unitPrice: Number(e.target.value) };
                        setVolumePricing(copy);
                      }}
                      className="w-32 px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                      placeholder="Precio unit."
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setVolumePricing(volumePricing.filter((_, i) => i !== idx))
                      }
                      className="text-xs text-rose-600 hover:underline"
                    >
                      Quitar
                    </button>
                  </div>
                ))}
              </div>

              {editing && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-slate-200 pt-3">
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
                      Motivo cambio de precio/costo
                    </label>
                    <input
                      type="text"
                      value={priceReason}
                      onChange={(e) => setPriceReason(e.target.value)}
                      placeholder="Ej: Ajuste campaña navideña"
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50"
                >
                  {saving ? 'Guardando...' : editing ? 'Guardar cambios' : 'Crear producto'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
