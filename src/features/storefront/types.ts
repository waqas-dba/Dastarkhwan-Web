import type { StorefrontConfig } from "@/features/storefront-theme/theme";

/** Public storefront DTOs (backend acc5d24). JSON is camelCase and enums
 *  serialize as NUMBERS. Public menu DTOs carry NO Guids — items, variants and
 *  modifiers are addressed by their orderCode only. Fields the UI only reads
 *  defensively are optional. */

export interface PublicAddress {
  country?: string | null;
  province?: string | null;
  district?: string | null;
  city?: string | null;
  locality?: string | null;
  building?: string | null;
  street?: string | null;
  landmark?: string | null;
  postalCode?: string | null;
}

export interface PublicTimeInterval {
  opensAt?: string | null;
  closesAt?: string | null;
}

export interface PublicAvailability {
  isOpen: boolean;
  todayIntervals?: PublicTimeInterval[];
  nextOpeningUtc?: string | null;
  nextClosingUtc?: string | null;
}

export interface PublicChannels {
  dineIn: boolean;
  takeaway: boolean;
  whatsAppOrdering: boolean;
  delivery: boolean;
}

export interface PublicPaymentMethods {
  cashAtCounter: boolean;
  cashOnDelivery: boolean;
  manualTransfer: boolean;
}

export interface PublicBranch {
  name: string;
  code: string;
  isMain?: boolean;
  address?: PublicAddress | null;
  latitude?: number | null;
  longitude?: number | null;
  phone?: string | null;
  whatsAppNumber?: string | null;
  availability?: PublicAvailability | null;
  channels?: PublicChannels | null;
  deliveryFeeAmount?: number | null;
  deliveryRadiusKm?: number | null;
  /** Accepted payment methods (D-146B); absent on older backends. */
  paymentMethods?: PublicPaymentMethods | null;
  /** B9 delivery service-area shape: "radius" | "polygon"; the ring is
   *  projected only in polygon mode, as {latitude, longitude} points. */
  deliveryAreaType?: string | null;
  deliveryPolygon?: { latitude: number; longitude: number }[] | null;
}

export interface StoreProfile {
  slug: string;
  name: string;
  businessType?: string | number | null;
  descriptionShort?: string | null;
  descriptionFull?: string | null;
  logoUrl?: string | null;
  coverUrl?: string | null;
  phone?: string | null;
  whatsAppNumber?: string | null;
  websiteUrl?: string | null;
  digitalMenuEnabled: boolean;
  branches: PublicBranch[];
  taxRatePercent?: number | null;
  /** Service-charge rate Orders applies to every order type; projected
   *  on the tax precedent so checkout can estimate the real total. */
  serviceChargeRatePercent?: number | null;
  /** Published storefront theme config (Phase 8), or null/absent for the
   *  standard look. Read defensively via sanitizeConfig before use. */
  theme?: StorefrontConfig | null;
}

export interface PublicMenuModifier {
  name: string;
  nameUrdu?: string | null;
  priceDelta: number;
  orderCode: string;
}

export interface PublicMenuModifierGroup {
  name: string;
  nameUrdu?: string | null;
  isRequired: boolean;
  minSelections: number;
  maxSelections: number;
  modifiers: PublicMenuModifier[];
}

export interface PublicMenuVariant {
  name: string;
  nameUrdu?: string | null;
  price: number;
  orderCode: string;
}

export interface PublicMenuItem {
  name: string;
  nameUrdu?: string | null;
  description?: string | null;
  descriptionUrdu?: string | null;
  imageUrl?: string | null;
  /** Base leg (branch ?? item ?? product), nullable for variant-only
   *  pricing. Composition uses this leg; labels use displayPrice.
   *  Old payloads omit displayPrice and price IS the display price. */
  price?: number | null;
  /** From-price incl. cheapest required extras (label only). */
  displayPrice?: number | null;
  currency?: string | null;
  variants: PublicMenuVariant[];
  modifierGroups: PublicMenuModifierGroup[];
  orderCode: string;
  /** Defensive only: today's backend omits sold-out items from the public
   *  menu entirely (no such field). If it ever sends them, `false` renders
   *  the row greyed as "Finished" instead of hiding it. */
  isAvailable?: boolean;
}

export interface PublicMenuSection {
  /** Null for the leading unsectioned-items group (backend contract). */
  name: string | null;
  nameUrdu?: string | null;
  items: PublicMenuItem[];
}

export interface PublicMenu {
  storeName?: string | null;
  branchCode?: string | null;
  branchName?: string | null;
  publishedAtUtc?: string | null;
  publishedVersion?: number | null;
  sections: PublicMenuSection[];
}

/** One line of a public order. The Guid fields exist only because the backend
 *  contract carries them — public callers always send the empty Guid / null
 *  and identify everything by orderCode instead. */
export interface PublicOrderLineRequest {
  menuItemId: string;
  variantId: null;
  modifierIds: string[];
  quantity: number;
  notes?: string | null;
  orderCode: string;
  variantOrderCode?: string | null;
  modifierOrderCodes: string[];
}

export interface PublicOrderRequest {
  lines: PublicOrderLineRequest[];
  customerName: string;
  customerPhone: string;
  /** ORDER_TYPE number: Takeaway=0, WalkIn=1, Delivery=2, DineIn=3. */
  orderType: number;
  idempotencyKey: string;
  expectedTotal: number;
  deliveryAddress?: string | null;
  deliveryInstructions?: string | null;
  notes?: string | null;
  deliveryLatitude?: number | null;
  deliveryLongitude?: number | null;
  /** PAYMENT_INTENT number or null: CashAtCounter=0, CashOnDelivery=1, ManualTransfer=2. */
  paymentIntent: number | null;
}

export interface PublicOrderPlaced {
  orderNumber: string;
  status: number | string;
}

export interface PublicOrderStatus {
  orderNumber: string;
  status: number | string;
  paymentStatus: number | string;
  fulfillmentStatus: number | string;
  total: number;
  currency?: string | null;
  createdAtUtc?: string | null;
}

export interface PublicReceiptModifier {
  modifierName: string;
  priceDelta: number;
}

export interface PublicReceiptItem {
  productName: string;
  productNameUrdu?: string | null;
  variantName?: string | null;
  notes?: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  modifiers?: PublicReceiptModifier[];
}

export interface PublicReceipt {
  orderNumber: string;
  branchName?: string | null;
  /** B9 stable public branch identity (match by code, never name). */
  branchCode?: string | null;
  storeName?: string | null;
  items: PublicReceiptItem[];
  subtotal: number;
  discountAmount?: number | null;
  taxRatePercent?: number | null;
  taxAmount?: number | null;
  serviceChargeRatePercent?: number | null;
  serviceChargeAmount?: number | null;
  deliveryCharge?: number | null;
  total: number;
  currency?: string | null;
  createdAtUtc?: string | null;
  customerName?: string | null;
  orderType?: number | string | null;
  paymentStatus?: number | string | null;
  status?: number | string | null;
  amountPaid?: number | null;
  outstandingAmount?: number | null;
  amountRefunded?: number | null;
  paymentIntent?: number | string | null;
}

/** Table QR context — read defensively; the resolver is oracle-free and any
 *  failure means "ask the waiter". */
export interface TableContext {
  storeSlug?: string | null;
  slug?: string | null;
  storeName?: string | null;
  branchName?: string | null;
  branchCode?: string | null;
  tableName?: string | null;
  sectionName?: string | null;
  /** B9 validate truth: live session state + applicable rates/fees. */
  sessionStatus?: string | null;
  hasOpenSession?: boolean;
  taxRatePercent?: number | null;
  serviceChargeRatePercent?: number | null;
  deliveryFeeAmount?: number | null;
}

export interface TableBillOrder {
  orderNumber: string;
  status: number | string;
  paymentStatus?: number | string | null;
  subtotal?: number | null;
  discountAmount?: number | null;
  taxAmount?: number | null;
  serviceChargeAmount?: number | null;
  total: number;
  amountPaid?: number | null;
  amountRefunded?: number | null;
}

/** Public running bill for the table's live session
 *  (PublicTableSessionBillDto). Money breakouts mirror the staff bill so
 *  the guest total foots, service charge included. */
export interface TableBill {
  status?: number | string | null;
  orders: TableBillOrder[];
  subtotal?: number | null;
  discountAmount?: number | null;
  taxAmount?: number | null;
  serviceChargeAmount?: number | null;
  deliveryCharge?: number | null;
  grandTotal?: number | null;
  total?: number | null;
  amountPaid?: number | null;
  amountRefunded?: number | null;
  outstandingAmount?: number | null;
  currency?: string | null;
}
