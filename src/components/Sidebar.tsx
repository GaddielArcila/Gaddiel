import React from 'react';
import {
  BarChart3,
  Boxes,
  CalendarClock,
  Calculator,
  FileSpreadsheet,
  Factory,
  History,
  LayoutDashboard,
  PackageCheck,
  Settings,
  ShoppingBag,
  Users,
  X,
} from 'lucide-react';
import { ROLE_ALLOWED_MODULES, ROLE_LABELS, type ErpRole, type NavModule } from '../types/erp';

const NAV_ITEMS: Array<{
  id: NavModule;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'produccion', label: 'Producción', icon: Factory },
  { id: 'inventario', label: 'Inventario y Lotes', icon: Boxes },
  { id: 'ventas', label: 'Ventas', icon: ShoppingBag },
  { id: 'reservas', label: 'Reservas', icon: CalendarClock },
  { id: 'clientes', label: 'Clientes', icon: Users },
  { id: 'productos', label: 'Productos y Precios', icon: PackageCheck },
  { id: 'costos', label: 'Costos y Rentabilidad', icon: Calculator },
  { id: 'prediccion', label: 'Predicción y Plan', icon: BarChart3 },
  { id: 'reportes', label: 'Reportes', icon: FileSpreadsheet },
  { id: 'auditoria', label: 'Auditoría', icon: History },
  { id: 'configuracion', label: 'Configuración', icon: Settings },
];

export function Sidebar({
  activeModule,
  businessName,
  mobileOpen,
  onSelect,
  onCloseMobile,
  lowStockAlertCount,
  overdueReservationsCount,
  userRole,
}: {
  activeModule: NavModule;
  businessName: string;
  mobileOpen: boolean;
  onSelect: (m: NavModule) => void;
  onCloseMobile: () => void;
  lowStockAlertCount: number;
  overdueReservationsCount: number;
  userRole: ErpRole;
}) {
  const allowedModules = ROLE_ALLOWED_MODULES[userRole] || ROLE_ALLOWED_MODULES.caja;
  const filteredNavItems = NAV_ITEMS.filter((item) => allowedModules.includes(item.id));

  const navContent = (
    <div className="flex flex-col h-full bg-slate-900 text-slate-200 w-64 shrink-0">
      <div className="h-16 px-5 flex items-center justify-between border-b border-slate-800">
        <div className="min-w-0">
          <span className="block text-base font-bold tracking-tight text-white truncate uppercase">
            BORGOROSSO
          </span>
          <span className="block text-xs text-slate-400 truncate">Panetones Artesanales</span>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          className="lg:hidden p-1.5 text-slate-400 hover:text-white rounded-md"
          aria-label="Cerrar menú"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {filteredNavItems.map((item) => {
          const Icon = item.icon;
          const active = activeModule === item.id;
          const badgeCount =
            item.id === 'inventario'
              ? lowStockAlertCount
              : item.id === 'reservas'
              ? overdueReservationsCount
              : 0;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelect(item.id);
                onCloseMobile();
              }}
              className={`w-full flex items-center justify-between px-3 py-2.5 text-sm font-medium rounded-lg transition-colors text-left whitespace-nowrap ${
                active
                  ? 'bg-amber-600/20 text-amber-300 border border-amber-500/30'
                  : 'text-slate-300 hover:bg-slate-800/80 hover:text-white border border-transparent'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-amber-400' : 'text-slate-400'}`} />
                <span className="truncate">{item.label}</span>
              </span>
              {badgeCount > 0 && (
                <span className="ml-2 text-xs font-mono tabular-nums text-amber-300">
                  {badgeCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="px-4 py-3 border-t border-slate-800 text-xs text-slate-400 flex items-center justify-between gap-2">
        <span className="truncate">{businessName}</span>
        <span className="text-[11px] font-medium text-amber-300 shrink-0">
          {ROLE_LABELS[userRole]}
        </span>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0">{navContent}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-50 flex h-full">{navContent}</div>
        </div>
      )}
    </>
  );
}
