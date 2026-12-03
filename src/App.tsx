import React from 'react';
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
import {
  extractDisplayUsername,
  getSessionStatus,
  logoutSession,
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

  const erp = useErpData(user, onSignOut);

  const currency = erp.settings?.currency || 'PEN';
  const timezone = erp.settings?.timezone || 'America/Lima';
  const businessName = erp.settings?.businessName || 'Panificadora Artesanal';
  const today = getTodayInTimezone(timezone);
  const userLabel =
    extractDisplayUsername(user.username || user.email || '') || user.displayName || 'Usuario';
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
    try {
      await logoutSession();
    } finally {
      onSignOut();
    }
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
                  businessName={businessName}
                  lotExpirationDays={erp.settings?.lotExpirationDays ?? 20}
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
                  businessName={businessName}
                  lotExpirationDays={erp.settings?.lotExpirationDays ?? 20}
                  timezone={timezone}
                  currency={currency}
                  products={erp.products}
                  lots={erp.lots}
                  productions={erp.productions}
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
                  userRole={user.role}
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
  | { kind: 'unauthenticated'; hasAdmin: boolean; notice?: string | null }
  | { kind: 'error'; message: string }
  | { kind: 'authorized'; user: ErpUser };

export default function App() {
  const [accessState, setAccessState] = React.useState<AccessState>({ kind: 'loading' });

  const checkSession = React.useCallback(async () => {
    setAccessState({ kind: 'loading' });
    try {
      const session = await getSessionStatus();
      if (session.authenticated && session.user) {
        setAccessState({ kind: 'authorized', user: session.user });
      } else {
        setAccessState({ kind: 'unauthenticated', hasAdmin: session.hasAdmin, notice: null });
      }
    } catch (err) {
      setAccessState({
        kind: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'No se pudo verificar la sesión con el servidor.',
      });
    }
  }, []);

  React.useEffect(() => {
    void checkSession();
  }, [checkSession]);

  const handleSignOutToLogin = React.useCallback(() => {
    setAccessState({ kind: 'unauthenticated', hasAdmin: true, notice: null });
    void getSessionStatus()
      .then((session) => {
        if (!session.authenticated) {
          setAccessState({
            kind: 'unauthenticated',
            hasAdmin: session.hasAdmin,
            notice: null,
          });
        }
      })
      .catch(() => undefined);
  }, []);

  return (
    <ErrorBoundary>
      {accessState.kind === 'loading' ? (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="bg-white border border-slate-200 rounded-xl px-6 py-5 text-sm text-slate-600 shadow-sm">
            Verificando sesión y permisos...
          </div>
        </div>
      ) : accessState.kind === 'unauthenticated' ? (
        <AuthScreen
          hasAdmin={accessState.hasAdmin}
          initialError={accessState.notice}
          onAuthenticated={(user) => setAccessState({ kind: 'authorized', user })}
        />
      ) : accessState.kind === 'error' ? (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-rose-200 rounded-xl p-6 space-y-4 shadow-sm">
            <h2 className="text-base font-semibold text-rose-900">
              Error al verificar acceso
            </h2>
            <p className="text-xs text-rose-700 leading-relaxed">{accessState.message}</p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => void checkSession()}
                className="px-3 py-2 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800"
              >
                Reintentar
              </button>
            </div>
          </div>
        </div>
      ) : (
        <AuthenticatedWorkspace user={accessState.user} onSignOut={handleSignOutToLogin} />
      )}
    </ErrorBoundary>
  );
}
