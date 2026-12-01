import type { Lot, Product, Reservation, Sale } from '../types/erp';
import { addDays, diffDays, getWeekdayIndex, getWeekdayNameEs } from './formatters';

export interface DailyDemandRow {
  date: string;
  weekdayName: string;
  estimatedFreeDemand: number;
  confirmedReservations: number;
  totalProjectedNeed: number;
  projectedAvailableStock: number;
  safetyStock: number;
  recommendedProduction: number;
  projectedShortage: number;
  projectedSurplus: number;
  confidenceLevel: 'alta' | 'media' | 'baja';
}

export interface ProductForecastResult {
  productId: string;
  productName: string;
  currentAvailableStock: number;
  currentPhysicalStock: number;
  currentCommittedStock: number;
  historyDaysCount: number;
  avgDailyFreeSales: number;
  weightedDailyFreeSales: number;
  trendSlope: number;
  confidenceLevel: 'alta' | 'media' | 'baja';
  confidenceReason: string;
  horizon1d: number;
  horizon3d: number;
  horizon7d: number;
  horizon14d: number;
  rows: DailyDemandRow[];
}

/**
 * Calcula la predicción de demanda y planificación de producción usando exclusivamente
 * datos reales históricos de ventas libres y reservas confirmadas pendientes de entrega.
 * Evita contar reservas dos veces separando ventas libres de reservas comprometidas.
 */
export function computeDemandForecast(params: {
  products: Product[];
  lots: Lot[];
  sales: Sale[];
  reservations: Reservation[];
  today: string;
  horizonDays: 1 | 3 | 7 | 14;
  safetyStockOverride?: number;
  selectedProductId?: string;
}): ProductForecastResult[] {
  const {
    products,
    lots,
    sales,
    reservations,
    today,
    horizonDays,
    safetyStockOverride,
    selectedProductId,
  } = params;

  const activeProducts = products.filter(
    (p) => p.status === 'activo' && (!selectedProductId || selectedProductId === 'all' || p.id === selectedProductId)
  );

  // Construir ventana de últimos 30 días de historia real
  const historyWindowDays = 30;
  const historyStart = addDays(today, -(historyWindowDays - 1));

  return activeProducts.map((product) => {
    const productLots = lots.filter((l) => l.productId === product.id && l.status !== 'anulado');
    const currentPhysicalStock = productLots.reduce((acc, l) => acc + l.physicalStock, 0);
    const currentCommittedStock = productLots.reduce((acc, l) => acc + l.committedStock, 0);
    const currentAvailableStock = productLots.reduce((acc, l) => acc + l.availableStock, 0);

    // Demanda diaria de venta libre (sólo ventas confirmadas de este producto)
    const dailyFreeMap = new Map<string, number>();
    const activeSaleDates = new Set<string>();

    for (const sale of sales) {
      if (sale.status !== 'confirmada') continue;
      if (sale.saleDate < historyStart || sale.saleDate > today) continue;
      let qtyForProduct = 0;
      for (const item of sale.items) {
        if (item.productId === product.id) {
          qtyForProduct += item.quantity;
        }
      }
      if (qtyForProduct > 0) {
        activeSaleDates.add(sale.saleDate);
        dailyFreeMap.set(sale.saleDate, (dailyFreeMap.get(sale.saleDate) ?? 0) + qtyForProduct);
      }
    }

    // Días con actividad real observada desde la primera venta o mínimo últimos 7 días
    const sortedSaleDates = Array.from(activeSaleDates).sort();
    const earliestSaleDate = sortedSaleDates[0];
    const observedSpanDays = earliestSaleDate
      ? Math.min(historyWindowDays, Math.max(1, diffDays(today, earliestSaleDate) + 1))
      : 0;

    // Construir serie temporal desde el inicio observado hasta hoy
    const series: { date: string; qty: number; weekday: number }[] = [];
    if (observedSpanDays > 0) {
      const startSeries = addDays(today, -(observedSpanDays - 1));
      for (let i = 0; i < observedSpanDays; i++) {
        const d = addDays(startSeries, i);
        series.push({
          date: d,
          qty: dailyFreeMap.get(d) ?? 0,
          weekday: getWeekdayIndex(d),
        });
      }
    }

    // Promedio simple diario
    const totalFreeQty = series.reduce((acc, s) => acc + s.qty, 0);
    const avgDailyFreeSales = series.length > 0 ? totalFreeQty / series.length : 0;

    // Promedio ponderado (los últimos 7 días tienen doble peso respecto a días previos)
    let weightedSum = 0;
    let weightTotal = 0;
    series.forEach((point, idx) => {
      const daysFromEnd = series.length - 1 - idx;
      const weight = daysFromEnd < 7 ? 2 : 1;
      weightedSum += point.qty * weight;
      weightTotal += weight;
    });
    const weightedDailyFreeSales = weightTotal > 0 ? weightedSum / weightTotal : 0;

    // Tendencia simple (diferencia promedio entre primera mitad y segunda mitad de la ventana)
    let trendSlope = 0;
    if (series.length >= 6) {
      const mid = Math.floor(series.length / 2);
      const firstHalf = series.slice(0, mid);
      const secondHalf = series.slice(mid);
      const avgFirst = firstHalf.reduce((a, b) => a + b.qty, 0) / firstHalf.length;
      const avgSecond = secondHalf.reduce((a, b) => a + b.qty, 0) / secondHalf.length;
      trendSlope = (avgSecond - avgFirst) / Math.max(1, series.length / 2);
      // Limitar pendiente para evitar extrapolaciones irreales con pocos datos
      trendSlope = Math.max(-avgDailyFreeSales * 0.15, Math.min(avgDailyFreeSales * 0.15, trendSlope));
    }

    // Estacionalidad por día de semana cuando hay >= 14 días de historial
    const weekdayFactor = new Map<number, number>();
    if (series.length >= 14 && avgDailyFreeSales > 0) {
      for (let wd = 0; wd < 7; wd++) {
        const points = series.filter((s) => s.weekday === wd);
        if (points.length >= 2) {
          const wdAvg = points.reduce((a, b) => a + b.qty, 0) / points.length;
          const factor = Math.max(0.6, Math.min(1.6, wdAvg / avgDailyFreeSales));
          weekdayFactor.set(wd, factor);
        } else {
          weekdayFactor.set(wd, 1);
        }
      }
    }

    // Nivel de confianza basado en cantidad de datos reales
    let confidenceLevel: 'alta' | 'media' | 'baja' = 'baja';
    let confidenceReason = '';
    if (series.length >= 21 && activeSaleDates.size >= 10) {
      confidenceLevel = 'alta';
      confidenceReason = `Basado en ${series.length} días de historial (${activeSaleDates.size} días con ventas libres). Incluye ajuste por día de semana.`;
    } else if (series.length >= 7 && activeSaleDates.size >= 4) {
      confidenceLevel = 'media';
      confidenceReason = `Historial moderado (${series.length} días, ${activeSaleDates.size} con ventas). Se usa promedio móvil ponderado.`;
    } else if (activeSaleDates.size > 0) {
      confidenceLevel = 'baja';
      confidenceReason = `Historial escaso (${activeSaleDates.size} día(s) con ventas registradas). Tome la recomendación como referencia preliminar.`;
    } else {
      confidenceLevel = 'baja';
      confidenceReason = 'Sin ventas libres históricas registradas para este producto. Sólo se proyectan reservas confirmadas.';
    }

    // Mapear reservas confirmadas pendientes de entrega por fecha de entrega prevista
    const pendingResByDate = new Map<string, number>();
    let overdueCommittedQty = 0;

    for (const res of reservations) {
      if (
        res.deliveryStatus === 'cancelada' ||
        res.deliveryStatus === 'entregada' ||
        res.deliveryStatus === 'pendiente'
      ) {
        continue;
      }
      let remainingForProduct = 0;
      for (const item of res.items) {
        if (item.productId === product.id) {
          remainingForProduct += Math.max(0, item.quantity - item.deliveredQuantity);
        }
      }
      if (remainingForProduct > 0) {
        if (res.expectedDeliveryDate <= today) {
          overdueCommittedQty += remainingForProduct;
        } else {
          pendingResByDate.set(
            res.expectedDeliveryDate,
            (pendingResByDate.get(res.expectedDeliveryDate) ?? 0) + remainingForProduct
          );
        }
      }
    }

    const safetyStock = safetyStockOverride !== undefined ? safetyStockOverride : product.minStock;

    // Generar proyección diaria para 14 días (y devolver los horizonDays solicitados)
    const maxHorizon = 14;
    const allRows: DailyDemandRow[] = [];

    // Stock disponible libre al inicio de mañana:
    // Nota importante: currentAvailableStock YA tiene descontado currentCommittedStock (las reservas ya comprometidas).
    // Sin embargo, para mostrar en la tabla "Reservas" y calcular la necesidad total sin doble conteo:
    // stockFísicoInicial es lo que existe físicamente hoy en almacén antes de entregar reservas futuras o vender libremente.
    // Verifiquemos: Necesidad proyectada = Demanda libre + Reservas pendientes.
    // Stock proyectado al inicio del día = Stock físico arrastrado (sin contar doble reserva).
    let rollingPhysicalStock = currentPhysicalStock;

    for (let dayOffset = 1; dayOffset <= maxHorizon; dayOffset++) {
      const targetDate = addDays(today, dayOffset);
      const wd = getWeekdayIndex(targetDate);
      const seasonal = weekdayFactor.get(wd) ?? 1;

      const rawFree = Math.max(0, (weightedDailyFreeSales + trendSlope * Math.min(dayOffset, 7)) * seasonal);
      const estimatedFreeDemand = Math.round(rawFree);

      const resForDay = (dayOffset === 1 ? overdueCommittedQty : 0) + (pendingResByDate.get(targetDate) ?? 0);
      const totalProjectedNeed = estimatedFreeDemand + resForDay;

      const stockBeforeDay = rollingPhysicalStock;
      // Necesidad proyectada + stock de seguridad - stock disponible proyectado
      const rawRecommended = totalProjectedNeed + safetyStock - stockBeforeDay;
      const recommendedProduction = Math.max(0, Math.ceil(rawRecommended));

      const shortageIfNoProduction = Math.max(0, totalProjectedNeed - stockBeforeDay);
      const surplusIfNoProduction = Math.max(0, stockBeforeDay - totalProjectedNeed);

      // Para el día siguiente, asumimos que se consume la demanda total proyectada (y si el usuario produce lo recomendado, quedaría en safetyStock; sin producción, se consume hasta 0)
      rollingPhysicalStock = Math.max(0, stockBeforeDay - totalProjectedNeed);

      allRows.push({
        date: targetDate,
        weekdayName: getWeekdayNameEs(targetDate),
        estimatedFreeDemand,
        confirmedReservations: resForDay,
        totalProjectedNeed,
        projectedAvailableStock: stockBeforeDay,
        safetyStock,
        recommendedProduction,
        projectedShortage: shortageIfNoProduction,
        projectedSurplus: surplusIfNoProduction,
        confidenceLevel,
      });
    }

    const sumDemand = (days: number) =>
      allRows.slice(0, days).reduce((acc, r) => acc + r.totalProjectedNeed, 0);

    return {
      productId: product.id,
      productName: product.name,
      currentAvailableStock,
      currentPhysicalStock,
      currentCommittedStock,
      historyDaysCount: series.length,
      avgDailyFreeSales,
      weightedDailyFreeSales,
      trendSlope,
      confidenceLevel,
      confidenceReason,
      horizon1d: sumDemand(1),
      horizon3d: sumDemand(3),
      horizon7d: sumDemand(7),
      horizon14d: sumDemand(14),
      rows: allRows.slice(0, horizonDays),
    };
  });
}
