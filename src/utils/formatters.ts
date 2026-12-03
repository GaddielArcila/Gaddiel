import type { CurrencyCode } from '../types/erp';

/**
 * Límites de longitud sincronizados con firebase-blueprint.json y firestore.rules
 */
export const VALIDATION_LIMITS = {
  businessName: 120,
  productName: 120,
  productDescription: 500,
  productType: 60,
  presentation: 80,
  imageUrl: 300,
  lotCode: 64,
  location: 100,
  responsible: 100,
  observations: 500,
  reason: 250,
  customerName: 120,
  phone: 30,
  email: 120,
  address: 250,
  preferences: 250,
  notes: 300,
} as const;

export function sanitizeText(value: string, maxLen: number): string {
  return (value ?? '').trim().slice(0, maxLen);
}

export function formatCurrency(amount: number, currency: CurrencyCode = 'PEN'): string {
  const safeVal = Number.isFinite(amount) ? amount : 0;
  const symbolMap: Record<CurrencyCode, string> = {
    PEN: 'S/',
    USD: '$',
    EUR: '€',
  };
  const formatted = safeVal.toLocaleString('es-PE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${symbolMap[currency]} ${formatted}`;
}

export function formatNumber(value: number, decimals = 0): string {
  const safeVal = Number.isFinite(value) ? value : 0;
  return safeVal.toLocaleString('es-PE', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function getTodayInTimezone(timezone = 'America/Lima'): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return formatter.format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function getNowDateTimeInTimezone(timezone = 'America/Lima'): string {
  try {
    const parts = new Intl.DateTimeFormat('sv-SE', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date());
    return parts.replace(' ', 'T');
  } catch {
    return new Date().toISOString().slice(0, 19);
  }
}

export function formatDisplayDate(dateStr: string): string {
  if (!dateStr || dateStr.length < 10) return '—';
  const [y, m, d] = dateStr.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

export function formatDisplayTime12h(timeStr: string): string {
  const clean = (timeStr || '').trim();
  if (!clean) return '';
  if (/(am|pm|a\.?\s*m\.?|p\.?\s*m\.?)/i.test(clean)) {
    return clean;
  }
  const match = clean.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return clean;
  const h24 = Number(match[1]);
  const mins = match[2];
  if (Number.isNaN(h24) || h24 < 0 || h24 > 23) return clean;
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, '0')}:${mins} ${period}`;
}

export function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function diffDays(dateA: string, dateB: string): number {
  const a = Date.parse(`${dateA}T00:00:00Z`);
  const b = Date.parse(`${dateB}T00:00:00Z`);
  return Math.round((a - b) / (1000 * 60 * 60 * 24));
}

export function getWeekdayNameEs(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const names = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  return names[dt.getUTCDay()];
}

export function getWeekdayIndex(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function getMonthKey(dateStr: string): string {
  return dateStr.slice(0, 7); // YYYY-MM
}

export function getWeekStart(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diffToMonday);
  return dt.toISOString().slice(0, 10);
}

export function generateDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function generateSequentialCode(prefix: string, existingCount: number): string {
  const num = String(existingCount + 1).padStart(4, '0');
  return `${prefix}-${num}`;
}

export function generateLotCode(dateStr: string, _existingTodayCount = 0): string {
  const formatted = dateStr.trim().replace(/-/g, '.');
  return `LOT-${formatted}`;
}

export type DashboardPeriodKey =
  | 'hoy'
  | '7d'
  | '15d'
  | '30d'
  | 'este_mes'
  | 'mes_anterior'
  | 'personalizado';

export function resolvePeriodRange(
  period: DashboardPeriodKey,
  today: string,
  customStart?: string,
  customEnd?: string
): { start: string; end: string; prevStart: string; prevEnd: string } {
  const [y, m] = today.split('-').map(Number);

  let start = today;
  let end = today;

  if (period === 'hoy') {
    start = today;
    end = today;
  } else if (period === '7d') {
    start = addDays(today, -6);
    end = today;
  } else if (period === '15d') {
    start = addDays(today, -14);
    end = today;
  } else if (period === '30d') {
    start = addDays(today, -29);
    end = today;
  } else if (period === 'este_mes') {
    start = `${y}-${String(m).padStart(2, '0')}-01`;
    end = today;
  } else if (period === 'mes_anterior') {
    const prevMonthDate = new Date(Date.UTC(y, m - 2, 1));
    const py = prevMonthDate.getUTCFullYear();
    const pm = prevMonthDate.getUTCMonth() + 1;
    const lastDay = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();
    start = `${py}-${String(pm).padStart(2, '0')}-01`;
    end = `${py}-${String(pm).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  } else if (period === 'personalizado') {
    start = customStart && customStart.length === 10 ? customStart : addDays(today, -6);
    end = customEnd && customEnd.length === 10 ? customEnd : today;
    if (start > end) {
      const tmp = start;
      start = end;
      end = tmp;
    }
  }

  const spanDays = Math.max(1, diffDays(end, start) + 1);
  const prevEnd = addDays(start, -1);
  const prevStart = addDays(prevEnd, -(spanDays - 1));

  return { start, end, prevStart, prevEnd };
}
