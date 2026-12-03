import { LogOut, Menu, Plus } from 'lucide-react';
import { isProductionRole, ROLE_LABELS, type ErpRole, type NavModule } from '../types/erp';
import { formatDisplayDate } from '../utils/formatters';

const MODULE_TITLES: Record<NavModule, string> = {
  dashboard: 'Dashboard Ejecutivo',
  produccion: 'Gestión de Producción',
  inventario: 'Inventario por Lotes y Kardex',
  ventas: 'Registro de Ventas',
  reservas: 'Reservas y Pedidos Anticipados',
  clientes: 'Clientes y Fidelización',
  productos: 'Catálogo de Productos y Precios',
  costos: 'Costos y Rentabilidad',
  prediccion: 'Estadísticas y Planificación de Producción',
  reportes: 'Centro de Reportes',
  auditoria: 'Auditoría y Movimientos del Sistema',
  configuracion: 'Configuración',
};

export function TopBar({
  activeModule,
  today,
  timezone,
  userEmail,
  userRole,
  onOpenMobileMenu,
  onQuickAction,
  onSignOut,
}: {
  activeModule: NavModule;
  today: string;
  timezone: string;
  userEmail: string;
  userRole: ErpRole;
  onOpenMobileMenu: () => void;
  onQuickAction: (module: NavModule) => void;
  onSignOut: () => void;
}) {
  const canSell = userRole === 'administrador' || userRole === 'caja';
  const canProduce = userRole === 'administrador' || isProductionRole(userRole);

  return (
    <header className="h-16 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4 shrink-0">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          className="lg:hidden p-2 -ml-1 text-slate-600 hover:text-slate-900 rounded-lg border border-slate-200"
          aria-label="Abrir menú"
        >
          <Menu className="w-4 h-4" />
        </button>
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs text-slate-500 whitespace-nowrap">
            <span>Operaciones</span>
            <span aria-hidden="true">/</span>
            <span className="font-mono tabular-nums">
              {formatDisplayDate(today)} · {timezone}
            </span>
          </div>
          <h1 className="text-base lg:text-lg font-semibold text-slate-900 truncate">
            {MODULE_TITLES[activeModule]}
          </h1>
        </div>
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <div className="hidden md:flex items-center gap-2">
          {canSell && (
            <>
              <button
                type="button"
                onClick={() => onQuickAction('ventas')}
                className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Nueva Venta
              </button>
              <button
                type="button"
                onClick={() => onQuickAction('reservas')}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                Nueva Reserva
              </button>
            </>
          )}
          {!canSell && canProduce && (
            <>
              <button
                type="button"
                onClick={() => onQuickAction('produccion')}
                className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Registrar Producción
              </button>
              <button
                type="button"
                onClick={() => onQuickAction('inventario')}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                Inventario
              </button>
            </>
          )}
        </div>

        <div className="h-6 w-px bg-slate-200 hidden md:block" />

        <div className="flex items-center gap-2">
          <div className="hidden sm:flex flex-col items-end leading-tight max-w-[180px]">
            <span className="text-xs font-medium text-slate-700 truncate w-full text-right">
              {userEmail}
            </span>
            <span className="text-[11px] text-amber-700 font-medium">
              {ROLE_LABELS[userRole]}
            </span>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            title="Cerrar sesión"
            className="p-2 text-slate-500 hover:text-slate-900 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
