import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/shared";
import { pkr } from "@/lib/format";

/** Counter payment / refund form (G-10 extraction from OrderDetailPage).
 *  Delivery orders do not use this — they collect cash on delivery.
 *  COD/cash-only ruling: order payments are recorded as Cash (method 0)
 *  only — there is no bank-transfer recording option for orders.
 *  Subscription billing by manual transfer is a separate flow
 *  (SubscriptionPage / platform payments) and is untouched. Historical
 *  bank-transfer records still display as recorded. */
export function PaymentForm({
  amount,
  submitLabel = "Payment taken",
  editableAmount = false,
  amountLabel = "How much to give back?",
  disabled = false,
  onSubmit,
}: {
  amount: number;
  submitLabel?: string;
  editableAmount?: boolean;
  amountLabel?: string;
  /** UX-017: the order page's single busy state — while any
   *  transition/collect is pending this form cannot submit again. */
  disabled?: boolean;
  onSubmit: (method: number, reference: string | null, amount: number) => void;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [reference, setReference] = useState("");
  const [amountText, setAmountText] = useState(String(amount));
  const chosen = editableAmount ? Number(amountText) : amount;
  // Money rule (backend): > 0, at most 2 decimal places, never rounded.
  const amountOk =
    Number.isFinite(chosen) &&
    chosen > 0 &&
    chosen <= amount &&
    (!editableAmount || /^\d+(\.\d{1,2})?$/.test(amountText.trim()));
  return (
    <div>
      {editableAmount ? (
        <Field label={amountLabel} htmlFor={`payAmount-${uid}`} helper={`At most ${pkr(amount)}.`}>
          <Input
            id={`payAmount-${uid}`}
            type="number"
            inputMode="decimal"
            min="0"
            max={amount}
            value={amountText}
            disabled={disabled}
            onChange={(e) => setAmountText(e.target.value)}
          />
        </Field>
      ) : (
        <p className="mb-2 text-base font-bold">{pkr(amount)}</p>
      )}
      <p className="mb-3 text-base font-semibold">Cash</p>
      <Field label="Reference" htmlFor={`payRef-${uid}`} optional helper="Optional note, for example who took the cash.">
        <Input id={`payRef-${uid}`} value={reference} maxLength={120} disabled={disabled} onChange={(e) => setReference(e.target.value)} />
      </Field>
      <Button className="min-h-touchxl w-full" size="lg" disabled={disabled || !amountOk} onClick={() => { if (!disabled) onSubmit(0, reference || null, chosen); }}>
        {disabled ? "Please wait…" : submitLabel}
      </Button>
    </div>
  );
}
