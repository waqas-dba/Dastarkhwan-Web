import type { StorefrontConfig } from "@/features/storefront-theme/theme";

/** Public storefront DTOs (Q-17: re-verified against current backend). JSON is camelCase and enums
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

export interface PublicWeeklyHoursDay {
  /** .NET DayOfWeek number: 1=Monday … 6=Saturday, 0=Sunday. */
  day: number;
  /** Closed days are explicit: isClosed true with intervals []. */
  isClosed: boolean;
  /** Branch-local wall times ("09:00:00"); closesAt < opensAt = overnight. */
  intervals: PublicTimeInterval[];
}

/** Weekly opening hours on every public branch (BE contract 2026-12-13):
 *  days is exactly 7, Monday first. Regular week only — special-date
 *  overrides are not projected; availability stays the authority for today. */
export interface PublicWeeklyHours {
  /** Branch's stored IANA zone; used to mark "today", never shown as jargon. */
  timezone: string;
  days: PublicWeeklyHoursDay[];
}

export interface PublicAvailability {
  isOpen: boolean;
  /** Today's EFFECTIVE intervals (special-date override applied),
   *  branch-local wall times. Empty + isOpen = serving last night's
   *  overnight stint (openFromPreviousDay), not closed. */
  todayIntervals?: PublicTimeInterval[];
  nextOpeningUtc?: string | null;
  nextClosingUtc?: string | null;
  /** Manual pause (OB-14): the shop paused orders for a while.
   *  pausedUntilUtc is when orders resume (null = no stated time). */
  isPaused?: boolean;
  pausedUntilUtc?: string | null;
  /** E-10: a special-date override governs today (closed marker or
   *  replacement hours). The operator's reason is never projected. */
  todayHasSpecialHours?: boolean;
  /** E-10: open on yesterday's overnight interval past midnight. */
  openFromPreviousDay?: boolean;
  /** E-10: the live interval while open (yesterday's when spilling). */
  currentInterval?: PublicTimeInterval | null;
  /** E-10: next special date after today (holiday tomorrow visible
   *  before it bites). Operator reason is never projected. */
  upcomingSpecial?: {
    date: string;
    isClosed: boolean;
    intervals: PublicTimeInterval[];
  } | null;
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
  // No manualTransfer: COD/cash only, no online or bank-transfer payment
  // is offered anywhere (the field was unread phantom contract).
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
  email?: string | null;
  availability?: PublicAvailability | null;
  /** Always populated by the current BE; optional only so older backends
   *  degrade to today-only hours instead of breaking. */
  weeklyHours?: PublicWeeklyHours | null;
  channels?: PublicChannels | null;
  /** Q-02 (D-171): WhatsApp handoff for a PLACED order — entitled
   *  (ordering.whatsapp) + branch configured, without the open leg
   *  channels.whatsAppOrdering carries. Absent = older backend:
   *  unknown, attempt and let the server decide. */
  whatsAppHandoffEnabled?: boolean | null;
  deliveryFeeAmount?: number | null;
  deliveryRadiusKm?: number | null;
  /** Accepted payment methods (D-146B); absent on older backends. */
  paymentMethods?: PublicPaymentMethods | null;
  /** B9 delivery service-area shape: "radius" | "polygon"; the ring is
   *  projected only in polygon mode. ONE polygon wire shape everywhere
   *  (E-05): [lat, lng] pairs — the backend GeoPointDto converter pins
   *  it; there is no {latitude, longitude} object form on the wire. */
  deliveryAreaType?: string | null;
  deliveryPolygon?: [number, number][] | null;
  /** Active delivery areas (zones): inside ANY one = served. Polygon
   *  rings arrive as [lat, lng] pairs. Null = no areas saved (legacy
   *  fields decide; no legacy area = delivery unavailable, fail
   *  closed); empty = areas saved but all off (fail closed — never
   *  resurrect the legacy fields). Absent = older/partial payload:
   *  unknown, do not infer. */
  deliveryZones?: {
    name: string;
    shapeType: string;
    polygon?: [number, number][] | null;
    radiusKm?: number | null;
  }[] | null;
}

export interface StoreProfile {
  slug: string;
  name: string;
  businessType?: string | number | null;
  descriptionShort?: string | null;
  descriptionFull?: string | null;
  logoUrl?: string | null;
  coverUrl?: string | null;
  /** Cover visibility (branding, immediate/ungated); absent = show. */
  showCover?: boolean | null;
  phone?: string | null;
  whatsAppNumber?: string | null;
  /** Shop email, shown on Contact/footer only when configured. */
  email?: string | null;
  websiteUrl?: string | null;
  /** Social links (domain-validated server-side), footer/contact only,
   *  shown only when configured. */
  facebookUrl?: string | null;
  instagramUrl?: string | null;
  tiktokUrl?: string | null;
  youtubeUrl?: string | null;
  /** Message for customers: server projects it only while enabled and
   *  unexpired. enabled/ends are tolerated defensively if present. */
  announcementText?: string | null;
  announcementEnabled?: boolean | null;
  announcementEndsAtUtc?: string | null;
  hasPublishedPrivacyPolicy?: boolean;
  hasPublishedOrderingTerms?: boolean;
  digitalMenuEnabled: boolean;
  branches: PublicBranch[];
  taxRatePercent?: number | null;
  /** Service-charge rate Orders applies to every order type; projected
   *  on the tax precedent so checkout can estimate the real total. */
  serviceChargeRatePercent?: number | null;
  /** Q-16 (L10-10): store currency projected on the public profile
   *  (still PKR-only) so prices are statable before a menu exists. */
  currency?: string | null;
  /** Published storefront theme config (Phase 8), or null/absent for the
   *  standard look. Read defensively via sanitizeConfig before use. */
  theme?: StorefrontConfig | null;
}

export interface PublicMenuModifier {
  name: string;
  priceDelta: number;
  orderCode: string;
}

export interface PublicMenuModifierGroup {
  name: string;
  isRequired: boolean;
  minSelections: number;
  maxSelections: number;
  modifiers: PublicMenuModifier[];
}

export interface PublicMenuVariant {
  name: string;
  /** Discounted price when a product discount is on (what customers pay). */
  price: number;
  /** Undiscounted size price; struck through when above price. */
  originalPrice?: number | null;
  orderCode: string;
}

export interface PublicDealComponent {
  name: string;
  quantity: number;
}

export interface PublicMenuItem {
  name: string;
  description?: string | null;
  imageUrl?: string | null;
  /** Base leg (branch ?? item ?? product), nullable for variant-only
   *  pricing. Composition uses this leg; labels use displayPrice.
   *  Old payloads omit displayPrice and price IS the display price. */
  price?: number | null;
  /** From-price incl. cheapest required extras (label only).
   *  Already discounted when a product discount is on — never apply
   *  the discount again on the client. */
  displayPrice?: number | null;
  /** Undiscounted base leg (before discount), when discounted. */
  originalPrice?: number | null;
  /** Undiscounted from-price incl. mandatory extras; struck through
   *  on cards when above displayPrice. */
  originalDisplayPrice?: number | null;
  discountEnabled?: boolean;
  discountType?: "Percentage" | "FixedAmount" | null;
  discountValue?: number | null;
  /** Deal (bundle): price/displayPrice is the deal price (already
   *  discounted when a discount is on — never discount again here).
   *  savingsAmount is the backend's real saving, only when positive. */
  isDeal?: boolean;
  components?: PublicDealComponent[] | null;
  savingsAmount?: number | null;
  currency?: string | null;
  variants: PublicMenuVariant[];
  modifierGroups: PublicMenuModifierGroup[];
  orderCode: string;
  /** BE availability flag, always present: false = sold out (shown greyed,
   *  never addable; its orderCode is an x-marked display identity, never
   *  put in a cart). Kept optional defensively — absent/null on older
   *  payloads = orderable. Channel/branch-off/no-price items are still
   *  omitted server-side. */
  isAvailable?: boolean | null;
}

export interface PublicMenuSection {
  /** Null for the leading unsectioned-items group (backend contract). */
  name: string | null;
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
  /** Affirmative checkout consent; backend resolves and snapshots the current terms version. */
  acceptOrderingTerms?: boolean;
  acceptedTermsContentSha256?: string | null;
}

export interface PublicOrderPlaced {
  orderNumber: string;
  status: number | string;
  /** S-01 (L4-01): the per-order public access token, disclosed once
   *  in this placement response (only its hash is stored server-side).
   *  Required with the phone for status / receipt / cancel /
   *  WhatsApp-link; carried in the order link's fragment, never in a
   *  URL path/query. Null/absent only from a pre-S-01 backend. */
  accessToken?: string | null;
}

export interface PublicOrderStatus {
  orderNumber: string;
  status: number | string;
  paymentStatus: number | string;
  fulfillmentStatus: number | string;
  total: number;
  currency?: string | null;
  createdAtUtc?: string | null;
  /** E-07 additive: order type + cancellation/rejection reason. */
  orderType?: number | string | null;
  statusReason?: string | null;
}

export interface PublicReceiptModifier {
  modifierName: string;
  priceDelta: number;
}

export interface PublicReceiptItem {
  productName: string;
  variantName?: string | null;
  /** Present only if the backend projects deal contents on the receipt. */
  isDeal?: boolean;
  components?: PublicDealComponent[] | null;
  /** Q-03: price history AS SOLD, snapshotted at placement.
   *  savingsAmount is per unit; absent/null on older orders —
   *  show nothing, never recompute from the live menu. */
  savingsAmount?: number | null;
  originalUnitPrice?: number | null;
  discountType?: number | string | null;
  discountValue?: number | null;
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
  /** Appended by the backend (Phase 2): the customer's own delivery
   *  details on their phone-and-token-verified receipt — the same facts the
   *  WhatsApp message carries. */
  deliveryAddress?: string | null;
  deliveryInstructions?: string | null;
  notes?: string | null;
  orderType?: number | string | null;
  paymentStatus?: number | string | null;
  status?: number | string | null;
  amountPaid?: number | null;
  outstandingAmount?: number | null;
  amountRefunded?: number | null;
  paymentIntent?: number | string | null;
  /** E-07 additive: dine-in table name + cancellation/rejection reason. */
  tableName?: string | null;
  statusReason?: string | null;
}

/** Dine-in location verification for this branch, appended to the QR
 *  validate response. `qr_only` (the default) never asks the guest for
 *  location; `check` asks once at send but the order still goes
 *  through without it; `strict` refuses the order without a location
 *  inside the verification area. The area itself (centre/polygon) is
 *  never projected to guests — only what the send flow needs. */
export type DineInVerificationPolicy = "qr_only" | "check" | "strict";
export type DineInVerificationAreaMode = "disabled" | "radius" | "polygon";

export interface TableVerification {
  policy: DineInVerificationPolicy;
  areaMode: DineInVerificationAreaMode;
  maxAccuracyMeters: number;
}

/** How table ordering starts at this branch (E-01): scan_and_order
 *  (default — the QR scan opens the table, order straight away) or
 *  waiter_activation (staff open the table first). */
export type DineInActivationMode = "scan_and_order" | "waiter_activation";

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
  /** Absent on older backends = QR only, never ask for location. */
  verification?: TableVerification | null;
  /** E-01. Absent on older backends = waiter activation (the old
   *  staff-first behaviour those backends actually enforce). */
  activationMode?: DineInActivationMode | null;
  /** E-09 guest-safe availability for this table's branch. Absent on
   *  older backends = unknown, never inferred. */
  isOpen?: boolean | null;
  nextOpeningUtc?: string | null;
  /** Branch IANA zone the opening time is read in. */
  timezone?: string | null;
  /** Composed dine-in verdict (legs collapsed server-side). */
  dineInAvailable?: boolean | null;
  /** This table's ordering is paused by staff: menu still shows,
   *  "Ordering paused, ask waiter", cart preserved, sending blocked
   *  until Resume (same QR). Absent on older backends = not paused. */
  orderingPaused?: boolean;
  /** Table/QR terms consent: the shop's published Ordering Terms
   *  state at validate time. Absent on older backends = nothing
   *  published (no consent block, order sends false/null). The
   *  version/hash identify exactly what the guest must agree to;
   *  a hash change on a later validate poll resets consent. */
  hasPublishedOrderingTerms?: boolean;
  orderingTermsVersion?: number | null;
  orderingTermsContentSha256?: string | null;
  /** Published Privacy Policy exists (link only then — checkout
   *  parity); absent/false = plain not-published words. */
  hasPublishedPrivacyPolicy?: boolean;
}

/** One published customer policy read by QR token alone
 *  (POST /qr/table/policy) — the store may not be public, so the
 *  slug policy route cannot be used from the table page. */
export interface TablePolicy {
  kind: "terms" | "privacy";
  version: number;
  content: string;
  contentSha256: string;
  publishedAtUtc: string;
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
  /** E-08: this round's lines as sold (id-free receipt projection —
   *  names, variant, quantity, unit/line price, modifiers, deal
   *  composition). Absent on older backends = totals-only round. */
  items?: PublicReceiptItem[] | null;
  /** E-08: this round's still-to-pay (0 on a cancelled/rejected round). */
  outstandingAmount?: number | null;
  /** E-08: when this round was submitted. */
  createdAtUtc?: string | null;
}

/** Public running bill for the table's session
 *  (PublicTableSessionBillDto). Money breakouts mirror the staff bill so
 *  the guest total foots, service charge included; every figure is the
 *  backend's frozen-snapshot sum — the UI never recomputes a total.
 *  E-08: after staff close/cancel the sitting, the same read returns
 *  the read-only FINAL bill (isFinal) for a bounded window. */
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
  isFinal?: boolean | null;
  closedAtUtc?: string | null;
}
