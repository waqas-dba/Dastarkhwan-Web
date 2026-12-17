import { Suspense, lazy, useMemo, useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Minus, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { SkeletonPage } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, EmptyState, problemMessage } from "@/components/shared";
import { pkr } from "@/lib/format";
import { newIdempotencyKey } from "@/lib/idempotency";
import { usePermissions } from "@/lib/auth/useSession";
import { useBranch } from "@/lib/branch/BranchContext";
import { storeApi } from "@/features/store-admin/api";
import { catalogApi, staffMenuItems, type MenuItemDto } from "@/features/catalog/api";
import { ApiProblem } from "@/lib/api/problem";
import { ordersApi } from "./api";
import { StaffLineDialog, staffLineKey, type StaffLine } from "./StaffLineDialog";
import { discountProblem, discountedPreview, isPakistaniMobile, itemEligible } from "./model";
import { deliveryApi } from "@/features/delivery/api";
import { canReadDeliverySettings, deliveryAreaUnavailable, deliveryPinRequired } from "@/features/delivery/model";
import { qk } from "@/lib/api/queryKeys";

// Leaflet map (free/OpenStreetMap), loaded only when a delivery pin is needed.
const MapPicker = lazy(() =>
  import("@/components/shared/MapPicker").then((m) => ({ default: m.MapPicker })),
);

/**
 * Staff order entry (counter / phone / WhatsApp). Saving needs
 * orders.create — the only permission the backend enforces here (B2:
 * sales.create is enforced by no endpoint and must not open this page).
 * B7: food comes from the staff PUBLISHED menu for the chosen branch
 * (GET /catalog/published-menu — orders.create alone may read it), so
 * prices/availability shown are the branch-resolved published legs the
 * SERVER prices from; its total is still the only one that counts.
 */
export default function NewOrderPage() {
  const navigate = useNavigate();
  const { can } = usePermissions();
  const branchCtx = useBranch();
  const canCreate = can(PERM.ordersCreate);
  // Branch list enforces store.view; the published menu (B7) accepts
  // orders.create itself, so no catalog.view is needed here any more.
  const canReadStore = can(PERM.storeView);
  const branches = useQuery({
    queryKey: ["store", "branches"],
    queryFn: storeApi.listBranches,
    enabled: canCreate && canReadStore,
  });
  const store = useQuery({
    queryKey: ["store"],
    queryFn: storeApi.getStore,
    enabled: canCreate && canReadStore,
  });
  const [branchId, setBranchId] = useState("");
  const [channel, setChannel] = useState("1"); // Staff
  const [orderType, setOrderType] = useState("0"); // Takeaway
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [deliveryInstructions, setDeliveryInstructions] = useState("");
  const [pin, setPin] = useState<{ latitude: number | null; longitude: number | null }>({ latitude: null, longitude: null });
  const [notes, setNotes] = useState("");
  const [discountType, setDiscountType] = useState("0");
  const [discountValue, setDiscountValue] = useState("");
  const [discountReason, setDiscountReason] = useState("");
  const [paymentIntent, setPaymentIntent] = useState("");
  const [search, setSearch] = useState("");
  const [lines, setLines] = useState<StaffLine[]>([]);
  const [picking, setPicking] = useState<MenuItemDto | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const idemKey = useRef<string>(newIdempotencyKey());
  const failedPayload = useRef<string | null>(null);

  const branchOptions = branchCtx.isBranchOnly
    ? (branches.data?.items ?? []).filter((b) =>
        branchCtx.branches.some((x) => x.branchId === b.id),
      )
    : (branches.data?.items ?? []);
  const branch =
    branchOptions.find((b) => b.id === branchId) ??
    branchOptions.find((b) => b.id === branchCtx.selectedBranchId) ??
    branchOptions[0];
  const menu = useQuery({
    queryKey: ["catalog", "published-menu", branch?.id ?? ""],
    queryFn: () => catalogApi.getPublishedMenu(branch!.id),
    enabled: canCreate && !!branch,
    retry: false,
  });
  // Delivery on/off, fee and pin-required come from the Delivery module
  // now. Reading them is anyOf(store.manage, orders.view), so order
  // staff without store.manage still get the hints (M2); staff with
  // neither simply do not — the server still checks at save and its
  // refusal is shown plainly. Cached per branch.
  const deliverySettings = useQuery({
    queryKey: qk.deliverySettings(branch?.id ?? ""),
    queryFn: () => deliveryApi.getSettings(branch!.id),
    enabled: canCreate && !!branch && canReadDeliverySettings(can),
    retry: false,
    staleTime: 60_000,
  });
  const deliveryCheck = useQuery({
    queryKey: ["delivery", "check", branch?.id ?? "", pin.latitude, pin.longitude],
    queryFn: () => deliveryApi.check(branch!.id, pin.latitude, pin.longitude),
    enabled:
      canCreate && !!branch && orderType === "2" && can(PERM.ordersView) &&
      pin.latitude != null && pin.longitude != null,
    retry: false,
    staleTime: 30_000,
  });
  const deliveryOutOfArea =
    deliveryCheck.data != null && !deliveryCheck.data.isAvailable;
  const menuNotPublished =
    menu.error instanceof ApiProblem && menu.error.code === "catalog.menu_not_published";
  const allItems: MenuItemDto[] = useMemo(
    () => (menu.data ? staffMenuItems(menu.data) : []),
    [menu.data],
  );
  const visibleItems = allItems.filter(
    (i) =>
      i.isAvailable &&
      i.productIsActive &&
      itemEligible(i, channel, orderType) &&
      i.productName.toLowerCase().includes(search.toLowerCase()),
  );
  const subtotalPreview = lines.reduce((sum, l) => sum + (l.unitPrice ?? 0) * l.quantity, 0);
  const totalPreview = discountedPreview(subtotalPreview, discountType, discountValue);
  const isDelivery = orderType === "2";
  const deliveryOff = deliverySettings.data != null && !deliverySettings.data.enabled;
  // E-03/E-04: COD off or no live area = delivery cannot be taken,
  // said before staff compose an order the server will refuse.
  const deliveryNoArea = deliveryAreaUnavailable(deliverySettings.data);
  const deliveryCodOff = !!branch && !branch.cashOnDeliveryEnabled;
  const deliveryUnavailable = deliveryOff || deliveryNoArea || deliveryCodOff;
  const branchHasDeliveryArea = deliveryPinRequired(deliverySettings.data);
  const pinMissing = isDelivery && branchHasDeliveryArea && (pin.latitude == null || pin.longitude == null);
  const discProblem = can(PERM.ordersDiscount)
    ? discountProblem(discountType, discountValue, discountReason, subtotalPreview)
    : null;
  const phoneProblem =
    customerPhone.trim() && !isPakistaniMobile(customerPhone)
      ? "Write a Pakistani mobile number, like 0300 1234567."
      : null;

  const intentOptions = [
    ...(branch?.cashAtCounterEnabled && !isDelivery ? [{ value: "0", label: "Cash at the counter" }] : []),
    ...(branch?.cashOnDeliveryEnabled && isDelivery ? [{ value: "1", label: "Cash on delivery" }] : []),
  ];
  const intentValid = paymentIntent === "" || intentOptions.some((o) => o.value === paymentIntent);

  const changeChannelOrType = (nextChannel: string, nextType: string) => {
    setChannel(nextChannel);
    setOrderType(nextType);
    // Lines chosen under the old channel/type may no longer be offered.
    setLines((ls) => ls.filter((l) => itemEligible(l, nextChannel, nextType)));
    setPaymentIntent("");
  };

  const addLine = (line: StaffLine) => {
    setLines((ls) => {
      const key = staffLineKey(line);
      const existing = ls.find((l) => staffLineKey(l) === key);
      if (existing)
        return ls.map((l) =>
          staffLineKey(l) === key ? { ...l, quantity: Math.min(1000, l.quantity + line.quantity) } : l,
        );
      if (ls.length >= 100) return ls;
      return [...ls, line];
    });
  };
  const setQty = (key: string, qty: number) =>
    setLines((ls) =>
      qty <= 0
        ? ls.filter((l) => staffLineKey(l) !== key)
        : ls.map((l) => (staffLineKey(l) === key ? { ...l, quantity: Math.min(1000, qty) } : l)),
    );

  const channelOffAtBranch =
    !!branch &&
    ((channel === "2" && !branch.whatsAppOrderingEnabled) ||
      (orderType === "2" && deliveryUnavailable) ||
      (orderType !== "2" && !branch.takeawayEnabled));
  const canSave =
    !busy &&
    !(isDelivery && deliverySettings.isLoading) &&
    !!branch &&
    !channelOffAtBranch &&
    lines.length > 0 &&
    customerName.trim().length > 0 &&
    isPakistaniMobile(customerPhone) &&
    (!isDelivery || deliveryAddress.trim().length > 0) &&
    !pinMissing &&
    !deliveryOutOfArea &&
    !discProblem &&
    intentValid;

  const submit = async () => {
    if (!branch || !canSave) return;
    const payload: Record<string, unknown> = {
      branchId: branch.id,
      channel: Number(channel),
      orderType: Number(orderType),
      lines: lines.map((l) => ({
        menuItemId: l.menuItemId,
        variantId: l.variantId,
        modifierIds: l.modifierIds,
        quantity: l.quantity,
        notes: l.notes,
      })),
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim(),
      deliveryAddress: isDelivery ? deliveryAddress.trim() : null,
      deliveryInstructions: isDelivery ? deliveryInstructions.trim() || null : null,
      notes: notes.trim() || null,
      discountType: can(PERM.ordersDiscount) ? Number(discountType) : 0,
      discountValue: discountType === "0" || !can(PERM.ordersDiscount) ? null : Number(discountValue),
      discountReason: discountType === "0" || !can(PERM.ordersDiscount) ? null : discountReason.trim(),
      deliveryLatitude: isDelivery ? pin.latitude : null,
      deliveryLongitude: isDelivery ? pin.longitude : null,
      paymentIntent: paymentIntent === "" ? null : Number(paymentIntent),
    };
    // Rotate the idempotency key when the payload changed after a failed
    // attempt: an unchanged retry is safe to deduplicate, an edited one
    // must not 409 against a possibly-created first attempt.
    const payloadJson = JSON.stringify(payload);
    if (failedPayload.current && failedPayload.current !== payloadJson)
      idemKey.current = newIdempotencyKey();
    setErr(null);
    setBusy(true);
    try {
      const created = await ordersApi.create({ ...payload, idempotencyKey: idemKey.current });
      idemKey.current = newIdempotencyKey();
      failedPayload.current = null;
      navigate(`/app/orders/${created.id}`);
    } catch (e) {
      failedPayload.current = payloadJson;
      setErr(problemMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (!canCreate)
    return (
      <div>
        <PageHeader title="New order" />
        <EmptyState
          title="You cannot take new orders with your current access"
          body="Taking a counter, phone or WhatsApp order needs the “create orders” permission. Ask the owner or manager to add it to your role, or ask a team member who has it to enter the order."
        />
      </div>
    );
  if (!canReadStore)
    return (
      <div>
        <PageHeader title="New order" />
        <EmptyState
          title="Your access is missing a piece needed for order entry"
          body="This page needs to read your branches to take an order, and your role does not include that yet. Ask the owner or manager to complete your access."
        />
      </div>
    );
  if (branches.isLoading) return <SkeletonPage />;

  const threshold = store.data?.discountApprovalThresholdPercent;

  return (
    <div>
      <PageHeader title="New order" subtitle="For counter, phone and WhatsApp orders. The final total is calculated by the shop's system when you save." />
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      {branches.isError ? <div className="mb-4"><ErrorState message={problemMessage(branches.error)} onRetry={() => void branches.refetch()} /></div> : null}
      {menuNotPublished ? (
        <div className="mb-4"><ErrorState message="The menu is not published yet for this branch, so orders cannot be taken. Publish the menu first." /></div>
      ) : menu.isError ? (
        <div className="mb-4"><ErrorState message={problemMessage(menu.error)} onRetry={() => void menu.refetch()} /></div>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-card border border-line bg-surface p-4" aria-label="Choose food">
          <div className="relative mb-3">
            <Search className="absolute start-3 top-3 h-5 w-5 text-muted" aria-hidden />
            <Input aria-label="Search food" placeholder="Search food…" value={search} onChange={(e) => setSearch(e.target.value)} className="min-h-touch sm:min-h-[38px] ps-10" />
          </div>
          <ul className="max-h-[480px] space-y-2 overflow-auto">
            {visibleItems.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-2 rounded-control border border-line px-3 py-2">
                <span>
                  {item.productName}{" "}
                  <span className="text-sm text-muted">{(item.displayPrice ?? item.resolvedPrice) != null ? pkr((item.displayPrice ?? item.resolvedPrice) as number) : "Price by size"}</span>
                </span>
                <Button size="lg" className="min-h-touch sm:min-h-[38px] shrink-0" onClick={() => setPicking(item)}>
                  <Plus className="h-4 w-4" aria-hidden /> Add
                </Button>
              </li>
            ))}
          </ul>
          {menu.isLoading ? (
            <p role="status" className="text-sm text-muted">Loading the published menu…</p>
          ) : visibleItems.length === 0 && !menuNotPublished ? (
            <p className="text-sm text-muted">
              No food is offered for this kind of order. Check the menu is set up and each item is
              turned on for {channel === "2" ? "WhatsApp" : isDelivery ? "delivery" : "takeaway"}.
            </p>
          ) : null}
          <p className="mt-3 text-sm text-muted">
            Only food offered for the chosen kind of order is shown, at this branch&apos;s published
            prices. The final total is set when saved. Tap Add to choose size, extras, quantity
            and a note.
          </p>
        </section>

        <section className="rounded-card border border-line bg-surface p-4" aria-label="Order details">
          <Field label="Branch" htmlFor="noBranch">
            <Select id="noBranch" value={branch?.id ?? ""} disabled={branchCtx.isBranchOnly && branchOptions.length <= 1} onChange={(e) => { setBranchId(e.target.value); branchCtx.selectBranch(e.target.value); }}>
              {branchOptions.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </Select>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="How did it come?" htmlFor="noChannel">
              <Select id="noChannel" value={channel} onChange={(e) => changeChannelOrType(e.target.value, orderType)}>
                <option value="1">At the counter / phone</option>
                <option value="2" disabled={branch ? !branch.whatsAppOrderingEnabled : false}>
                  WhatsApp{branch && !branch.whatsAppOrderingEnabled ? " (off at this branch)" : ""}
                </option>
              </Select>
            </Field>
            <Field label="Order kind" htmlFor="noType">
              <Select id="noType" value={orderType} onChange={(e) => changeChannelOrType(channel, e.target.value)}>
                <option value="0" disabled={branch ? !branch.takeawayEnabled : false}>Takeaway (collect)</option>
                <option value="1" disabled={branch ? !branch.takeawayEnabled : false}>Walk-in</option>
                <option value="2" disabled={deliveryUnavailable}>
                  Delivery{deliveryOff ? " (off at this branch)" : deliveryCodOff ? " (cash on delivery is off)" : deliveryNoArea ? " (no delivery area is on)" : ""}
                </option>
              </Select>
            </Field>
          </div>
          <Field label="Customer name" htmlFor="noName">
            <Input id="noName" value={customerName} maxLength={160} onChange={(e) => setCustomerName(e.target.value)} autoComplete="name" />
          </Field>
          <Field label="Customer mobile" htmlFor="noPhone" helper={phoneProblem ?? "For example: 0300 1234567"}>
            <Input id="noPhone" type="tel" inputMode="tel" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} autoComplete="tel" aria-invalid={!!phoneProblem} />
          </Field>
          {isDelivery ? (
            <>
              <Field label="Delivery address" htmlFor="noAddress">
                <Input id="noAddress" value={deliveryAddress} maxLength={1000} onChange={(e) => setDeliveryAddress(e.target.value)} autoComplete="street-address" />
              </Field>
              <Field label="Delivery instructions" htmlFor="noInstr" optional helper="For example: ring the bell twice, leave at the gate.">
                <Input id="noInstr" value={deliveryInstructions} maxLength={1000} onChange={(e) => setDeliveryInstructions(e.target.value)} />
              </Field>
              {deliveryCodOff ? (
                <p className="mb-3 text-sm font-medium text-warning" role="alert">
                  Cash on delivery is off at this branch, so delivery orders cannot be taken.
                  Turn it on in branch payment settings, or choose takeaway.
                </p>
              ) : deliveryNoArea ? (
                <p className="mb-3 text-sm font-medium text-warning" role="alert">
                  No delivery area is turned on at this branch, so delivery orders cannot be
                  taken. Add or turn on a delivery area first.
                </p>
              ) : deliverySettings.data ? (
                <p className="mb-3 text-sm text-muted">
                  Delivery fee {pkr(deliverySettings.data.deliveryFeeAmount)} will be added when
                  you save.
                </p>
              ) : null}
              <div className="mb-3">
                <p className="mb-1 font-semibold">
                  Delivery place on the map{branchHasDeliveryArea ? " (needed)" : ""}
                </p>
                <p className="mb-2 text-sm text-muted">
                  {branchHasDeliveryArea
                    ? "This branch delivers inside a set area, so tap the map to mark where the food is going. The order cannot be saved without it."
                    : "Tap the map to mark where the food is going (helps the rider)."}
                  {pin.latitude != null ? " Place marked ✓" : ""}
                </p>
                <Suspense fallback={<p role="status" className="text-sm text-muted">Loading map…</p>}>
                  <MapPicker
                    value={{ latitude: pin.latitude, longitude: pin.longitude, radiusKm: null }}
                    onChange={(v) => setPin({ latitude: v.latitude, longitude: v.longitude })}
                  />
                </Suspense>
                {pinMissing ? <p className="mt-1 text-sm font-medium text-warning">Mark the delivery place on the map to save this order.</p> : null}
                {deliveryCheck.isLoading && pin.latitude != null ? (
                  <p role="status" className="mt-1 text-sm text-muted">Checking the delivery area…</p>
                ) : deliveryCheck.data ? (
                  deliveryCheck.data.isAvailable ? (
                    <p className="mt-1 text-sm font-medium text-success" role="status">
                      Inside the delivery area
                      {deliveryCheck.data.distanceKm != null
                        ? ` · about ${deliveryCheck.data.distanceKm} km away`
                        : ""}
                      {deliveryCheck.data.deliveryFeeAmount != null
                        ? ` · delivery fee ${pkr(deliveryCheck.data.deliveryFeeAmount)}`
                        : ""}
                      .
                    </p>
                  ) : (
                    <p className="mt-1 text-sm font-medium text-warning" role="alert">
                      {deliveryCheck.data.message ||
                        "This place is outside the delivery area, so this order cannot be saved as delivery."}
                    </p>
                  )
                ) : deliveryCheck.isError ? (
                  <p className="mt-1 text-sm text-muted" role="note">
                    The delivery area could not be checked just now. Saving will still check it.
                  </p>
                ) : null}
              </div>
            </>
          ) : null}
          <Field label="Note" htmlFor="noNotes" optional>
            <Input id="noNotes" value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} />
          </Field>

          <h3 className="mb-2 mt-4 font-semibold">Chosen food</h3>
          {lines.length === 0 ? <p className="text-sm text-muted">Nothing chosen yet. Tap Add on the food.</p> : null}
          <ul className="space-y-2">
            {lines.map((l) => {
              const key = staffLineKey(l);
              return (
                <li key={key} className="flex items-center justify-between gap-2">
                  <span className="flex-1">
                    {l.name}
                    {l.variantName ? <span className="text-muted"> ({l.variantName})</span> : null}
                    {l.modifierNames.length > 0 ? <span className="block text-sm text-muted">{l.modifierNames.join(", ")}</span> : null}
                    {l.notes ? <span className="block text-sm text-muted">Note: {l.notes}</span> : null}
                    <span className="text-sm text-muted"> {l.unitPrice != null ? pkr(l.unitPrice) : ""}</span>
                  </span>
                  <span className="flex items-center gap-1">
                    <Button size="lg" className="min-h-touch sm:min-h-[38px] min-w-touch sm:min-w-10" variant="outline" aria-label={`Less ${l.name}`} onClick={() => setQty(key, l.quantity - 1)}>
                      <Minus className="h-4 w-4" aria-hidden />
                    </Button>
                    <span className="min-w-[2ch] text-center font-semibold">{l.quantity}</span>
                    <Button size="lg" className="min-h-touch sm:min-h-[38px] min-w-touch sm:min-w-10" variant="outline" aria-label={`More ${l.name}`} disabled={l.quantity >= 1000} onClick={() => setQty(key, l.quantity + 1)}>
                      <Plus className="h-4 w-4" aria-hidden />
                    </Button>
                  </span>
                  <bdi className="w-20 text-end font-semibold">{l.unitPrice != null ? pkr(l.unitPrice * l.quantity) : "—"}</bdi>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-end text-base font-bold">
            About {pkr(totalPreview)}{" "}
            <span className="text-sm font-normal text-muted">
              (food{discountType !== "0" && !discProblem ? " after discount" : ""}; tax, service charge
              {isDelivery ? " and delivery fee" : ""} are added when saved)
            </span>
          </p>

          {can(PERM.ordersDiscount) ? (
            <div className="mt-4 rounded-control bg-brand-soft/60 p-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Discount" htmlFor="noDiscType">
                  <Select id="noDiscType" value={discountType} onChange={(e) => setDiscountType(e.target.value)}>
                    <option value="0">No discount</option>
                    <option value="1">Percent off</option>
                    <option value="2">Rupees off</option>
                  </Select>
                </Field>
                <Field label="How much" htmlFor="noDiscValue">
                  <Input id="noDiscValue" type="number" inputMode="decimal" min="0" value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} disabled={discountType === "0"} />
                </Field>
              </div>
              {discountType !== "0" ? (
                <Field label="Why the discount? (needed)" htmlFor="noDiscReason">
                  <Input id="noDiscReason" value={discountReason} maxLength={500} onChange={(e) => setDiscountReason(e.target.value)} />
                </Field>
              ) : null}
              {discProblem ? <p className="text-sm font-medium text-warning">{discProblem}</p> : null}
              <p className="text-sm text-muted">
                {threshold != null
                  ? `Discounts over ${threshold}% need manager approval.`
                  : "Large discounts may need approval from a manager."}
                {!can(PERM.discountsApprove)
                  ? " Your access cannot approve a large discount, so one over the limit will be refused — ask a manager to enter it."
                  : ""}
              </p>
            </div>
          ) : null}

          <Field label="How will they pay?" htmlFor="noIntent" optional>
            <Select id="noIntent" value={intentValid ? paymentIntent : ""} onChange={(e) => setPaymentIntent(e.target.value)}>
              <option value="">Not decided</option>
              {intentOptions.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </Select>
          </Field>

          <Button size="lg" className="mt-2 min-h-touchxl w-full text-base" disabled={!canSave} onClick={() => void submit()}>
            {busy ? "Please wait…" : "Save this order"}
          </Button>
          {!canSave && !busy ? (
            <p className="mt-2 text-sm text-muted">
              To save: choose food, write the customer&apos;s name and mobile
              {isDelivery ? ", the delivery address" : ""}
              {pinMissing ? ", mark the delivery place on the map" : ""}
              {channelOffAtBranch ? ". This kind of order is turned off at the chosen branch — pick another branch or kind" : ""}
              {!intentValid ? ". The payment choice is not accepted at this branch — choose another" : ""}.
            </p>
          ) : null}
        </section>
      </div>
      {picking ? (
        <StaffLineDialog key={picking.id} item={picking} onClose={() => setPicking(null)} onAdd={addLine} />
      ) : null}
    </div>
  );
}
