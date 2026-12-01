import { Printer, X } from 'lucide-react';
import type { CurrencyCode, PrintableDocumentData } from '../types/erp';
import { formatCurrency } from '../utils/formatters';

export function PrintableSummaryModal({
  data,
  businessName,
  currency,
  onClose,
}: {
  data: PrintableDocumentData | null;
  businessName: string;
  currency: CurrencyCode;
  onClose: () => void;
}) {
  if (!data) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[90vh] flex flex-col shadow-xl">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between no-print">
          <h3 className="text-base font-semibold text-slate-900">
            Resumen Interno — {data.code}
          </h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 inline-flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" />
              Imprimir
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg border border-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div id="printable-summary" className="p-6 overflow-y-auto space-y-5 text-sm text-slate-900">
          <div className="flex items-start justify-between border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-lg font-bold text-slate-900">{businessName}</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {data.kind === 'venta'
                  ? 'Resumen Interno de Venta (Sin validez tributaria)'
                  : 'Resumen Interno de Reserva / Pedido Anticipado'}
              </p>
            </div>
            <div className="text-right font-mono tabular-nums">
              <p className="text-sm font-semibold">{data.code}</p>
              <p className="text-xs text-slate-500">{data.dateStr}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 text-xs">
            <div>
              <p className="text-slate-500">Cliente</p>
              <p className="font-medium text-slate-900 mt-0.5">{data.customerName}</p>
              {data.customerDniCe && (
                <p className="text-slate-600 mt-0.5 font-mono">DNI/CE: {data.customerDniCe}</p>
              )}
              {data.customerPhone && (
                <p className="text-slate-600 mt-0.5 font-mono">Tel/WhatsApp: {data.customerPhone}</p>
              )}
              {data.customerAddress && (
                <p className="text-slate-600 mt-0.5">Dir: {data.customerAddress}</p>
              )}
            </div>
            <div className="text-right">
              <p className="text-slate-500">Pago y Estado</p>
              <p className="font-medium text-slate-900 mt-0.5">
                {data.paymentMethod} · {data.paymentStatus}
              </p>
              {data.deliveryInfo && <p className="text-slate-600 mt-0.5">{data.deliveryInfo}</p>}
            </div>
          </div>

          {data.shippingSummary && (
            <div className="border border-slate-200 bg-slate-50 rounded-lg p-3 text-xs text-slate-700">
              <span className="font-semibold block mb-0.5">Información de Envío Nacional:</span>
              <p className="font-mono">{data.shippingSummary}</p>
            </div>
          )}

          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-y border-slate-200 text-slate-500 text-left">
                <th className="py-2 font-medium">Producto</th>
                <th className="py-2 font-medium">Lote</th>
                <th className="py-2 font-medium text-right">Cant.</th>
                <th className="py-2 font-medium text-right">P. Unit</th>
                <th className="py-2 font-medium text-right">Desc.</th>
                <th className="py-2 font-medium text-right">Subtotal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.items.map((it, idx) => (
                <tr key={idx}>
                  <td className="py-2 font-medium text-slate-900">{it.name}</td>
                  <td className="py-2 font-mono text-slate-600">{it.lotCode}</td>
                  <td className="py-2 text-right font-mono tabular-nums">{it.qty}</td>
                  <td className="py-2 text-right font-mono tabular-nums">
                    {formatCurrency(it.unitPrice, currency)}
                  </td>
                  <td className="py-2 text-right font-mono tabular-nums">
                    {formatCurrency(it.discount, currency)}
                  </td>
                  <td className="py-2 text-right font-mono tabular-nums font-medium">
                    {formatCurrency(it.subtotal, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="border-t border-slate-200 pt-4 flex justify-end">
            <div className="w-64 space-y-1.5 text-xs">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">
                  {formatCurrency(data.subtotal, currency)}
                </span>
              </div>
              {data.discountTotal > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Descuentos</span>
                  <span className="font-mono tabular-nums">
                    -{formatCurrency(data.discountTotal, currency)}
                  </span>
                </div>
              )}
              <div className="flex justify-between text-sm font-bold text-slate-900 border-t border-slate-200 pt-1.5">
                <span>Total</span>
                <span className="font-mono tabular-nums">
                  {formatCurrency(data.total, currency)}
                </span>
              </div>
              <div className="flex justify-between text-emerald-700">
                <span>Pagado / Adelanto</span>
                <span className="font-mono tabular-nums">
                  {formatCurrency(data.paidAmount, currency)}
                </span>
              </div>
              <div className="flex justify-between text-amber-700 font-medium">
                <span>Saldo pendiente</span>
                <span className="font-mono tabular-nums">
                  {formatCurrency(data.pendingBalance, currency)}
                </span>
              </div>
            </div>
          </div>

          {data.observations && (
            <div className="border-t border-slate-200 pt-3 text-xs text-slate-600">
              <span className="font-medium text-slate-800">Observaciones: </span>
              {data.observations}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
