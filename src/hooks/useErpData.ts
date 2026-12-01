import { useCallback, useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { WORKSPACE_ID } from '../services/erpService';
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

function sortByCreatedDesc<T extends { createdAt?: ErpTimestamp }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => getCreatedMillis(b) - getCreatedMillis(a));
}

export function useErpData(user: ErpUser | null): ErpDataState {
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
  const [tick, setTick] = useState(0);

  const refresh = useCallback(() => {
    setTick((t) => t + 1);
  }, []);

  useEffect(() => {
    if (!user) {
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

    setLoading(true);
    setError(null);
    const ownerId = WORKSPACE_ID;
    const canReadCustomers = user.role === 'administrador' || user.role === 'caja';
    const isAdmin = user.role === 'administrador';

    let pendingCollections = 13;
    const loadedFlags = new Set<string>();
    const markLoaded = (name: string) => {
      if (!loadedFlags.has(name)) {
        loadedFlags.add(name);
        pendingCollections -= 1;
        if (pendingCollections <= 0) {
          setLoading(false);
        }
      }
    };

    const onListenerError = (colName: string) => (err: unknown) => {
      try {
        handleFirestoreError(err, OperationType.LIST, colName);
      } catch (wrapped) {
        setError(wrapped instanceof Error ? wrapped.message : `Error al sincronizar ${colName}.`);
        setLoading(false);
      }
    };

    const unsubscribers: Array<() => void> = [
      onSnapshot(
        query(collection(db, 'businessSettings'), where('ownerId', '==', ownerId)),
        (snap) => {
          const docSnap = snap.docs[0];
          setSettings(
            docSnap ? ({ id: docSnap.id, ...docSnap.data() } as BusinessSettings) : null
          );
          markLoaded('businessSettings');
        },
        onListenerError('businessSettings')
      ),
      onSnapshot(
        query(collection(db, 'products'), where('ownerId', '==', ownerId)),
        (snap) => {
          setProducts(
            sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Product))
          );
          markLoaded('products');
        },
        onListenerError('products')
      ),
      onSnapshot(
        query(collection(db, 'priceHistory'), where('ownerId', '==', ownerId)),
        (snap) => {
          setPriceHistory(
            sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PriceHistory))
          );
          markLoaded('priceHistory');
        },
        onListenerError('priceHistory')
      ),
      onSnapshot(
        query(collection(db, 'specialPrices'), where('ownerId', '==', ownerId)),
        (snap) => {
          setSpecialPrices(
            sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as SpecialPrice))
          );
          markLoaded('specialPrices');
        },
        onListenerError('specialPrices')
      ),
      onSnapshot(
        query(collection(db, 'lots'), where('ownerId', '==', ownerId)),
        (snap) => {
          setLots(sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Lot)));
          markLoaded('lots');
        },
        onListenerError('lots')
      ),
      onSnapshot(
        query(collection(db, 'productions'), where('ownerId', '==', ownerId)),
        (snap) => {
          setProductions(
            sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Production))
          );
          markLoaded('productions');
        },
        onListenerError('productions')
      ),
      onSnapshot(
        query(collection(db, 'inventoryMovements'), where('ownerId', '==', ownerId)),
        (snap) => {
          setMovements(
            sortByCreatedDesc(
              snap.docs.map((d) => ({ id: d.id, ...d.data() }) as InventoryMovement)
            )
          );
          markLoaded('inventoryMovements');
        },
        onListenerError('inventoryMovements')
      ),
      onSnapshot(
        query(collection(db, 'sales'), where('ownerId', '==', ownerId)),
        (snap) => {
          setSales(sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Sale)));
          markLoaded('sales');
        },
        onListenerError('sales')
      ),
      onSnapshot(
        query(collection(db, 'reservations'), where('ownerId', '==', ownerId)),
        (snap) => {
          setReservations(
            sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Reservation))
          );
          markLoaded('reservations');
        },
        onListenerError('reservations')
      ),
      onSnapshot(
        query(collection(db, 'productionPlans'), where('ownerId', '==', ownerId)),
        (snap) => {
          setProductionPlans(
            sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ProductionPlan))
          );
          markLoaded('productionPlans');
        },
        onListenerError('productionPlans')
      ),
    ];

    if (canReadCustomers) {
      unsubscribers.push(
        onSnapshot(
          query(collection(db, 'customers'), where('ownerId', '==', ownerId)),
          (snap) => {
            setCustomers(
              sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Customer))
            );
            markLoaded('customers');
          },
          onListenerError('customers')
        )
      );
    } else {
      setCustomers([]);
      markLoaded('customers');
    }

    if (isAdmin) {
      unsubscribers.push(
        onSnapshot(
          query(collection(db, 'auditLogs'), where('ownerId', '==', ownerId)),
          (snap) => {
            setAuditLogs(
              sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as AuditLog))
            );
            markLoaded('auditLogs');
          },
          onListenerError('auditLogs')
        ),
        onSnapshot(
          query(collection(db, 'workspaceMembers'), where('ownerId', '==', ownerId)),
          (snap) => {
            setWorkspaceMembers(
              sortByCreatedDesc(
                snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WorkspaceMember)
              )
            );
            markLoaded('workspaceMembers');
          },
          onListenerError('workspaceMembers')
        )
      );
    } else {
      setAuditLogs([]);
      setWorkspaceMembers([]);
      markLoaded('auditLogs');
      markLoaded('workspaceMembers');
    }

    return () => {
      unsubscribers.forEach((unsub) => unsub());
    };
  }, [user, tick]);

  const mappedErpUsers: ErpUser[] =
    workspaceMembers.length > 0
      ? workspaceMembers.map((m) => ({
          id: m.id,
          username: m.displayName || m.email.split('@')[0],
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
