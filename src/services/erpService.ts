import { apiFetch, BusinessRuleError } from '../lib/apiClient';
import type {
  AuditLog,
  BusinessSettings,
  CostBreakdown,
  Customer,
  ErpRole,
  ErpUser,
  InventoryMovement,
  Lot,
  MovementType,
  PriceHistory,
  Product,
  Production,
  ProductionPlan,
  Reservation,
  ReservationDeliveryStatus,
  ReservationItem,
  Sale,
  SaleItem,
  SpecialPrice,
  VolumePriceTier,
  WorkspaceMember,
} from '../types/erp';

export { BusinessRuleError };

export const WORKSPACE_ID = 'erp_workspace';

export interface SessionStatusResponse {
  authenticated: boolean;
  hasAdmin: boolean;
  user: ErpUser | null;
}

export interface ErpStateResponse {
  revision: number;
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
}

export function extractDisplayUsername(identifier: string): string {
  const clean = (identifier || '').trim().toLowerCase();
  const atIdx = clean.indexOf('@');
  return atIdx > 0 ? clean.slice(0, atIdx) : clean;
}

// ============================================================================
// AUTENTICACIÓN Y SESIÓN EN SERVIDOR
// ============================================================================
export async function getSessionStatus(): Promise<SessionStatusResponse> {
  return apiFetch<SessionStatusResponse>('/api/auth/session');
}

export async function setupFirstAdmin(input: {
  username: string;
  displayName: string;
  password: string;
}): Promise<ErpUser> {
  const res = await apiFetch<{ user: ErpUser }>('/api/auth/setup-admin', {
    method: 'POST',
    body: input,
  });
  return res.user;
}

export async function loginWithCredentials(input: {
  username: string;
  password: string;
}): Promise<ErpUser> {
  const res = await apiFetch<{ user: ErpUser }>('/api/auth/login', {
    method: 'POST',
    body: input,
  });
  return res.user;
}

export async function logoutSession(): Promise<void> {
  await apiFetch<{ ok: boolean }>('/api/auth/logout', {
    method: 'POST',
    body: {},
  });
}

export async function fetchErpState(): Promise<ErpStateResponse> {
  return apiFetch<ErpStateResponse>('/api/erp/state');
}

// ============================================================================
// USUARIOS Y ROLES DEL EQUIPO
// ============================================================================
export async function createWorkspaceMemberWithCredentials(
  _adminEmail: string,
  input: {
    username: string;
    displayName: string;
    role: ErpRole;
    password: string;
  }
): Promise<void> {
  await apiFetch('/api/erp/users', {
    method: 'POST',
    body: input,
    notifyChange: true,
  });
}

export async function updateWorkspaceMemberRole(
  _adminEmail: string,
  member: WorkspaceMember,
  role: ErpRole
): Promise<void> {
  await apiFetch(`/api/erp/users/${encodeURIComponent(member.id)}/role`, {
    method: 'PATCH',
    body: { role },
    notifyChange: true,
  });
}

export async function toggleWorkspaceMemberActive(
  _adminEmail: string,
  member: WorkspaceMember,
  active: boolean
): Promise<void> {
  await apiFetch(`/api/erp/users/${encodeURIComponent(member.id)}/active`, {
    method: 'PATCH',
    body: { active },
    notifyChange: true,
  });
}

export async function deleteWorkspaceMember(
  _adminEmail: string,
  member: WorkspaceMember
): Promise<void> {
  await apiFetch(`/api/erp/users/${encodeURIComponent(member.id)}`, {
    method: 'DELETE',
    notifyChange: true,
  });
}

// ============================================================================
// CONFIGURACIÓN Y REINICIO DEL ESPACIO DE TRABAJO
// ============================================================================
export async function updateBusinessSettings(
  _ownerId: string,
  _userEmail: string,
  updates: Pick<
    BusinessSettings,
    | 'businessName'
    | 'currency'
    | 'timezone'
    | 'safetyStockDefault'
    | 'lotExpirationDays'
    | 'paymentMethods'
    | 'segmentationConfig'
  >
): Promise<void> {
  await apiFetch('/api/erp/settings', {
    method: 'PUT',
    body: updates,
    notifyChange: true,
  });
}

export async function updatePickupOptions(pickupOptions: string[]): Promise<string[]> {
  const res = await apiFetch<{ pickupOptions: string[] }>('/api/erp/pickup-options', {
    method: 'PUT',
    body: { pickupOptions },
    notifyChange: true,
  });
  return res.pickupOptions;
}

export async function resetWorkspaceValues(
  _ownerId: string,
  _userEmail: string
): Promise<number> {
  const res = await apiFetch<{ deletedCount: number }>('/api/erp/workspace/reset', {
    method: 'POST',
    body: { confirmText: 'REINICIAR' },
    notifyChange: true,
  });
  return res.deletedCount;
}

// ============================================================================
// PRODUCTOS Y PRECIOS
// ============================================================================
export async function createProduct(
  _ownerId: string,
  _userEmail: string,
  input: {
    name: string;
    description: string;
    type: string;
    weightGrams: number;
    presentation: string;
    suggestedPrice: number;
    estimatedCost: number;
    minStock: number;
    maxStock: number;
    imageUrl: string;
    volumePricing: VolumePriceTier[];
  }
): Promise<string> {
  const res = await apiFetch<{ id: string }>('/api/erp/products', {
    method: 'POST',
    body: input,
    notifyChange: true,
  });
  return res.id;
}

export async function updateProduct(
  _ownerId: string,
  _userEmail: string,
  existing: Product,
  updates: {
    name: string;
    description: string;
    type: string;
    weightGrams: number;
    presentation: string;
    suggestedPrice: number;
    estimatedCost: number;
    minStock: number;
    maxStock: number;
    imageUrl: string;
    volumePricing: VolumePriceTier[];
    status: 'activo' | 'inactivo';
    priceChangeReason?: string;
  }
): Promise<void> {
  await apiFetch(`/api/erp/products/${encodeURIComponent(existing.id)}`, {
    method: 'PUT',
    body: updates,
    notifyChange: true,
  });
}

export async function createSpecialPrice(
  _ownerId: string,
  _userEmail: string,
  input: {
    productId: string;
    productName: string;
    customerId: string;
    customerName: string;
    specialPrice: number;
    notes: string;
  }
): Promise<void> {
  await apiFetch('/api/erp/special-prices', {
    method: 'POST',
    body: input,
    notifyChange: true,
  });
}

export async function toggleSpecialPrice(
  _ownerId: string,
  _userEmail: string,
  item: SpecialPrice
): Promise<void> {
  await apiFetch(`/api/erp/special-prices/${encodeURIComponent(item.id)}/toggle`, {
    method: 'PATCH',
    body: {},
    notifyChange: true,
  });
}

export async function removeSpecialPrice(
  _ownerId: string,
  _userEmail: string,
  item: SpecialPrice
): Promise<void> {
  await apiFetch(`/api/erp/special-prices/${encodeURIComponent(item.id)}`, {
    method: 'DELETE',
    notifyChange: true,
  });
}

// ============================================================================
// PRODUCCIÓN E INGRESO ATÓMICO A INVENTARIO
// ============================================================================
export async function registerProduction(
  _ownerId: string,
  _userEmail: string,
  input: {
    productionCode: string;
    productionDate: string;
    producedAt: string;
    product: Product;
    quantityProduced: number;
    weightGrams: number;
    lotCode: string;
    location: string;
    costBreakdown: CostBreakdown;
    totalCostManual?: number;
    hasCostData: boolean;
    responsible: string;
    observations: string;
    movementCount: number;
  }
): Promise<string> {
  const res = await apiFetch<{ id: string }>('/api/erp/productions', {
    method: 'POST',
    body: {
      productionCode: input.productionCode,
      productionDate: input.productionDate,
      producedAt: input.producedAt,
      productId: input.product.id,
      quantityProduced: input.quantityProduced,
      weightGrams: input.weightGrams,
      lotCode: input.lotCode,
      location: input.location,
      costBreakdown: input.costBreakdown,
      totalCostManual: input.totalCostManual,
      hasCostData: input.hasCostData,
      responsible: input.responsible,
      observations: input.observations,
    },
    notifyChange: true,
  });
  return res.id;
}

export async function updateProductionDetails(
  _ownerId: string,
  _userEmail: string,
  production: Production,
  updates: {
    costBreakdown: CostBreakdown;
    totalCostManual?: number;
    hasCostData: boolean;
    responsible: string;
    observations: string;
  }
): Promise<void> {
  await apiFetch(`/api/erp/productions/${encodeURIComponent(production.id)}`, {
    method: 'PATCH',
    body: updates,
    notifyChange: true,
  });
}

export async function annulProduction(
  _ownerId: string,
  _userEmail: string,
  production: Production,
  reason: string,
  timezone: string,
  _movementCount: number
): Promise<void> {
  await apiFetch(`/api/erp/productions/${encodeURIComponent(production.id)}/annul`, {
    method: 'POST',
    body: { reason, timezone },
    notifyChange: true,
  });
}

// ============================================================================
// INVENTARIO Y AJUSTES MANUALES
// ============================================================================
export async function adjustInventoryLot(
  _ownerId: string,
  _userEmail: string,
  input: {
    lotId: string;
    productMinStock: number;
    type: Extract<
      MovementType,
      'ajuste_positivo' | 'ajuste_negativo' | 'merma' | 'producto_danado' | 'devolucion'
    >;
    quantity: number;
    reason: string;
    observations: string;
    location?: string;
    timezone: string;
    movementCount: number;
  }
): Promise<void> {
  await apiFetch(`/api/erp/lots/${encodeURIComponent(input.lotId)}/adjust`, {
    method: 'POST',
    body: {
      productMinStock: input.productMinStock,
      type: input.type,
      quantity: input.quantity,
      reason: input.reason,
      observations: input.observations,
      location: input.location,
      timezone: input.timezone,
    },
    notifyChange: true,
  });
}

// ============================================================================
// CLIENTES
// ============================================================================
export async function createCustomer(
  _ownerId: string,
  _userEmail: string,
  input: {
    customerCode: string;
    fullName: string;
    dniCe: string;
    phone: string;
    whatsapp: string;
    email: string;
    address: string;
    preferences: string;
    observations: string;
    registeredDate: string;
  }
): Promise<string> {
  const res = await apiFetch<{ id: string }>('/api/erp/customers', {
    method: 'POST',
    body: input,
    notifyChange: true,
  });
  return res.id;
}

export async function updateCustomer(
  _ownerId: string,
  _userEmail: string,
  existing: Customer,
  updates: {
    fullName: string;
    dniCe: string;
    phone: string;
    whatsapp: string;
    email: string;
    address: string;
    preferences: string;
    observations: string;
    status: 'activo' | 'inactivo';
  }
): Promise<void> {
  await apiFetch(`/api/erp/customers/${encodeURIComponent(existing.id)}`, {
    method: 'PUT',
    body: updates,
    notifyChange: true,
  });
}

// ============================================================================
// VENTAS DIRECTAS
// ============================================================================
export async function createSale(
  _ownerId: string,
  _userEmail: string,
  input: {
    saleNumber: string;
    saleDate: string;
    saleDateTime: string;
    customerId: string;
    customerName: string;
    isOccasional: boolean;
    pickupOption?: string;
    pickupNotes?: string;
    isNationalShipping?: boolean;
    shippingDepartment?: string;
    shippingProvince?: string;
    shippingDistrict?: string;
    shippingAddress?: string;
    transportAgency?: string;
    shippingTracking?: string;
    items: SaleItem[];
    paidAmount: number;
    paymentMethod: string;
    observations: string;
    productsById: Map<string, Product>;
    movementCount: number;
  }
): Promise<string> {
  const res = await apiFetch<{ id: string }>('/api/erp/sales', {
    method: 'POST',
    body: {
      saleNumber: input.saleNumber,
      saleDate: input.saleDate,
      saleDateTime: input.saleDateTime,
      customerId: input.customerId,
      customerName: input.customerName,
      isOccasional: input.isOccasional,
      pickupOption: input.pickupOption,
      pickupNotes: input.pickupNotes,
      isNationalShipping: input.isNationalShipping,
      shippingDepartment: input.shippingDepartment,
      shippingProvince: input.shippingProvince,
      shippingDistrict: input.shippingDistrict,
      shippingAddress: input.shippingAddress,
      transportAgency: input.transportAgency,
      shippingTracking: input.shippingTracking,
      items: input.items,
      paidAmount: input.paidAmount,
      paymentMethod: input.paymentMethod,
      observations: input.observations,
    },
    notifyChange: true,
  });
  return res.id;
}

export async function registerSalePayment(
  _ownerId: string,
  _userEmail: string,
  sale: Sale,
  amount: number,
  paymentMethod: string,
  note: string
): Promise<void> {
  await apiFetch(`/api/erp/sales/${encodeURIComponent(sale.id)}/payment`, {
    method: 'POST',
    body: { amount, paymentMethod, note },
    notifyChange: true,
  });
}

export async function updateSaleShipping(
  _ownerId: string,
  _userEmail: string,
  sale: Sale,
  shippingTracking: string,
  transportAgency: string
): Promise<void> {
  await apiFetch(`/api/erp/sales/${encodeURIComponent(sale.id)}/shipping`, {
    method: 'PATCH',
    body: { shippingTracking, transportAgency },
    notifyChange: true,
  });
}

export async function updateSaleCustomer(
  _ownerId: string,
  _userEmail: string,
  sale: Sale,
  input: {
    customerId: string;
    customerName: string;
    isOccasional: boolean;
  }
): Promise<void> {
  await apiFetch(`/api/erp/sales/${encodeURIComponent(sale.id)}/customer`, {
    method: 'PATCH',
    body: input,
    notifyChange: true,
  });
}

export async function annulSale(
  _ownerId: string,
  _userEmail: string,
  sale: Sale,
  reason: string,
  timezone: string,
  _productsById: Map<string, Product>,
  _movementCount: number
): Promise<void> {
  await apiFetch(`/api/erp/sales/${encodeURIComponent(sale.id)}/annul`, {
    method: 'POST',
    body: { reason, timezone },
    notifyChange: true,
  });
}

// ============================================================================
// RESERVAS Y PEDIDOS ANTICIPADOS
// ============================================================================
export async function createReservation(
  _ownerId: string,
  _userEmail: string,
  input: {
    reservationNumber: string;
    createdDate: string;
    customer: Customer;
    pickupOption?: string;
    pickupNotes?: string;
    isNationalShipping?: boolean;
    shippingDepartment?: string;
    shippingProvince?: string;
    shippingDistrict?: string;
    shippingAddress?: string;
    transportAgency?: string;
    shippingTracking?: string;
    items: ReservationItem[];
    advancePaid: number;
    expectedDeliveryDate: string;
    expectedDeliveryTime: string;
    paymentMethod: string;
    confirmImmediately: boolean;
    observations: string;
    productsById: Map<string, Product>;
  }
): Promise<string> {
  const res = await apiFetch<{ id: string }>('/api/erp/reservations', {
    method: 'POST',
    body: {
      reservationNumber: input.reservationNumber,
      createdDate: input.createdDate,
      customerId: input.customer.id,
      pickupOption: input.pickupOption,
      pickupNotes: input.pickupNotes,
      isNationalShipping: input.isNationalShipping,
      shippingDepartment: input.shippingDepartment,
      shippingProvince: input.shippingProvince,
      shippingDistrict: input.shippingDistrict,
      shippingAddress: input.shippingAddress,
      transportAgency: input.transportAgency,
      shippingTracking: input.shippingTracking,
      items: input.items,
      advancePaid: input.advancePaid,
      expectedDeliveryDate: input.expectedDeliveryDate,
      expectedDeliveryTime: input.expectedDeliveryTime,
      paymentMethod: input.paymentMethod,
      confirmImmediately: input.confirmImmediately,
      observations: input.observations,
    },
    notifyChange: true,
  });
  return res.id;
}

export async function confirmReservation(
  _ownerId: string,
  _userEmail: string,
  reservation: Reservation,
  _productsById: Map<string, Product>
): Promise<void> {
  await apiFetch(`/api/erp/reservations/${encodeURIComponent(reservation.id)}/confirm`, {
    method: 'POST',
    body: {},
    notifyChange: true,
  });
}

export async function markReservationReady(
  _ownerId: string,
  _userEmail: string,
  reservation: Reservation
): Promise<void> {
  await apiFetch(`/api/erp/reservations/${encodeURIComponent(reservation.id)}/ready`, {
    method: 'POST',
    body: {},
    notifyChange: true,
  });
}

export async function updateReservationStatus(
  reservation: Reservation,
  deliveryStatus: ReservationDeliveryStatus,
  reason: string,
  timezone?: string
): Promise<void> {
  await apiFetch(`/api/erp/reservations/${encodeURIComponent(reservation.id)}/status`, {
    method: 'PATCH',
    body: { deliveryStatus, reason, timezone },
    notifyChange: true,
  });
}

export async function addReservationPayment(
  _ownerId: string,
  _userEmail: string,
  reservation: Reservation,
  amount: number,
  method: string,
  date: string,
  note: string
): Promise<void> {
  await apiFetch(`/api/erp/reservations/${encodeURIComponent(reservation.id)}/payment`, {
    method: 'POST',
    body: { amount, method, date, note },
    notifyChange: true,
  });
}

export async function updateReservationShipping(
  _ownerId: string,
  _userEmail: string,
  reservation: Reservation,
  shippingTracking: string,
  transportAgency: string
): Promise<void> {
  await apiFetch(`/api/erp/reservations/${encodeURIComponent(reservation.id)}/shipping`, {
    method: 'PATCH',
    body: { shippingTracking, transportAgency },
    notifyChange: true,
  });
}

export async function deliverReservation(
  _ownerId: string,
  _userEmail: string,
  reservation: Reservation,
  deliverQuantitiesByIndex: number[],
  additionalPayment: number,
  paymentMethod: string,
  deliveryDate: string,
  _productsById: Map<string, Product>,
  _movementCount: number,
  deliverLotIdsByIndex?: string[]
): Promise<void> {
  await apiFetch(`/api/erp/reservations/${encodeURIComponent(reservation.id)}/deliver`, {
    method: 'POST',
    body: {
      deliverQuantitiesByIndex,
      additionalPayment,
      paymentMethod,
      deliveryDate,
      deliverLotIdsByIndex,
    },
    notifyChange: true,
  });
}

export async function cancelReservation(
  _ownerId: string,
  _userEmail: string,
  reservation: Reservation,
  reason: string,
  _productsById: Map<string, Product>
): Promise<void> {
  await apiFetch(`/api/erp/reservations/${encodeURIComponent(reservation.id)}/cancel`, {
    method: 'POST',
    body: { reason },
    notifyChange: true,
  });
}

// ============================================================================
// PLANES DE PRODUCCIÓN
// ============================================================================
export async function saveProductionPlans(
  _ownerId: string,
  _userEmail: string,
  plans: Array<{
    planCode: string;
    targetDate: string;
    productId: string;
    productName: string;
    estimatedDemand: number;
    confirmedReservations: number;
    projectedAvailableStock: number;
    safetyStock: number;
    recommendedQty: number;
    plannedQty: number;
    confidenceLevel: 'alta' | 'media' | 'baja';
    notes: string;
  }>
): Promise<void> {
  await apiFetch('/api/erp/production-plans', {
    method: 'POST',
    body: { plans },
    notifyChange: true,
  });
}

export async function updateProductionPlanStatus(
  _ownerId: string,
  _userEmail: string,
  plan: ProductionPlan,
  status: 'completado' | 'cancelado'
): Promise<void> {
  await apiFetch(`/api/erp/production-plans/${encodeURIComponent(plan.id)}/status`, {
    method: 'PATCH',
    body: { status },
    notifyChange: true,
  });
}
