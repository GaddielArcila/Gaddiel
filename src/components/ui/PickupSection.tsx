import React from 'react';
import { Check, MapPin, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { updatePickupOptions } from '../../services/erpService';
import { DEFAULT_PICKUP_OPTIONS, type BusinessSettings } from '../../types/erp';

export function PickupSection({
  settings,
  pickupOption,
  onChangePickupOption,
  pickupNotes,
  onChangePickupNotes,
  onError,
}: {
  settings: BusinessSettings | null;
  pickupOption: string;
  onChangePickupOption: (value: string) => void;
  pickupNotes: string;
  onChangePickupNotes: (value: string) => void;
  onError?: (msg: string | null) => void;
}) {
  const [editingOptions, setEditingOptions] = React.useState(false);
  const [draftOptions, setDraftOptions] = React.useState<string[]>([]);
  const [savingOptions, setSavingOptions] = React.useState(false);

  const pickupOptions = React.useMemo(() => {
    const saved = settings?.pickupOptions;
    if (Array.isArray(saved) && saved.length > 0) return saved;
    return [...DEFAULT_PICKUP_OPTIONS];
  }, [settings?.pickupOptions]);

  const handleStartEdit = () => {
    setDraftOptions([...pickupOptions]);
    setEditingOptions(true);
    onError?.(null);
  };

  const handleSaveOptions = async () => {
    const cleaned = draftOptions.map((opt) => opt.trim()).filter(Boolean);
    if (cleaned.length === 0) {
      onError?.('Debe haber al menos una opción de recojo.');
      return;
    }
    setSavingOptions(true);
    onError?.(null);
    try {
      const prevIdx = pickupOptions.findIndex((o) => o === pickupOption);
      const savedList = await updatePickupOptions(cleaned);
      if (prevIdx >= 0 && draftOptions[prevIdx]?.trim()) {
        onChangePickupOption(draftOptions[prevIdx].trim());
      }
      setDraftOptions(savedList);
      setEditingOptions(false);
    } catch (err) {
      onError?.(
        err instanceof Error ? err.message : 'No se pudieron actualizar las opciones de recojo.'
      );
    } finally {
      setSavingOptions(false);
    }
  };

  return (
    <div className="border border-slate-200 rounded-lg p-4 bg-slate-50 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <MapPin className="w-4 h-4 text-slate-700" />
          <span className="text-xs font-semibold text-slate-800">Sección de Recojo</span>
        </div>
        {!editingOptions ? (
          <button
            type="button"
            onClick={handleStartEdit}
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
          >
            <Pencil className="w-3.5 h-3.5" />
            Editar opciones
          </button>
        ) : (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setDraftOptions([...DEFAULT_PICKUP_OPTIONS])}
              className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800"
              title="Restaurar opciones iniciales"
            >
              <RotateCcw className="w-3 h-3" />
              Restaurar
            </button>
            <button
              type="button"
              onClick={() => setEditingOptions(false)}
              className="text-xs text-slate-500 hover:text-slate-800"
            >
              Cancelar
            </button>
          </div>
        )}
      </div>

      {!editingOptions ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {pickupOptions.map((option) => {
              const selected = pickupOption === option;
              return (
                <button
                  key={option}
                  type="button"
                  onClick={() => onChangePickupOption(selected ? '' : option)}
                  className={`px-3 py-2 text-xs font-medium rounded-lg border text-left flex items-center justify-between gap-2 transition-colors ${
                    selected
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                  }`}
                >
                  <span className="truncate">{option}</span>
                  {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
              );
            })}
            {pickupOption && !pickupOptions.includes(pickupOption) && (
              <button
                type="button"
                onClick={() => onChangePickupOption('')}
                className="px-3 py-2 text-xs font-medium rounded-lg border bg-slate-900 text-white border-slate-900 text-left flex items-center justify-between gap-2"
              >
                <span className="truncate">{pickupOption}</span>
                <Check className="w-3.5 h-3.5 shrink-0" />
              </button>
            )}
          </div>
          <div>
            <input
              type="text"
              value={pickupNotes}
              onChange={(e) => onChangePickupNotes(e.target.value)}
              placeholder="Detalle o referencia de recojo / agencia (opcional)"
              className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            />
          </div>
        </>
      ) : (
        <div className="space-y-2">
          {draftOptions.map((opt, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <input
                type="text"
                value={opt}
                onChange={(e) => {
                  const next = [...draftOptions];
                  next[idx] = e.target.value;
                  setDraftOptions(next);
                }}
                placeholder={`Opción ${idx + 1}`}
                className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
              />
              {draftOptions.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setDraftOptions((prev) => prev.filter((_, i) => i !== idx))
                  }
                  className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg"
                  title="Quitar opción"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {draftOptions.length < 10 ? (
              <button
                type="button"
                onClick={() => setDraftOptions((prev) => [...prev, ''])}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900"
              >
                <Plus className="w-3.5 h-3.5" />
                Agregar opción
              </button>
            ) : (
              <span className="text-[11px] text-slate-500">Máximo 10 opciones</span>
            )}
            <button
              type="button"
              onClick={handleSaveOptions}
              disabled={savingOptions}
              className="px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-60"
            >
              {savingOptions ? 'Guardando...' : 'Guardar opciones'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
