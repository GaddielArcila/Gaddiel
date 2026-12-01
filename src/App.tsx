import React from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { LogOut, RefreshCw, ShieldAlert } from 'lucide-react';
import { AuditView } from './components/AuditView';
import { AuthScreen } from './components/AuthScreen';
import { CostsProfitabilityView } from './components/CostsProfitabilityView';
import { CustomersView } from './components/CustomersView';
import { DashboardView } from './components/DashboardView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ForecastingPlanningView } from './components/ForecastingPlanningView';
import { InventoryView } from './components/InventoryView';
import { PrintableSummaryModal } from './components/PrintableSummaryModal';
import { ProductionView } from './components/ProductionView';
import { ProductsView } from './components/ProductsView';
import { ReportsView } from './components/ReportsView';
import { ReservationsView } from './components/ReservationsView';
import { SalesView } from './components/SalesView';
import { SettingsView } from './components/SettingsView';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { useErpData } from './hooks/useErpData';
import { auth } from './lib/firebase';
import {
  ensureBusinessSettings,
  migrateLegacyUidDataIfNeeded,
  resolveUserWorkspaceMembership,
  WORKSPACE_ID,
} from './services/erpService';
import {
  ROLE_ALLOWED_MODULES,
  type ErpUser,
  type NavModule,
  type PrintableDocumentData,
} from './types/erp';
import { getTodayInTimezone } from './utils/formatters';

function AuthenticatedWorkspace({
  user,
  onSignOut,
}: {
  user: ErpUser;
  onSignOut: () => void;
}) {
  const [activeModule, setActiveModule] = React.useState<NavModule>(() => {
    try {
      const saved = window.sessionStorage.getItem('paneton_erp_active_module') as NavModule | null;
      return saved || 'dashboard';
    } catch {
      return 'dashboard';
    }
  });
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [printDoc, setPrintDoc] = React.useState<PrintableDocumentData | null>(null);

  const erp = useErpData(user);

  const currency = erp.settings?.currency || 'PEN';
  const timezone = erp.settings?.timezone || 'America/Lima';
  const businessName = erp.settings?.businessName || 'Panificadora Artesanal';
  const today = getTodayInTimezone(timezone);
  const userLabel = user.email || user.displayName || user.username;
  const ownerId = WORKSPACE_ID;
  const allowedModules = ROLE_ALLOWED_MODULES[user.role] || ROLE_ALLOWED_MODULES.caja;

  React.useEffect(() => {
    try {
      window.sessionStorage.setItem('paneton_erp_active_module', activeModule);
    } catch {
      // Ignorar si sessionStorage no está disponible
    }
  }, [activeModule]);

  React.useEffect(() => {
    if (!allowedModules.includes(activeModule)) {
      setActiveModule('dashboard');
    }
  }, [allowedModules, activeModule]);

  const handleSignOut = async () => {
    try {
      window.sessionStorage.removeItem('paneton_erp_active_module');
    } catch {
      // Ignorar
    }
    await signOut(auth);
    onSignOut();
  };

  // Contadores de alerta para barra lateral
  const activeLots = erp.lots.filter((l) => l.status !== 'anulado');
  const lowStockAlertCount = erp.products.filter((p) => {
    if (p.status !== 'activo') return false;
    const avail = activeLots
      .filter((l) => l.productId === p.id)
      .reduce((a, l) => a + l.availableStock, 0);
    return avail <= p.minStock;
  }).length;

  const overdueReservationsCount = erp.reservations.filter(
    (r) =>
      r.deliveryStatus !== 'entregada' &&
      r.deliveryStatus !== 'cancelada' &&
      r.expectedDeliveryDate < today
  ).length;

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      <Sidebar
        activeModule={activeModule}
        businessName={businessName}
        mobileOpen={mobileMenuOpen}
        onSelect={setActiveModule}
        onCloseMobile={() => setMobileMenuOpen(false)}
        lowStockAlertCount={lowStockAlertCount}
        overdueReservationsCount={overdueReservationsCount}
        userRole={user.role}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <TopBar
          activeModule={activeModule}
          today={today}
          timezone={timezone}
          userEmail={userLabel}
          userRole={user.role}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onQuickAction={setActiveModule}
          onSignOut={() => void handleSignOut()}
        />

        <main className="flex-1 p-4 lg:p-6 overflow-y-auto">
          {erp.error && (
            <div className="mb-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center justify-between gap-3">
              <span>{erp.error}</span>
              <button
                type="button"
                onClick={erp.refresh}
                className="px-2.5 py-1 text-xs font-medium bg-white border border-rose-200 rounded-md hover:bg-rose-100"
              >
                Reintentar
              </button>
            </div>
          )}

          {erp.loading ? (
            <div className="space-y-4">
              <div className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="h-32 bg-white border border-slate-200 rounded-xl animate-pulse" />
                <div className="h-32 bg-white border border-slate-200 rounded-xl animate-pulse" />
                <div className="h-32 bg-white border border-slate-200 rounded-xl animate-pulse" />
              </div>
            </div>
          ) : (
            <>
              {activeModule === 'dashboard' && allowedModules.includes('dashboard') && (
                <DashboardView
                  today={today}
                  currency={currency}
                  userRole={user.role}
                  products={erp.products}
                  lots={erp.lots}
                  productions={erp.productions}
                  movements={erp.movements}
                  sales={erp.sales}
                  reservations={erp.reservations}
                  customers={erp.customers}
                  onNavigate={setActiveModule}
                />
              )}

              {activeModule === 'produccion' && allowedModules.includes('produccion') && (
                <ProductionView
                  ownerId={ownerId}
                  userEmail={userLabel}
                  today={today}
                  timezone={timezone}
                  currency={currency}
                  products={erp.products}
                  productions={erp.productions}
                  movementCount={erp.movements.length}
                  onNavigate={setActiveModule}
                />
              )}

              {activeModule === 'inventario' && allowedModules.includes('inventario') && (
                <InventoryView
                  ownerId={ownerId}
                  userEmail={userLabel}
                  userRole={user.role}
                  timezone={timezone}
                  currency={currency}
                  products={erp.products}
                  lots={erp.lots}
                  movements={erp.movements}
                  reservations={erp.reservations}
                  onNavigate={setActiveModule}
                />
              )}

              {activeModule === 'ventas' && allowedModules.includes('ventas') && (
                <SalesView
                  ownerId={ownerId}
                  userEmail={userLabel}
                  today={today}
                  timezone={timezone}
                  currency={currency}
                  settings={erp.settings}
                  products={erp.products}
                  lots={erp.lots}
                  customers={erp.customers}
                  specialPrices={erp.specialPrices}
                  sales={erp.sales}
                  movementCount={erp.movements.length}
                  onPrintSummary={setPrintDoc}
                  onNavigate={setActiveModule}
                />
              )}

              {activeModule === 'reservas' && allowedModules.includes('reservas') && (
                <ReservationsView
                  ownerId={ownerId}
                  userEmail={userLabel}
                  today={today}
                  currency={currency}
                  settings={erp.settings}
                  products={erp.products}
                  lots={erp.lots}
                  customers={erp.customers}
                  reservations={erp.reservations}
                  movementCount={erp.movements.length}
                  onPrintSummary={setPrintDoc}
                  onNavigate={setActiveModule}
                />
              )}

              {activeModule === 'clientes' && allowedModules.includes('clientes') && (
                <CustomersView
                  ownerId={ownerId}
                  userEmail={userLabel}
                  today={today}
                  currency={currency}
                  settings={erp.settings}
                  customers={erp.customers}
                  sales={erp.sales}
                  reservations={erp.reservations}
                />
              )}

              {activeModule === 'productos' && allowedModules.includes('productos') && (
                <ProductsView
                  ownerId={ownerId}
                  userEmail={userLabel}
                  userRole={user.role}
                  currency={currency}
                  products={erp.products}
                  lots={erp.lots}
                  customers={erp.customers}
                  specialPrices={erp.specialPrices}
                  priceHistory={erp.priceHistory}
                />
              )}

              {activeModule === 'costos' && allowedModules.includes('costos') && (
                <CostsProfitabilityView
                  currency={currency}
                  products={erp.products}
                  productions={erp.productions}
                  sales={erp.sales}
                  reservations={erp.reservations}
                  onNavigate={setActiveModule}
                />
              )}

              {activeModule === 'prediccion' && allowedModules.includes('prediccion') && (
                <ForecastingPlanningView
                  ownerId={ownerId}
                  userEmail={userLabel}
                  today={today}
                  settings={erp.settings}
                  products={erp.products}
                  lots={erp.lots}
                  sales={erp.sales}
                  reservations={erp.reservations}
                  productionPlans={erp.productionPlans}
                  onNavigate={setActiveModule}
                />
              )}

              {activeModule === 'reportes' && allowedModules.includes('reportes') && (
                <ReportsView
                  today={today}
                  currency={currency}
                  settings={erp.settings}
                  products={erp.products}
                  lots={erp.lots}
                  productions={erp.productions}
                  movements={erp.movements}
                  customers={erp.customers}
                  sales={erp.sales}
                  reservations={erp.reservations}
                  productionPlans={erp.productionPlans}
                />
              )}

              {activeModule === 'auditoria' && allowedModules.includes('auditoria') && (
                <AuditView
                  today={today}
                  timezone={timezone}
                  currency={currency}
                  auditLogs={erp.auditLogs}
                  movements={erp.movements}
                  priceHistory={erp.priceHistory}
                />
              )}

              {activeModule === 'configuracion' && allowedModules.includes('configuracion') && (
                <SettingsView
                  ownerId={ownerId}
                  userEmail={userLabel}
                  currentUserId={user.id}
                  settings={erp.settings}
                  erpUsers={erp.erpUsers}
                  workspaceMembers={erp.workspaceMembers}
                />
              )}
            </>
          )}
        </main>
      </div>

      <PrintableSummaryModal
        data={printDoc}
        businessName={businessName}
        currency={currency}
        onClose={() => setPrintDoc(null)}
      />
    </div>
  );
}

type AccessState =
  | { kind: 'loading' }
  | { kind: 'unauthenticated' }
  | { kind: 'pending'; email: string; firebaseUser: User }
  | { kind: 'inactive'; email: string; firebaseUser: User }
  | { kind: 'error'; message: string; firebaseUser: User | null }
  | { kind: 'authorized'; user: ErpUser };

export default function App() {
  const [accessState, setAccessState] = React.useState<AccessState>({ kind: 'loading' });

  const evaluateFirebaseUser = React.useCallback(async (firebaseUser: User | null) => {
    if (!firebaseUser) {
      setAccessState({ kind: 'unauthenticated' });
      return;
    }

    setAccessState({ kind: 'loading' });
    try {
      const resolution = await resolveUserWorkspaceMembership({
        uid: firebaseUser.uid,
        email: firebaseUser.email,
        displayName: firebaseUser.displayName,
      });

      if (resolution.status === 'pending') {
        setAccessState({
          kind: 'pending',
          email: firebaseUser.email || '',
          firebaseUser,
        });
        return;
      }

      if (resolution.status === 'inactive' || !resolution.member) {
        setAccessState({
          kind: 'inactive',
          email: firebaseUser.email || '',
          firebaseUser,
        });
        return;
      }

      const member = resolution.member;
      if (member.role === 'administrador') {
        await migrateLegacyUidDataIfNeeded(firebaseUser.uid, member.email);
        await ensureBusinessSettings(WORKSPACE_ID);
      }

      const mapped: ErpUser = {
        id: firebaseUser.uid,
        username: member.displayName || member.email.split('@')[0] || 'Usuario',
        email: member.email,
        displayName: member.displayName,
        role: member.role,
        active: member.active,
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
      };
      setAccessState({ kind: 'authorized', user: mapped });
    } catch (err) {
      setAccessState({
        kind: 'error',
        message: err instanceof Error ? err.message : 'No se pudo verificar el acceso al sistema.',
        firebaseUser,
      });
    }
  }, []);

  React.useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      void evaluateFirebaseUser(firebaseUser);
    });
    return () => unsubscribe();
  }, [evaluateFirebaseUser]);

  const handlePendingSignOut = async () => {
    await signOut(auth);
    setAccessState({ kind: 'unauthenticated' });
  };

  return (
    <ErrorBoundary>
      {accessState.kind === 'loading' ? (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="bg-white border border-slate-200 rounded-xl px-6 py-5 text-sm text-slate-600 shadow-sm">
            Verificando sesión y permisos...
          </div>
        </div>
      ) : accessState.kind === 'unauthenticated' ? (
        <AuthScreen />
      ) : accessState.kind === 'pending' || accessState.kind === 'inactive' ? (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-sm">
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-900">
                  {accessState.kind === 'inactive'
                    ? 'Acceso suspendido'
                    : 'Acceso pendiente de autorización'}
                </h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {accessState.kind === 'inactive'
                    ? `La cuenta ${accessState.email} fue suspendida por el Administrador del sistema.`
                    : `Este ERP ya tiene un Administrador asignado. Solicita al Administrador que agregue el correo ${accessState.email} en Configuración con el rol de Panadero, Caja o Administrador.`}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => void evaluateFirebaseUser(accessState.firebaseUser)}
                className="px-3 py-2 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Verificar acceso
              </button>
              <button
                type="button"
                onClick={() => void handlePendingSignOut()}
                className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5"
              >
                <LogOut className="w-3.5 h-3.5" />
                Cambiar cuenta
              </button>
            </div>
          </div>
        </div>
      ) : accessState.kind === 'error' ? (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-rose-200 rounded-xl p-6 space-y-4 shadow-sm">
            <h2 className="text-base font-semibold text-rose-900">
              Error al verificar acceso
            </h2>
            <p className="text-xs text-rose-700 leading-relaxed">{accessState.message}</p>
            <div className="flex items-center justify-end gap-2">
              {accessState.firebaseUser && (
                <button
                  type="button"
                  onClick={() => void evaluateFirebaseUser(accessState.firebaseUser)}
                  className="px-3 py-2 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800"
                >
                  Reintentar
                </button>
              )}
              <button
                type="button"
                onClick={() => void handlePendingSignOut()}
                className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Cerrar sesión
              </button>
            </div>
          </div>
        </div>
      ) : (
        <AuthenticatedWorkspace
          user={accessState.user}
          onSignOut={() => setAccessState({ kind: 'unauthenticated' })}
        />
      )}
    </ErrorBoundary>
  );
}
