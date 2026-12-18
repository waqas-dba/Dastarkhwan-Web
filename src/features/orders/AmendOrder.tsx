import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { problemMessage } from "@/components/shared";
import { ordersApi, type OrderDetail } from "./api";

/** MVP-17 order correction: contact/address + line quantities, reason
 *  required. Server recalculates money and records before/after. */
export function AmendOrder({ order, onDone }: { order: OrderDetail; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(order.customerName);
  const [phone, setPhone] = useState(order.customerPhone);
  const [address, setAddress] = useState(order.deliveryAddress ?? "");
  const [reason, setReason] = useState("");
  const [qty, setQty] = useState<Record<string, number>>(
    Object.fromEntries(order.items.map((i) => [i.id, i.quantity])),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open)
    return (
      <section className="rounded-card border border-line bg-surface p-4" aria-label="Correct this order">
        <Button variant="outline" className="min-h-touch" onClick={() => setOpen(true)}>
          Correct this order
        </Button>
        <p className="mt-1 text-sm text-muted">
          Fix the name, phone, address or quantities before the order is ready and paid.
        </p>
      </section>
    );

  const submit = async () => {
    setBusy(true); setError(null);
    try {
      await ordersApi.amend(order.id, {
        reason: reason.trim(),
        customerName: name.trim() || null,
        customerPhone: phone.trim() || null,
        deliveryAddress: address,
        lines: order.items
          .filter((i) => qty[i.id] !== i.quantity)
          .map((i) => ({ itemId: i.id, quantity: qty[i.id] })),
        expectedConcurrencyStamp: order.concurrencyStamp,
      });
      setOpen(false);
      onDone();
    } catch (e) {
      setError(problemMessage(e));
    } finally { setBusy(false); }
  };

  return (
    <section className="rounded-card border border-line bg-surface p-4" aria-label="Correct this order">
      <h2 className="mb-2 text-base font-semibold">Correct this order</h2>
      <div className="grid gap-2">
        <label className="text-sm">Customer name
          <Input aria-label="Customer name" value={name} onChange={(e) => setName(e.target.value)} className="min-h-touch" /></label>
        <label className="text-sm">Phone
          <Input aria-label="Customer phone" value={phone} onChange={(e) => setPhone(e.target.value)} className="min-h-touch" /></label>
        <label className="text-sm">Delivery address
          <Input aria-label="Delivery address" value={address} onChange={(e) => setAddress(e.target.value)} className="min-h-touch" /></label>
        {order.items.map((i) => (
          <label key={i.id} className="flex items-center justify-between gap-2 text-sm">
            {i.productName} quantity
            <Input aria-label={`${i.productName} quantity`} type="number" min={1} max={99}
              value={qty[i.id]} className="w-24 min-h-touch"
              onChange={(e) => setQty({ ...qty, [i.id]: Number(e.target.value) })} />
          </label>
        ))}
        <label className="text-sm">Why are you correcting it? (required)
          <Input aria-label="Correction reason" value={reason} onChange={(e) => setReason(e.target.value)} className="min-h-touch" /></label>
        {error ? <p className="text-base font-medium text-danger" role="alert">{error}</p> : null}
        <div className="flex gap-2">
          <Button className="min-h-touch" disabled={busy || !reason.trim()} onClick={() => void submit()}>
            {busy ? "Saving…" : "Save correction"}
          </Button>
          <Button variant="outline" className="min-h-touch" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
        </div>
      </div>
    </section>
  );
}
