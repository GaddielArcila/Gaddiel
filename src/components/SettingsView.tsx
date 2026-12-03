import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  RotateCcw,
  Settings,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  createWorkspaceMemberWithCredentials,
  deleteWorkspaceMember,
  extractDisplayUsername,
  resetWorkspaceValues,
  toggleWorkspaceMemberActive,
  updateBusinessSettings,
  updateWorkspaceMemberRole,
} from '../services/erpService';
import {
  ROLE_LABELS,
  type BusinessSettings,
  type CurrencyCode,
  type ErpRole,
  type ErpUser,
  type WorkspaceMember,
} from '../types/erp';

export function SettingsView({
  ownerId,
  userEmail,
  currentUserId,
  settings,
  erpUsers,
  workspaceMembers = [],
}: {
  ownerId: string;
  userEmail: string;
  currentUserId: string;
  settings: BusinessSettings | null;
  erpUsers: ErpUser[];
  workspaceMembers?: WorkspaceMember[];
}) {
  const [businessName, setBusinessName] = React.useState(
    settings?.businessName || 'Panificadora Artesanal'
  );
  const [currency, setCurrency] = React.useState<CurrencyCode>(settings?.currency || 'PEN');
  const [timezone, setTimezone] = React.useState(settings?.timezone || 'America/Lima');
  const [safetyStockDefault, setSafetyStockDefault] = React.useState(
    settings?.safetyStockDefault ?? 15
  );
  const [lotExpirationDays, setLotExpirationDays] = React.useState(
    settings?.lotExpirationDays ?? 20
  );
  const [paymentMethodsText, setPaymentMethodsText] = React.useState(
    (
      settings?.paymentMethods || ['Efectivo', 'Yape', 'Plin', 'Transferencia', 'Tarjeta', 'Otro']
    ).join(', ')
  );
  const [frequentMinPurchases, setFrequentMinPurchases] = React.useState(
    settings?.segmentationConfig.frequentMinPurchases ?? 3
  );
  const [vipMinSpent, setVipMinSpent] = React.useState(
    settings?.segmentationConfig.vipMinSpent ?? 500
  );
  const [inactiveDays, setInactiveDays] = React.useState(
    settings?.segmentationConfig.inactiveDays ?? 30
  );
  const [saving, setSaving] = React.useState(false);
  const [savedMsg, setSavedMsg] = React.useState<string | null>(null);
  const [settingsError, setSettingsError] = React.useState<string | null>(null);

  // Gestión de usuarios y roles (usuario + contraseña)
  const [newUsername, setNewUsername] = React.useState('');
  const [memberName, setMemberName] = React.useState('');
  const [memberRole, setMemberRole] = React.useState<ErpRole>('caja');
  const [memberPassword, setMemberPassword] = React.useState('');
  const [memberSaving, setMemberSaving] = React.useState(false);
  const [memberMsg, setMemberMsg] = React.useState<string | null>(null);
  const [memberError, setMemberError] = React.useState<string | null>(null);
  const [confirmDeleteEmail, setConfirmDeleteEmail] = React.useState<string | null>(null);

  // Reinicio de valores de la BD
  const [resetModalOpen, setResetModalOpen] = React.useState(false);
  const [resetConfirmText, setResetConfirmText] = React.useState('');
  const [resetting, setResetting] = React.useState(false);
  const [resetSuccess, setResetSuccess] = React.useState<string | null>(null);
  const [resetError, setResetError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (settings) {
      setBusinessName(settings.businessName);
      setCurrency(settings.currency);
      setTimezone(settings.timezone);
      setSafetyStockDefault(settings.safetyStockDefault);
      setLotExpirationDays(settings.lotExpirationDays ?? 20);
      setPaymentMethodsText(settings.paymentMethods.join(', '));
      setFrequentMinPurchases(settings.segmentationConfig.frequentMinPurchases);
      setVipMinSpent(settings.segmentationConfig.vipMinSpent);
      setInactiveDays(settings.segmentationConfig.inactiveDays);
    }
  }, [settings]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    setSettingsError(null);
    try {
      const methods = paymentMethodsText
        .split(',')
        .map((m) => m.trim())
        .filter(Boolean);
      await updateBusinessSettings(ownerId, userEmail, {
        businessName,
        currency,
        timezone,
        safetyStockDefault,
        lotExpirationDays: Math.max(1, Math.round(Number(lotExpirationDays) || 20)),
        paymentMethods: methods,
        segmentationConfig: {
          frequentMinPurchases,
          vipMinSpent,
          inactiveDays,
        },
      });
      setSavedMsg('Configuración guardada correctamente.');
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : 'No se pudo guardar la configuración.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setMemberSaving(true);
    setMemberMsg(null);
    setMemberError(null);
    try {
      await createWorkspaceMemberWithCredentials(userEmail, {
        username: newUsername,
        displayName: memberName,
        role: memberRole,
        password: memberPassword,
      });
      setMemberMsg(
        `Usuario "${extractDisplayUsername(newUsername)}" creado con rol ${ROLE_LABELS[memberRole]}. Ya puede iniciar sesión con su usuario y contraseña.`
      );
      setNewUsername('');
      setMemberName('');
      setMemberPassword('');
      setMemberRole('caja');
    } catch (err) {
      setMemberError(err instanceof Error ? err.message : 'No se pudo crear el usuario.');
    } finally {
      setMemberSaving(false);
    }
  };

  const handleRoleChange = async (member: WorkspaceMember, nextRole: ErpRole) => {
    setMemberMsg(null);
    setMemberError(null);
    try {
      await updateWorkspaceMemberRole(userEmail, member, nextRole);
      setMemberMsg(
        `Rol de ${member.username || extractDisplayUsername(member.email)} actualizado a ${ROLE_LABELS[nextRole]}.`
      );
    } catch (err) {
      setMemberError(err instanceof Error ? err.message : 'No se pudo actualizar el rol.');
    }
  };

  const handleToggleActive = async (member: WorkspaceMember) => {
    setMemberMsg(null);
    setMemberError(null);
    try {
      await toggleWorkspaceMemberActive(userEmail, member, !member.active);
      setMemberMsg(
        `Usuario ${member.username || extractDisplayUsername(member.email)} ${
          !member.active ? 'reactivado' : 'suspendido'
        } correctamente.`
      );
    } catch (err) {
      setMemberError(err instanceof Error ? err.message : 'No se pudo actualizar el estado.');
    }
  };

  const handleDeleteMember = async (member: WorkspaceMember) => {
    setMemberMsg(null);
    setMemberError(null);
    try {
      await deleteWorkspaceMember(userEmail, member);
      setConfirmDeleteEmail(null);
      setMemberMsg(
        `Acceso revocado para ${member.username || extractDisplayUsername(member.email)}.`
      );
    } catch (err) {
      setMemberError(err instanceof Error ? err.message : 'No se pudo revocar el acceso.');
    }
  };

  const handleResetDatabase = async () => {
    if (resetConfirmText.trim().toUpperCase() !== 'REINICIAR') return;
    setResetting(true);
    setResetError(null);
    setResetSuccess(null);
    try {
      const count = await resetWorkspaceValues(ownerId, userEmail);
      setResetSuccess(
        `Archivos de datos restaurados correctamente (${count} registros operativos eliminados).`
      );
      setResetModalOpen(false);
      setResetConfirmText('');
    } catch (err) {
      setResetError(err instanceof Error ? err.message : 'Error al restaurar los datos.');
    } finally {
      setResetting(false);
    }
  };

  const normalizedCurrentEmail = userEmail.trim().toLowerCase();
  const currentAccount =
    erpUsers.find(
      (u) =>
        u.email.toLowerCase() === normalizedCurrentEmail ||
        u.username.toLowerCase() === normalizedCurrentEmail ||
        u.id === currentUserId
    ) || erpUsers[0];

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Gestión de Equipo y Roles */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-slate-700" />
            <h2 className="text-base font-semibold text-slate-900">
              Usuarios del Sistema (Caja y Producción)
            </h2>
          </div>
          <span className="text-xs text-slate-500">
            Todos operan sobre los mismos datos del negocio
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
            <span className="font-semibold text-slate-900 block">Administrador</span>
            <span className="text-slate-600">
              Control total, costos, reportes, auditoría y creación de usuarios.
            </span>
          </div>
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
            <span className="font-semibold text-slate-900 block">Producción</span>
            <span className="text-slate-600">
              Producción, inventario/lotes, catálogo de productos y planificación.
            </span>
          </div>
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
            <span className="font-semibold text-slate-900 block">Caja</span>
            <span className="text-slate-600">
              Ventas, reservas, clientes, tarifas especiales e inventario de consulta.
            </span>
          </div>
        </div>

        {memberMsg && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{memberMsg}</span>
          </div>
        )}

        {memberError && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 leading-relaxed">
            {memberError}
          </div>
        )}

        <form onSubmit={handleCreateMember} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Usuario *
            </label>
            <input
              type="text"
              required
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              placeholder="Ej. caja1"
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
          </div>
          <div className="sm:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Nombre / Área
            </label>
            <input
              type="text"
              value={memberName}
              onChange={(e) => setMemberName(e.target.value)}
              placeholder="Ej. Caja Principal"
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Rol *</label>
            <select
              value={memberRole}
              onChange={(e) => setMemberRole(e.target.value as ErpRole)}
              className="w-full px-2.5 py-2 text-sm border border-slate-200 rounded-lg bg-white"
            >
              <option value="caja">Caja</option>
              <option value="produccion">Producción</option>
              <option value="administrador">Administrador</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Contraseña *
            </label>
            <input
              type="password"
              required
              minLength={6}
              value={memberPassword}
              onChange={(e) => setMemberPassword(e.target.value)}
              placeholder="Mín. 6 car."
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
          </div>
          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={memberSaving}
              className="w-full px-3 py-2 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" />
              {memberSaving ? 'Creando...' : 'Crear usuario'}
            </button>
          </div>
        </form>

        <div className="border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-3 font-medium">Usuario / Nombre</th>
                  <th className="py-2.5 px-3 font-medium">Rol</th>
                  <th className="py-2.5 px-3 font-medium">Estado</th>
                  <th className="py-2.5 px-3 font-medium text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {workspaceMembers.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-4 px-3 text-center text-slate-500">
                      Solo tu cuenta de administrador está registrada por el momento.
                    </td>
                  </tr>
                ) : (
                  workspaceMembers.map((m) => {
                    const displayHandle = m.username || extractDisplayUsername(m.email);
                    const isSelf =
                      m.email.toLowerCase() === normalizedCurrentEmail ||
                      displayHandle.toLowerCase() === normalizedCurrentEmail;
                    const confirmingDelete = confirmDeleteEmail === m.email;
                    const selectRoleValue: ErpRole =
                      m.role === 'panadero' ? 'produccion' : m.role;

                    return (
                      <tr key={m.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-slate-900">
                            {m.displayName} {isSelf && <span className="text-amber-700">(Tú)</span>}
                          </div>
                          <div className="text-slate-500 font-mono text-[11px]">{displayHandle}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <select
                            disabled={isSelf}
                            value={selectRoleValue}
                            onChange={(e) => void handleRoleChange(m, e.target.value as ErpRole)}
                            className="px-2 py-1 text-xs border border-slate-200 rounded-md bg-white disabled:bg-slate-100 disabled:text-slate-500"
                          >
                            <option value="administrador">Administrador</option>
                            <option value="produccion">Producción</option>
                            <option value="caja">Caja</option>
                          </select>
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`text-xs font-medium ${
                              m.active ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {m.active ? 'Activo' : 'Suspendido'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {isSelf ? (
                            <span className="text-[11px] text-slate-400">Sesión actual</span>
                          ) : confirmingDelete ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleDeleteMember(m)}
                                className="px-2 py-1 text-[11px] font-medium bg-rose-600 text-white rounded hover:bg-rose-700"
                              >
                                Confirmar
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteEmail(null)}
                                className="px-2 py-1 text-[11px] font-medium border border-slate-200 text-slate-600 rounded hover:bg-slate-100"
                              >
                                Cancelar
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void handleToggleActive(m)}
                                className="px-2 py-1 text-[11px] font-medium border border-slate-200 rounded text-slate-700 hover:bg-slate-100"
                              >
                                {m.active ? 'Suspender' : 'Reactivar'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteEmail(m.email)}
                                title="Revocar acceso"
                                className="p-1 text-slate-400 hover:text-rose-600 rounded"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Parámetros del Negocio */}
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
      >
        <div className="flex items-center gap-2 border-b border-slate-200 pb-3">
          <Settings className="w-4 h-4 text-slate-700" />
          <h2 className="text-base font-semibold text-slate-900">
            Parámetros Generales del Negocio
          </h2>
        </div>

        {savedMsg && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{savedMsg}</span>
          </div>
        )}

        {settingsError && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
            {settingsError}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Nombre del negocio *
            </label>
            <input
              type="text"
              required
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Moneda</label>
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
            >
              <option value="PEN">PEN (Soles peruanos S/)</option>
              <option value="USD">USD (Dólares $)</option>
              <option value="EUR">EUR (Euros €)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Zona horaria</label>
            <select
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
            >
              <option value="America/Lima">America/Lima (Perú)</option>
              <option value="America/Bogota">America/Bogota</option>
              <option value="America/Santiago">America/Santiago</option>
              <option value="America/Mexico_City">America/Mexico_City</option>
              <option value="America/Argentina/Buenos_Aires">America/Buenos_Aires</option>
              <option value="Europe/Madrid">Europe/Madrid</option>
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Métodos de pago habilitados (separados por coma)
            </label>
            <input
              type="text"
              value={paymentMethodsText}
              onChange={(e) => setPaymentMethodsText(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Stock de seguridad predeterminado
            </label>
            <input
              type="number"
              min="0"
              value={safetyStockDefault}
              onChange={(e) => setSafetyStockDefault(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Vencimiento de lote (días)
            </label>
            <input
              type="number"
              min="1"
              max="3650"
              value={lotExpirationDays}
              onChange={(e) => setLotExpirationDays(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              Calcula la fecha de vencimiento (FV) en los tickets de lote desde la fecha de producción.
            </p>
          </div>
        </div>

        <div className="border-t border-slate-200 pt-4 space-y-3">
          <h3 className="text-xs font-semibold text-slate-800">
            Criterios de Segmentación de Clientes
          </h3>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">
                Compras p/ Frecuente
              </label>
              <input
                type="number"
                min="1"
                value={frequentMinPurchases}
                onChange={(e) => setFrequentMinPurchases(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Gasto mín. VIP</label>
              <input
                type="number"
                min="0"
                value={vipMinSpent}
                onChange={(e) => setVipMinSpent(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Días p/ Inactivo</label>
              <input
                type="number"
                min="1"
                value={inactiveDays}
                onChange={(e) => setInactiveDays(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
              />
            </div>
          </div>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50"
        >
          {saving ? 'Guardando...' : 'Guardar Configuración'}
        </button>
      </form>

      {/* Cuenta conectada */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
        <div className="flex items-center gap-2 border-b border-slate-200 pb-3">
          <ShieldCheck className="w-4 h-4 text-emerald-600" />
          <h2 className="text-base font-semibold text-slate-900">
            Sesión y Almacenamiento Seguro en Archivos JSON
          </h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div>
            <span className="text-slate-500 block">Cuenta autenticada</span>
            <span className="font-medium text-slate-900">
              {currentAccount?.displayName || 'Administrador'} (
              {extractDisplayUsername(currentAccount?.email || userEmail)})
            </span>
          </div>
          <div>
            <span className="text-slate-500 block">Persistencia y respaldo</span>
            <span className="font-medium text-emerald-700">
              Sesión activa al recargar · Archivos JSON con respaldo automático e integridad SHA-256
            </span>
          </div>
        </div>
      </div>

      {/* Restaurar valores de los archivos de datos */}
      <div className="bg-white border border-rose-200 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 max-w-xl">
          <div className="flex items-center gap-2 text-rose-700">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <h3 className="text-sm font-semibold">Restaurar archivos de datos operativos</h3>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Elimina todos los productos, lotes, producciones, movimientos de inventario, clientes,
            ventas, reservas y planes de producción, y restaura los parámetros iniciales (PEN,
            America/Lima). Los usuarios y el registro histórico en Auditoría se conservan.
          </p>
          {resetSuccess && (
            <p className="text-xs font-medium text-emerald-700 pt-1">{resetSuccess}</p>
          )}
          {resetError && <p className="text-xs font-medium text-rose-700 pt-1">{resetError}</p>}
        </div>

        <button
          type="button"
          onClick={() => {
            setResetConfirmText('');
            setResetError(null);
            setResetModalOpen(true);
          }}
          className="px-4 py-2 text-xs font-medium bg-rose-600 text-white rounded-lg hover:bg-rose-700 inline-flex items-center gap-2 whitespace-nowrap shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Restaurar datos
        </button>
      </div>

      {/* Modal confirmar reinicio */}
      {resetModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-lg">
            <h3 className="text-base font-semibold text-slate-900">
              Confirmar restauración de datos
            </h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Esta acción vaciará los datos operativos actuales y restaurará la configuración inicial.
              Escribe <span className="font-mono font-semibold text-slate-900">REINICIAR</span> para
              confirmar.
            </p>
            <input
              type="text"
              value={resetConfirmText}
              onChange={(e) => setResetConfirmText(e.target.value)}
              placeholder="Escribe REINICIAR"
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
            />
            {resetError && <p className="text-xs text-rose-700">{resetError}</p>}
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={resetting}
                onClick={() => setResetModalOpen(false)}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={resetting || resetConfirmText.trim().toUpperCase() !== 'REINICIAR'}
                onClick={handleResetDatabase}
                className="px-4 py-2 text-sm font-medium bg-rose-600 text-white rounded-lg hover:bg-rose-700 disabled:opacity-50"
              >
                {resetting ? 'Restaurando...' : 'Confirmar restauración'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
