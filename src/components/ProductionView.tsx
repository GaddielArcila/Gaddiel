import React from 'react';
import { Factory, Plus, RotateCcw, Ticket, X } from 'lucide-react';
import {
  annulProduction,
  BusinessRuleError,
  registerProduction,
  updateProductionDetails,
} from '../services/erpService';
import type { CurrencyCode, NavModule, Product, Production } from '../types/erp';
import {
  formatCurrency,
  formatDisplayDate,
  generateLotCode,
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
import { LotTicketsModal, type LotTicketData } from './LotTicketsModal';

export function ProductionView({
  ownerId,
  userEmail,
  businessName = 'Mi Panadería',
  lotExpirationDays = 20,
  today,
  timezone,
  currency,
  products,
  productions,
  movementCount,
  onNavigate,
}: {
  ownerId: string;
  userEmail: string;
  businessName?: string;
  lotExpirationDays?: number;
  today: string;
  timezone: string;
  currency: CurrencyCode;
  products: Product[];
  productions: Production[];
  movementCount: number;
  onNavigate: (m: NavModule) => void;
}) {
  const [search, setSearch] = React.useState('');
  const [productFilter, setProductFilter] = React.useState('all');
  const [dateFilter, setDateFilter] = React.useState('');
  const [page, setPage] = React.useState(1);

  const [modalOpen, setModalOpen] = React.useState(false);
  const [editingProd, setEditingProd] = React.useState<Production | null>(null);
  const [annulTarget, setAnnulTarget] = React.useState<Production | null>(null);
  const [ticketTarget, setTicketTarget] = React.useState<LotTicketData | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  // Form states
  const [productId, setProductId] = React.useState('');
  const [productionDate, setProductionDate] = React.useState(today);
  const [quantityProduced, setQuantityProduced] = React.useState(50);
  const [weightGrams, setWeightGrams] = React.useState(900);
  const [lotCode, setLotCode] = React.useState('');
  const [location, setLocation] = React.useState('Almacén Principal');
  const [hasCostData, setHasCostData] = React.useState(true);
  const [costMode, setCostMode] = React.useState<'detallado' | 'total'>('detallado');
  const [ingredients, setIngredients] = React.useState(0);
  const [packaging, setPackaging] = React.useState(0);
  const [labor, setLabor] = React.useState(0);
  const [otherCost, setOtherCost] = React.useState(0);
  const [manualTotalCost, setManualTotalCost] = React.useState(0);
  const [responsible, setResponsible] = React.useState('Maestro Panadero');
  const [observations, setObservations] = React.useState('');

  const activeProducts = products.filter((p) => p.status === 'activo');

  const openNewModal = () => {
    const firstProd = activeProducts[0];
    setEditingProd(null);
    setProductId(firstProd?.id || '');
    setProductionDate(today);
    setQuantityProduced(50);
    setWeightGrams(firstProd?.weightGrams || 900);
    setLotCode(generateLotCode(today));
    setLocation('Almacén Principal');
    setHasCostData(true);
    setCostMode('total');
    setIngredients(0);
    setPackaging(0);
    setLabor(0);
    setOtherCost(0);
    setManualTotalCost(firstProd ? Number((firstProd.estimatedCost * 50).toFixed(2)) : 0);
    setResponsible('Maestro Panadero');
    setObservations('');
    setErrorMsg(null);
    setModalOpen(true);
  };

  const openEditModal = (prod: Production) => {
    setEditingProd(prod);
    setProductId(prod.productId);
    setProductionDate(prod.productionDate);
    setQuantityProduced(prod.quantityProduced);
    setWeightGrams(prod.weightGrams);
    setLotCode(prod.lotCode);
    setHasCostData(prod.hasCostData);
    const isDirectTotal =
      prod.costBreakdown.ingredients === 0 &&
      prod.costBreakdown.packaging === 0 &&
      prod.costBreakdown.labor === 0 &&
      prod.totalCost > 0;
    setCostMode(isDirectTotal ? 'total' : 'detallado');
    setIngredients(prod.costBreakdown.ingredients);
    setPackaging(prod.costBreakdown.packaging);
    setLabor(prod.costBreakdown.labor);
    setOtherCost(prod.costBreakdown.other);
    setManualTotalCost(prod.totalCost);
    setResponsible(prod.responsible);
    setObservations(prod.observations);
    setErrorMsg(null);
    setModalOpen(true);
  };

  const computedTotalCost = hasCostData
    ? costMode === 'detallado'
      ? ingredients + packaging + labor + otherCost
      : manualTotalCost
    : 0;
  const computedUnitCost =
    hasCostData && quantityProduced > 0 ? computedTotalCost / quantityProduced : 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    try {
      if (editingProd) {
        await updateProductionDetails(ownerId, userEmail, editingProd, {
          costBreakdown:
            costMode === 'detallado'
              ? { ingredients, packaging, labor, other: otherCost }
              : { ingredients: 0, packaging: 0, labor: 0, other: manualTotalCost },
          totalCostManual: manualTotalCost,
          hasCostData,
          responsible,
          observations,
        });
      } else {
        const selectedProd = products.find((p) => p.id === productId);
        if (!selectedProd) throw new BusinessRuleError('Seleccione un producto válido.');

        const code = generateSequentialCode('PROD', productions.length);
        await registerProduction(ownerId, userEmail, {
          productionCode: code,
          productionDate,
          producedAt: getNowDateTimeInTimezone(timezone),
          product: selectedProd,
          quantityProduced,
          weightGrams,
          lotCode: lotCode.trim(),
          location,
          costBreakdown:
            costMode === 'detallado'
              ? { ingredients, packaging, labor, other: otherCost }
              : { ingredients: 0, packaging: 0, labor: 0, other: 0 },
          totalCostManual: costMode === 'total' ? manualTotalCost : undefined,
          hasCostData,
          responsible,
          observations,
          movementCount,
        });
      }
      setModalOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al procesar producción.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmAnnul = async (reason: string) => {
    if (!annulTarget) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await annulProduction(ownerId, userEmail, annulTarget, reason, timezone, movementCount);
      setAnnulTarget(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo anular la producción.');
      setAnnulTarget(null);
    } finally {
      setSaving(false);
    }
  };

  const filtered = productions.filter((p) => {
    if (productFilter !== 'all' && p.productId !== productFilter) return false;
    if (dateFilter && p.productionDate !== dateFilter) return false;
    if (
      search &&
      !p.productionCode.toLowerCase().includes(search.toLowerCase()) &&
      !p.lotCode.toLowerCase().includes(search.toLowerCase()) &&
      !p.productName.toLowerCase().includes(search.toLowerCase()) &&
      !p.responsible.toLowerCase().includes(search.toLowerCase())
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
        <div className="text-xs text-slate-500">
          Cada producción confirmada crea su lote y genera automáticamente el ingreso en inventario.
        </div>
        <button
          type="button"
          onClick={openNewModal}
          disabled={activeProducts.length === 0}
          className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-2 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          Registrar Producción
        </button>
      </div>

      {errorMsg && !modalOpen && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center justify-between">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="underline">
            Cerrar
          </button>
        </div>
      )}

      {activeProducts.length === 0 ? (
        <EmptyState
          icon={Factory}
          title="Primero crea tus variedades de panetón"
          description="Para registrar producción debes contar con al menos un producto activo en el catálogo."
          actionLabel="Ir a Productos y Precios"
          onAction={() => onNavigate('productos')}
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
              placeholder="Buscar por código, lote, producto o responsable..."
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
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => {
                setDateFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
            />
            {dateFilter && (
              <button
                type="button"
                onClick={() => setDateFilter('')}
                className="text-xs text-slate-600 hover:text-slate-900 underline"
              >
                Limpiar fecha
              </button>
            )}
          </div>

          {filtered.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No existen registros de producción que coincidan con los filtros actuales.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-medium">Código / Lote</th>
                    <th className="px-4 py-3 font-medium">Fecha</th>
                    <th className="px-4 py-3 font-medium">Producto</th>
                    <th className="px-4 py-3 font-medium text-right">Cantidad</th>
                    <th className="px-4 py-3 font-medium text-right">Costo Total</th>
                    <th className="px-4 py-3 font-medium text-right">Costo Unit.</th>
                    <th className="px-4 py-3 font-medium">Responsable</th>
                    <th className="px-4 py-3 font-medium">Estado</th>
                    <th className="px-4 py-3 font-medium text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginated.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <span className="font-mono text-xs font-semibold text-slate-900 block">
                          {p.productionCode}
                        </span>
                        <span className="font-mono text-xs text-slate-500">{p.lotCode}</span>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums text-slate-600">
                        {formatDisplayDate(p.productionDate)}
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-medium text-slate-900 block">{p.productName}</span>
                        <span className="text-xs text-slate-500">
                          {p.variant} · {p.weightGrams}g
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                        {p.quantityProduced}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {p.hasCostData ? formatCurrency(p.totalCost, currency) : 'Sin costo'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">
                        {p.hasCostData ? formatCurrency(p.unitCost, currency) : '—'}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">{p.responsible}</td>
                      <td className="px-4 py-3">
                        <StatusText
                          tone={p.status === 'confirmada' ? 'emerald' : 'rose'}
                          label={p.status === 'confirmada' ? 'Confirmada' : 'Anulada'}
                        />
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {p.status === 'confirmada' && (
                          <div className="inline-flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setTicketTarget({
                                  lotCode: p.lotCode,
                                  productName: p.productName,
                                  variant: p.variant,
                                  weightGrams: p.weightGrams,
                                  productionDate: p.productionDate,
                                  quantityProduced: Math.max(1, p.quantityProduced),
                                  responsible: p.responsible,
                                })
                              }
                              className="p-1 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors inline-flex items-center"
                              title="Generar tickets de lote (3.5 × 2 cm)"
                              aria-label={`Generar tickets para lote ${p.lotCode}`}
                            >
                              <Ticket className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(p)}
                              className="text-xs text-slate-700 hover:text-slate-900 underline"
                            >
                              Editar costos
                            </button>
                            <button
                              type="button"
                              onClick={() => setAnnulTarget(p)}
                              className="inline-flex items-center gap-1 text-xs text-rose-600 hover:text-rose-800"
                              title="Anular mediante reversión"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              Anular
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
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

      {/* Modal Registrar / Editar Producción */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[90vh] flex flex-col shadow-xl">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {editingProd
                  ? `Editar Detalles / Costos — ${editingProd.productionCode}`
                  : 'Registrar Nueva Producción'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-4">
              {errorMsg && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                  {errorMsg}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Producto *</label>
                  <select
                    disabled={Boolean(editingProd)}
                    value={productId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setProductId(id);
                      const found = products.find((x) => x.id === id);
                      if (found) {
                        setWeightGrams(found.weightGrams);
                        if (!editingProd) {
                          setManualTotalCost(Number((found.estimatedCost * quantityProduced).toFixed(2)));
                        }
                      }
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white disabled:bg-slate-50"
                  >
                    {activeProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.presentation})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Fecha de producción *
                  </label>
                  <input
                    type="date"
                    disabled={Boolean(editingProd)}
                    required
                    value={productionDate}
                    onChange={(e) => {
                      setProductionDate(e.target.value);
                      if (!editingProd) {
                        setLotCode(generateLotCode(e.target.value));
                      }
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Cantidad producida (uds) *
                  </label>
                  <input
                    type="number"
                    min="1"
                    disabled={Boolean(editingProd)}
                    required
                    value={quantityProduced}
                    onChange={(e) => setQuantityProduced(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Código de lote (automático / editable) *
                  </label>
                  <input
                    type="text"
                    disabled={Boolean(editingProd)}
                    required
                    value={lotCode}
                    onChange={(e) => setLotCode(e.target.value)}
                    placeholder="Ej: LOT-2026.11.29"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Peso por unidad (g)
                  </label>
                  <input
                    type="number"
                    min="50"
                    disabled={Boolean(editingProd)}
                    value={weightGrams}
                    onChange={(e) => setWeightGrams(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Responsable de producción *
                  </label>
                  <input
                    type="text"
                    required
                    value={responsible}
                    onChange={(e) => setResponsible(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              {!editingProd && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Ubicación en almacén
                  </label>
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              )}

              {/* Costos del lote */}
              <div className="border-t border-slate-200 pt-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800">
                    <input
                      type="checkbox"
                      checked={hasCostData}
                      onChange={(e) => setHasCostData(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    Registrar costo de producción del lote
                  </label>

                  {hasCostData && (
                    <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setCostMode('total')}
                        className={`px-2.5 py-1 text-xs rounded ${
                          costMode === 'total' ? 'bg-white shadow-sm font-medium' : 'text-slate-600'
                        }`}
                      >
                        Costo Total Directo
                      </button>
                      <button
                        type="button"
                        onClick={() => setCostMode('detallado')}
                        className={`px-2.5 py-1 text-xs rounded ${
                          costMode === 'detallado'
                            ? 'bg-white shadow-sm font-medium'
                            : 'text-slate-600'
                        }`}
                      >
                        Desglose por Rubros
                      </button>
                    </div>
                  )}
                </div>

                {hasCostData && costMode === 'total' && (
                  <div className="grid grid-cols-2 gap-4 bg-slate-50 p-3 rounded-lg border border-slate-200">
                    <div>
                      <label className="block text-xs text-slate-600 mb-1">
                        Costo total del lote ({currency})
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={manualTotalCost}
                        onChange={(e) => setManualTotalCost(Number(e.target.value))}
                        className="w-full px-3 py-1.5 text-sm bg-white border border-slate-200 rounded-lg font-mono"
                      />
                    </div>
                    <div className="flex flex-col justify-center">
                      <span className="text-xs text-slate-500">Costo unitario calculado</span>
                      <span className="text-base font-bold font-mono tabular-nums text-slate-900">
                        {formatCurrency(computedUnitCost, currency)}
                      </span>
                    </div>
                  </div>
                )}

                {hasCostData && costMode === 'detallado' && (
                  <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 space-y-3">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Ingredientes</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={ingredients}
                          onChange={(e) => setIngredients(Number(e.target.value))}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Empaques</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={packaging}
                          onChange={(e) => setPackaging(Number(e.target.value))}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Mano de obra</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={labor}
                          onChange={(e) => setLabor(Number(e.target.value))}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Otros gastos</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={otherCost}
                          onChange={(e) => setOtherCost(Number(e.target.value))}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg font-mono"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-200">
                      <span className="text-slate-600">
                        Total lote:{' '}
                        <strong className="font-mono text-slate-900">
                          {formatCurrency(computedTotalCost, currency)}
                        </strong>
                      </span>
                      <span className="text-slate-600">
                        Costo por unidad:{' '}
                        <strong className="font-mono text-slate-900">
                          {formatCurrency(computedUnitCost, currency)}
                        </strong>
                      </span>
                    </div>
                  </div>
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
                  {saving
                    ? 'Procesando...'
                    : editingProd
                    ? 'Guardar cambios'
                    : 'Confirmar Producción e Ingresar Stock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(annulTarget)}
        title={`Anular Producción ${annulTarget?.productionCode || ''}`}
        message={`Se revertirá el ingreso de ${annulTarget?.quantityProduced || 0} unidades en el lote ${annulTarget?.lotCode || ''} y se registrará un movimiento de anulación en el kardex.`}
        confirmLabel="Confirmar anulación"
        danger
        requireReason
        loading={saving}
        onConfirm={handleConfirmAnnul}
        onCancel={() => setAnnulTarget(null)}
      />

      <LotTicketsModal
        data={ticketTarget}
        businessName={businessName}
        lotExpirationDays={lotExpirationDays}
        onClose={() => setTicketTarget(null)}
      />
    </div>
  );
}
