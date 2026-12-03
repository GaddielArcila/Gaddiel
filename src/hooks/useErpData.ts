import { useCallback, useEffect, useRef, useState } from 'react';
import { subscribeLocalDataChanged } from '../lib/apiClient';
import { fetchErpState } from '../services/erpService';
import type {
  AuditLog,
  BusinessSettings,
  Customer,
  ErpTimestamp,
  ErpUser,
  InventoryMovement,
  Lot,
  PriceHistory,
  Product,
  Production,
  ProductionPlan,
  Reservation,
  Sale,
  SpecialPrice,
  WorkspaceMember,
} from '../types/erp';

export interface ErpDataState {
  loading: boolean;
  error: string | null;
  settings: BusinessSettings | null;
  products: Product[];
  priceHistory: PriceHistory[];
  specialPrices: SpecialPrice[];
  lots: Lot[];
  productions: Production[];
  movements: InventoryMovement[];
  customers: Customer[];
  sales: Sale[];
  reservations: Reservation[];
  productionPlans: ProductionPlan[];
  auditLogs: AuditLog[];
  workspaceMembers: WorkspaceMember[];
  erpUsers: ErpUser[];
  refresh: () => void;
}

function hydrateTimestamp(raw: unknown): ErpTimestamp | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const millis = Number((raw as { millis?: unknown }).millis);
  if (!Number.isFinite(millis) || millis <= 0) return undefined;
  return {
    millis,
    toMillis: () => millis,
    toDate: () => new Date(millis),
  };
}

function hydrateRecord<T extends { createdAt?: unknown; updatedAt?: unknown }>(record: T): T {
  return {
    ...record,
    createdAt: hydrateTimestamp(record.createdAt),
    updatedAt: hydrateTimestamp(record.updatedAt),
  };
}

function getCreatedMillis(item: { createdAt?: ErpTimestamp }): number {
  if (!item.createdAt) return 0;
  try {
    if (typeof item.createdAt.toMillis === 'function') {
      return item.createdAt.toMillis();
    }
    if (typeof item.createdAt.millis === 'number') {
      return item.createdAt.millis;
    }
  } catch {
    return 0;
  }
  return 0;
}

export function useErpData(
  user: ErpUser | null,
  onUnauthorized?: () => void
): ErpDataState {
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState<BusinessSettings | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [priceHistory, setPriceHistory] = useState<PriceHistory[]>([]);
  const [specialPrices, setSpecialPrices] = useState<SpecialPrice[]>([]);
  const [lots, setLots] = useState<Lot[]>([]);
  const [productions, setProductions] = useState<Production[]>([]);
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [productionPlans, setProductionPlans] = useState<ProductionPlan[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [workspaceMembers, setWorkspaceMembers] = useState<WorkspaceMember[]>([]);

  const lastRevisionRef = useRef<number>(0);
  const hasLoadedOnceRef = useRef<boolean>(false);

  const loadState = useCallback(
    async (showInitialSpinner = false) => {
      if (!user) return;
      if (showInitialSpinner && !hasLoadedOnceRef.current) {
        setLoading(true);
      }
      try {
        const data = await fetchErpState();
        lastRevisionRef.current = data.revision;
        setSettings(data.settings ? hydrateRecord(data.settings) : null);
        setProducts(data.products.map(hydrateRecord));
        setPriceHistory(data.priceHistory.map(hydrateRecord));
        setSpecialPrices(data.specialPrices.map(hydrateRecord));
        setLots(data.lots.map(hydrateRecord));
        setProductions(data.productions.map(hydrateRecord));
        setMovements(data.movements.map(hydrateRecord));
        setCustomers(data.customers.map(hydrateRecord));
        setSales(data.sales.map(hydrateRecord));
        setReservations(data.reservations.map(hydrateRecord));
        setProductionPlans(data.productionPlans.map(hydrateRecord));
        setAuditLogs(data.auditLogs.map(hydrateRecord));
        setWorkspaceMembers(data.workspaceMembers.map(hydrateRecord));
        setError(null);
        hasLoadedOnceRef.current = true;
      } catch (err) {
        const statusCode =
          err && typeof err === 'object' && 'statusCode' in err
            ? Number((err as { statusCode?: number }).statusCode)
            : 0;
        if (statusCode === 401 && onUnauthorized) {
          onUnauthorized();
          return;
        }
        setError(err instanceof Error ? err.message : 'Error al sincronizar los datos JSON.');
      } finally {
        setLoading(false);
      }
    },
    [user, onUnauthorized]
  );

  const refresh = useCallback(() => {
    void loadState(false);
  }, [loadState]);

  useEffect(() => {
    if (!user) {
      hasLoadedOnceRef.current = false;
      lastRevisionRef.current = 0;
      setLoading(false);
      setError(null);
      setSettings(null);
      setProducts([]);
      setPriceHistory([]);
      setSpecialPrices([]);
      setLots([]);
      setProductions([]);
      setMovements([]);
      setCustomers([]);
      setSales([]);
      setReservations([]);
      setProductionPlans([]);
      setAuditLogs([]);
      setWorkspaceMembers([]);
      return;
    }

    void loadState(true);

    const unsubLocal = subscribeLocalDataChanged(() => {
      void loadState(false);
    });

    let eventSource: EventSource | null = null;
    try {
      eventSource = new EventSource('/api/erp/events', { withCredentials: true });
      eventSource.addEventListener('update', (ev) => {
        try {
          const parsed = JSON.parse((ev as MessageEvent).data) as { revision?: number };
          if (
            typeof parsed.revision === 'number' &&
            parsed.revision > lastRevisionRef.current
          ) {
            void loadState(false);
          }
        } catch {
          void loadState(false);
        }
      });
    } catch {
      // Fallback silencioso si EventSource no está disponible
    }

    return () => {
      unsubLocal();
      eventSource?.close();
    };
  }, [user, loadState]);

  const mappedErpUsers: ErpUser[] =
    workspaceMembers.length > 0
      ? workspaceMembers.map((m) => ({
          id: m.id,
          username: m.username || m.displayName || m.email.split('@')[0],
          email: m.email,
          displayName: m.displayName,
          role: m.role,
          active: m.active,
          createdAtMs: getCreatedMillis(m),
          updatedAtMs: getCreatedMillis(m),
        }))
      : user
      ? [user]
      : [];

  return {
    loading,
    error,
    settings,
    products,
    priceHistory,
    specialPrices,
    lots,
    productions,
    movements,
    customers,
    sales,
    reservations,
    productionPlans,
    auditLogs,
    workspaceMembers,
    erpUsers: mappedErpUsers,
    refresh,
  };
}
