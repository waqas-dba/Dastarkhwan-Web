import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Minus, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { SkeletonPage } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, problemMessage } from "@/components/shared";
import { pkr } from "@/lib/format";
import { newIdempotencyKey } from "@/lib/idempotency";
import { usePermissions } from "@/lib/auth/useSession";
import { storeApi } from "@/features/store-admin/api";
import { catalogApi, type MenuItemDto } from "@/features/catalog/api";
import { ordersApi } from "./api";

/**
 * Staff order entry (counter / phone / WhatsApp). Items come from the menu
 * builder's draft read (Guid-addressed staff plane). Prices shown are the
 * menu's resolved prices for guidance — the SERVER prices the order and its
 * total is the only one that counts.
 */
interface Line {
  menuItemId: string;
  name: string;
  price: number | null;
  quantity: number;
}

export default function NewOrderPage() {
  const navigate = useNavigate();
  const { can } = usePermissions();
  const branches = useQuery({ queryKey: ["store", "branches"], queryFn: storeApi.listBranches });
  const defaultMenu = useQuery({ queryKey: ["catalog", "menus", "default"], queryFn: catalogApi.getDefaultMenu });
  const menu = useQuery({
    queryKey: ["catalog", "menu", defaultMenu.data?.id],
    queryFn: () => catalogApi.getMenu(defaultMenu.data!.id),
    enabled: !!defaultMenu.data,
  });
  const [branchId, setBranchId] = useState("");
  const [channel, setChannel] = useState("1"); // Staff
  const [orderType, setOrderType] = useState("0"); // Takeaway
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [discountType, setDiscountType] = useState("0");
  const [discountValue, setDiscountValue] = useState("");
  const [discountReason, setDiscountReason] = useState("");
  const [paymentIntent, setPaymentIntent] = useState("");
  const [search, setSearch] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const idemKey = useRef<string>(newIdempotencyKey());

  const branch = (branches.data?.items ?? []).find((b) => b.id === (branchId || branches.data?.items[0]?.id));
  const allItems: MenuItemDto[] = useMemo(() => menu.data?.items ?? [], [menu.data]);
  const visibleItems = allItems.filter(
    (i) => i.isAvailable && i.productIsActive && i.productName.toLowerCase().includes(search.toLowerCase()),
  );
  const displayTotal = lines.reduce((sum, l) => sum + (l.price ?? 0) * l.quantity, 0);

  const addLine = (item: MenuItemDto) => {
    setLines((ls) => {
      const existing = ls.find((l) => l.menuItemId === item.id);
      if (existing) return ls.map((l) => (l.menuItemId === item.id ? { ...l, quantity: l.quantity + 1 } : l));
      return [...ls, { menuItemId: item.id, name: item.productName, price: item.resolvedPrice ?? item.price ?? null, quantity: 1 }];
    });
  };
  const setQty = (menuItemId: string, qty: number) =>
    setLines((ls) => (qty <= 0 ? ls.filter((l) => l.menuItemId !== menuItemId) : ls.map((l) => (l.menuItemId === menuItemId ? { ...l, quantity: qty } : l))));

  const submit = async () => {
    if (!branch) return;
    setErr(null);
    setBusy(true);
    try {
      const created = await ordersApi.create({
        branchId: branch.id,
        channel: Number(channel),
        orderType: Number(orderType),
        lines: lines.map((l) => ({
          menuItemId: l.menuItemId,
          variantId: null,
          modifierIds: [],
          quantity: l.quantity,
          notes: null,
        })),
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        idempotencyKey: idemKey.current,
        deliveryAddress: orderType === "2" ? deliveryAddress || null : null,
        deliveryInstructions: null,
        notes: notes || null,
        discountType: Number(discountType),
        discountValue: discountType === "0" ? null : Number(discountValue || 0),
        discountReason: discountType === "0" ? null : discountReason || null,
        deliveryLatitude: null,
        deliveryLongitude: null,
        paymentIntent: paymentIntent === "" ? null : Number(paymentIntent),
      });
      idemKey.current = newIdempotencyKey();
      navigate(`/app/orders/${created.id}`);
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (branches.isLoading || menu.isLoading) return <SkeletonPage />;

  return (
    <div>
      <PageHeader title="New order" subtitle="For counter, phone and WhatsApp orders. The final total is calculated by the shop's system when you save." />
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-line bg-surface p-5" aria-label="Choose food">
          <div className="relative mb-3">
            <Search className="absolute start-3 top-3 h-5 w-5 text-muted" aria-hidden />
            <Input aria-label="Search food" placeholder="Search food…" value={search} onChange={(e) => setSearch(e.target.value)} className="ps-10" />
          </div>
          <ul className="max-h-[480px] space-y-2 overflow-auto">
            {visibleItems.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
                <span>
                  {item.productName}{" "}
                  <span className="text-sm text-muted">{item.resolvedPrice != null ? pkr(item.resolvedPrice) : "No price"}</span>
                </span>
                <Button size="sm" onClick={() => addLine(item)} disabled={item.resolvedPrice == null}>
                  <Plus className="h-4 w-4" aria-hidden /> Add
                </Button>
              </li>
            ))}
          </ul>
          {visibleItems.length === 0 ? <p className="text-sm text-muted">No food found. Check the menu is set up.</p> : null}
          <p className="mt-3 text-xs text-muted">Sizes and extras are chosen by customers on the online menu; for counter orders with sizes/extras, use the item&apos;s set price or add a note.</p>
        </section>

        <section className="rounded-xl border border-line bg-surface p-5" aria-label="Order details">
          <Field label="Branch" htmlFor="noBranch">
            <Select id="noBranch" value={branch?.id ?? ""} onChange={(e) => setBranchId(e.target.value)}>
              {(branches.data?.items ?? []).map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </Select>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="How did it come?" htmlFor="noChannel">
              <Select id="noChannel" value={channel} onChange={(e) => setChannel(e.target.value)}>
                <option value="1">At the counter / phone</option>
                <option value="2">WhatsApp</option>
              </Select>
            </Field>
            <Field label="Order kind" htmlFor="noType">
              <Select id="noType" value={orderType} onChange={(e) => setOrderType(e.target.value)}>
                <option value="0">Takeaway (collect)</option>
                <option value="1">Walk-in</option>
                <option value="2">Delivery</option>
              </Select>
            </Field>
          </div>
          <Field label="Customer name" htmlFor="noName">
            <Input id="noName" value={customerName} onChange={(e) => setCustomerName(e.target.value)} autoComplete="name" />
          </Field>
          <Field label="Customer mobile" htmlFor="noPhone">
            <Input id="noPhone" type="tel" inputMode="tel" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} autoComplete="tel" />
          </Field>
          {orderType === "2" ? (
            <Field label="Delivery address" htmlFor="noAddress">
              <Input id="noAddress" value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} autoComplete="street-address" />
            </Field>
          ) : null}
          <Field label="Note" htmlFor="noNotes" optional>
            <Input id="noNotes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>

          <h3 className="mb-2 mt-4 font-semibold">Chosen food</h3>
          {lines.length === 0 ? <p className="text-sm text-muted">Nothing chosen yet. Tap Add on the food.</p> : null}
          <ul className="space-y-2">
            {lines.map((l) => (
              <li key={l.menuItemId} className="flex items-center justify-between gap-2">
                <span className="flex-1">{l.name} <span className="text-sm text-muted">{l.price != null ? pkr(l.price) : ""}</span></span>
                <span className="flex items-center gap-1">
                  <Button size="sm" variant="outline" aria-label={`Less ${l.name}`} onClick={() => setQty(l.menuItemId, l.quantity - 1)}>
                    <Minus className="h-4 w-4" aria-hidden />
                  </Button>
                  <span className="min-w-[2ch] text-center font-semibold">{l.quantity}</span>
                  <Button size="sm" variant="outline" aria-label={`More ${l.name}`} onClick={() => setQty(l.menuItemId, l.quantity + 1)}>
                    <Plus className="h-4 w-4" aria-hidden />
                  </Button>
                </span>
                <bdi className="w-20 text-end font-semibold">{l.price != null ? pkr(l.price * l.quantity) : "—"}</bdi>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-end text-lg font-bold">About {pkr(displayTotal)} <span className="text-sm font-normal text-muted">(final total is set when saved)</span></p>

          {can("orders.discount") ? (
            <div className="mt-4 rounded-lg bg-brand-soft/60 p-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Discount" htmlFor="noDiscType">
                  <Select id="noDiscType" value={discountType} onChange={(e) => setDiscountType(e.target.value)}>
                    <option value="0">No discount</option>
                    <option value="1">Percent off</option>
                    <option value="2">Rupees off</option>
                  </Select>
                </Field>
                <Field label="How much" htmlFor="noDiscValue">
                  <Input id="noDiscValue" type="number" inputMode="decimal" value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} disabled={discountType === "0"} />
                </Field>
              </div>
              {discountType !== "0" ? (
                <Field label="Why the discount? (needed)" htmlFor="noDiscReason">
                  <Input id="noDiscReason" value={discountReason} onChange={(e) => setDiscountReason(e.target.value)} />
                </Field>
              ) : null}
              <p className="text-xs text-muted">Large discounts may need approval from a manager.</p>
            </div>
          ) : null}

          <Field label="How will they pay?" htmlFor="noIntent" optional>
            <Select id="noIntent" value={paymentIntent} onChange={(e) => setPaymentIntent(e.target.value)}>
              <option value="">Not decided</option>
              <option value="0">Cash at the counter</option>
              <option value="1">Cash on delivery</option>
              <option value="2">Bank transfer</option>
            </Select>
          </Field>

          <Button
            size="lg"
            className="mt-2 w-full"
            disabled={busy || lines.length === 0 || !customerName.trim() || !customerPhone.trim() || !branch}
            onClick={() => void submit()}
          >
            {busy ? "Please wait…" : "Save this order"}
          </Button>
        </section>
      </div>
    </div>
  );
}
