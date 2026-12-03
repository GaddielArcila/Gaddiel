import React from 'react';
import { createPortal } from 'react-dom';
import { Printer, Ticket, X } from 'lucide-react';
import { addDays, formatDisplayDate } from '../utils/formatters';

export interface LotTicketData {
  lotCode: string;
  productName: string;
  variant?: string;
  weightGrams?: number;
  productionDate: string;
  quantityProduced: number;
  location?: string;
  responsible?: string;
}

export function LotTicketsModal({
  data,
  businessName,
  lotExpirationDays = 20,
  onClose,
}: {
  data: LotTicketData | null;
  businessName: string;
  lotExpirationDays?: number;
  onClose: () => void;
}) {
  const [printMode, setPrintMode] = React.useState<'sheet' | 'thermal'>('sheet');
  const [ticketCount, setTicketCount] = React.useState<number>(1);

  React.useEffect(() => {
    if (data) {
      setTicketCount(Math.max(1, Math.round(data.quantityProduced || 1)));
    }
  }, [data]);

  React.useEffect(() => {
    if (!data) return;
    document.body.classList.add('printing-lot-tickets');
    return () => {
      document.body.classList.remove('printing-lot-tickets');
    };
  }, [data]);

  if (!data) return null;

  const safeCount = Math.max(1, Math.min(2000, Math.round(ticketCount || 1)));
  const expirationDays = Math.max(1, Math.round(lotExpirationDays || 20));
  const expirationDateStr = addDays(data.productionDate, expirationDays);
  const formattedExpirationDate = formatDisplayDate(expirationDateStr);
  const weightLabel = data.weightGrams
    ? `${data.weightGrams}g`
    : data.variant?.match(/\d+\s*(g|gr|kg)/i)?.[0]?.replace(/\s+/g, '') || '';
  const tickets = Array.from({ length: safeCount }, (_, idx) => idx + 1);

  return createPortal(
    <div
      id="lot-tickets-portal"
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
    >
      <div className="lot-tickets-dialog bg-white border border-slate-200 rounded-xl max-w-4xl w-full max-h-[90vh] flex flex-col shadow-xl">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-slate-100 text-slate-800">
              <Ticket className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Tickets de Lote — {data.lotCode}
              </h3>
              <p className="text-xs text-slate-500">
                {data.productName} · Formato 3.5 cm × 2 cm · FV: {formattedExpirationDate} ({expirationDays} días)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 text-xs text-slate-600 mr-1">
              <span>Tickets:</span>
              <input
                type="number"
                min={1}
                max={2000}
                value={ticketCount}
                onChange={(e) => setTicketCount(Number(e.target.value))}
                className="w-20 px-2 py-1 text-xs font-mono border border-slate-200 rounded-lg bg-white text-slate-900"
              />
            </div>

            <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setPrintMode('sheet')}
                className={`px-2.5 py-1 text-xs rounded-md transition-colors ${
                  printMode === 'sheet'
                    ? 'bg-white text-slate-900 shadow-sm font-medium'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Hoja (grilla)
              </button>
              <button
                type="button"
                onClick={() => setPrintMode('thermal')}
                className={`px-2.5 py-1 text-xs rounded-md transition-colors ${
                  printMode === 'thermal'
                    ? 'bg-white text-slate-900 shadow-sm font-medium'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Etiquetadora (3.5×2 cm)
              </button>
            </div>

            <button
              type="button"
              onClick={() => window.print()}
              className="px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 inline-flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" />
              Imprimir ({safeCount})
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg border border-slate-200"
              aria-label="Cerrar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="lot-tickets-scroll p-6 overflow-y-auto bg-slate-100/70">
          <div
            className={
              printMode === 'thermal'
                ? 'lot-tickets-thermal flex flex-wrap gap-2 justify-center'
                : 'lot-tickets-sheet flex flex-wrap gap-2 justify-center'
            }
          >
            {tickets.map((num) => (
              <div
                key={num}
                className="lot-ticket-card w-[3.5cm] h-[2cm] bg-white border border-dashed border-slate-400 rounded-[1mm] px-[2mm] py-[1.2mm] box-border overflow-hidden flex flex-col justify-between text-slate-900 shrink-0"
              >
                <div className="text-[5pt] leading-none text-slate-500">
                  <span className="truncate font-semibold uppercase tracking-tight block">
                    {businessName}
                  </span>
                </div>

                <div className="min-w-0">
                  <p className="text-[7pt] font-bold leading-[1.1] text-slate-900 truncate">
                    {data.productName}
                  </p>
                  {weightLabel && (
                    <p className="text-[5.8pt] font-medium leading-[1.1] text-slate-600 truncate">
                      {weightLabel}
                    </p>
                  )}
                </div>

                <div className="space-y-[0.5mm]">
                  <div className="border border-slate-900 rounded-[0.8mm] py-[0.5mm] px-[1mm] text-center bg-slate-50">
                    <span className="font-mono text-[8pt] font-bold leading-none tracking-tight text-slate-900 block truncate">
                      {data.lotCode}
                    </span>
                  </div>
                  <p className="font-mono text-[5.8pt] font-semibold leading-none text-slate-700 text-center tabular-nums">
                    FV: {formattedExpirationDate}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
