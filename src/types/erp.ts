export interface ErpTimestamp {
  millis?: number;
  toMillis: () => number;
  toDate: () => Date;
}

export type CurrencyCode = 'PEN' | 'USD' | 'EUR';

export type NavModule =
  | 'dashboard'
  | 'produccion'
  | 'inventario'
  | 'ventas'
  | 'reservas'
  | 'clientes'
  | 'productos'
  | 'costos'
  | 'prediccion'
  | 'reportes'
  | 'auditoria'
  | 'configuracion';

export type ErpRole = 'administrador' | 'produccion' | 'caja' | 'panadero';

export function isProductionRole(role: ErpRole): boolean {
  return role === 'produccion' || role === 'panadero';
}

export const ROLE_LABELS: Record<ErpRole, string> = {
  administrador: 'Administrador',
  produccion: 'Producción',
  panadero: 'Producción',
  caja: 'Caja',
};

export const ROLE_ALLOWED_MODULES: Record<ErpRole, NavModule[]> = {
  administrador: [
    'dashboard',
    'produccion',
    'inventario',
    'ventas',
    'reservas',
    'clientes',
    'productos',
    'costos',
    'prediccion',
    'reportes',
    'auditoria',
    'configuracion',
  ],
  produccion: ['dashboard', 'produccion', 'inventario', 'productos', 'prediccion'],
  panadero: ['dashboard', 'produccion', 'inventario', 'productos', 'prediccion'],
  caja: ['dashboard', 'ventas', 'reservas', 'clientes', 'inventario', 'productos'],
};

export interface WorkspaceMember {
  id: string;
  ownerId: string;
  email: string;
  username?: string;
  displayName: string;
  role: ErpRole;
  active: boolean;
  uid: string;
  createdAt?: ErpTimestamp;
  updatedAt?: ErpTimestamp;
}

export interface ErpUser {
  id: string;
  username: string;
  email: string;
  displayName: string;
  role: ErpRole;
  active: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface SegmentationConfig {
  frequentMinPurchases: number;
  vipMinSpent: number;
  inactiveDays: number;
}

export const DEFAULT_PICKUP_OPTIONS = [
  'Recojo Chosica',
  'Recojo Instituto Italiano',
  'Shalom',
  'Olva',
] as const;

export interface BusinessSettings {
  id: string;
  ownerId: string;
  businessName: string;
  currency: CurrencyCode;
  timezone: string;
  safetyStockDefault: number;
  lotExpirationDays?: number;
  paymentMethods: string[];
  pickupOptions?: string[];
  segmentationConfig: SegmentationConfig;
  createdAt?: ErpTimestamp;
  updatedAt?: ErpTimestamp;
}

export interface VolumePriceTier {
  minQty: number;
  unitPrice: number;
}

export interface Product {
  id: string;
  ownerId: string;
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
  createdAt?: ErpTimestamp;
  updatedAt?: ErpTimestamp;
}

export interface PriceHistory {
  id: string;
  ownerId: string;
  productId: string;
  productName: string;
  previousPrice: number;
  newPrice: number;
  previousCost: number;
  newCost: number;
  reason: string;
  changedBy: string;
  createdAt?: ErpTimestamp;
}

export interface SpecialPrice {
  id: string;
  ownerId: string;
  productId: string;
  productName: string;
  customerId: string;
  customerName: string;
  specialPrice: number;
  notes: string;
  active: boolean;
  createdAt?: ErpTimestamp;
  updatedAt?: ErpTimestamp;
}

export type LotStatus = 'disponible' | 'stock_bajo' | 'agotado' | 'anulado';

export interface Lot {
  id: string;
  ownerId: string;
  lotCode: string;
  productId: string;
  productName: string;
  variant: string;
  productionDate: string; // YYYY-MM-DD
  physicalStock: number;
  committedStock: number;
  availableStock: number;
  unitCost: number;
  location: string;
  status: LotStatus;
  createdAt?: ErpTimestamp;
  updatedAt?: ErpTimestamp;
}

export interface CostBreakdown {
  ingredients: number;
  packaging: number;
  labor: number;
  other: number;
}

export interface Production {
  id: string;
  ownerId: string;
  productionCode: string;
  producedAt: string;
  productionDate: string; // YYYY-MM-DD
  productId: string;
  productName: string;
  variant: string;
  quantityProduced: number;
  weightGrams: number;
  lotId: string;
  lotCode: string;
  costBreakdown: CostBreakdown;
  totalCost: number;
  unitCost: number;
  hasCostData: boolean;
  responsible: string;
  observations: string;
  status: 'confirmada' | 'anulada';
  createdAt?: ErpTimestamp;
  updatedAt?: ErpTimestamp;
}

export type MovementType =
  | 'entrada_produccion'
  | 'salida_venta'
  | 'salida_reserva'
  | 'ajuste_positivo'
  | 'ajuste_negativo'
  | 'devolucion'
  | 'merma'
  | 'producto_danado'
  | 'anulacion';

export interface InventoryMovement {
  id: string;
  ownerId: string;
  movementCode: string;
  movementDate: string;
  productId: string;
  productName: string;
  lotId: string;
  lotCode: string;
  type: MovementType;
  quantity: number;
  stockBefore: number;
  stockAfter: number;
  committedBefore: number;
  committedAfter: number;
  reason: string;
  referenceType: 'produccion' | 'venta' | 'reserva' | 'ajuste' | 'sistema';
  referenceId: string;
  referenceCode: string;
  responsibleUser: string;
  observations: string;
  createdAt?: ErpTimestamp;
}

export interface Customer {
  id: string;
  ownerId: string;
  customerCode: string;
  fullName: string;
  dniCe: string;
  phone: string;
  whatsapp: string;
  email: string;
  address: string;
  preferences: string;
  observations: string;
  status: 'activo' | 'inactivo';
  registeredDate: string;
  createdAt?: ErpTimestamp;
  updatedAt?: ErpTimestamp;
}

export interface SaleItem {
  productId: string;
  productName: string;
  variant: string;
  lotId: string;
  lotCode: string;
  quantity: number;
  unitPrice: number;
  unitCost: number;
  discount: number;
  subtotal: number;
}

export interface Sale {
  id: string;
  ownerId: string;
  saleNumber: string;
  saleDate: string; // YYYY-MM-DD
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
  subtotal: number;
  discountTotal: number;
  total: number;
  estimatedCostTotal: number;
  hasCompleteCost: boolean;
  paidAmount: number;
  pendingDebt: number;
  paymentMethod: string;
  paymentStatus: 'pagado' | 'parcial' | 'pendiente';
  status: 'confirmada' | 'anulada';
  observations: string;
  createdAt?: ErpTimestamp;
  updatedAt?: ErpTimestamp;
}

export interface ReservationItem {
  productId: string;
  productName: string;
  variant: string;
  lotId: string;
  lotCode: string;
  quantity: number;
  deliveredQuantity: number;
  agreedUnitPrice: number;
  unitCost: number;
  subtotal: number;
}

export interface ReservationPayment {
  id: string;
  date: string;
  amount: number;
  method: string;
  note: string;
}

export type ReservationDeliveryStatus =
  | 'pendiente'
  | 'confirmada'
  | 'lista'
  | 'entrega_parcial'
  | 'entregada'
  | 'cancelada';

export type ReservationPaymentStatus = 'pendiente' | 'parcial' | 'pagada';

export interface Reservation {
  id: string;
  ownerId: string;
  reservationNumber: string;
  createdDate: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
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
  total: number;
  advancePaid: number;
  balancePending: number;
  expectedDeliveryDate: string;
  expectedDeliveryTime: string;
  actualDeliveryDate: string;
  paymentMethod: string;
  paymentStatus: ReservationPaymentStatus;
  deliveryStatus: ReservationDeliveryStatus;
  stockCommitted: boolean;
  payments: ReservationPayment[];
  observations: string;
  createdAt?: ErpTimestamp;
  updatedAt?: ErpTimestamp;
}

export interface ProductionPlan {
  id: string;
  ownerId: string;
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
  status: 'borrador' | 'aprobado' | 'completado' | 'cancelado';
  notes: string;
  createdAt?: ErpTimestamp;
  updatedAt?: ErpTimestamp;
}

export interface AuditLog {
  id: string;
  ownerId: string;
  module: string;
  action: string;
  description: string;
  referenceCode: string;
  userEmail: string;
  createdAt?: ErpTimestamp;
}

export interface PrintableDocumentData {
  kind: 'venta' | 'reserva';
  code: string;
  dateStr: string;
  customerName: string;
  customerPhone?: string;
  customerAddress?: string;
  customerDniCe?: string;
  shippingSummary?: string;
  paymentMethod: string;
  paymentStatus: string;
  deliveryInfo?: string;
  items: {
    name: string;
    lotCode: string;
    qty: number;
    unitPrice: number;
    discount: number;
    subtotal: number;
  }[];
  subtotal: number;
  discountTotal: number;
  total: number;
  paidAmount: number;
  pendingBalance: number;
  observations: string;
}
