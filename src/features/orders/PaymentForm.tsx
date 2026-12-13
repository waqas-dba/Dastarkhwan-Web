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
  onSubmit,
}: {
  amount: number;
  submitLabel?: string;
  editableAmount?: boolean;
  onSubmit: (method: number, reference: string | null, amount: number) => void;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [reference, setReference] = useState("");
  const [amountText, setAmountText] = useState(String(amount));
  const chosen = editableAmount ? Number(amountText) : amount;
  const amountOk = Number.isFinite(chosen) && chosen > 0 && chosen <= amount;
  return (
    <div>
      {editableAmount ? (
        <Field label="How much to give back?" htmlFor={`payAmount-${uid}`} helper={`At most ${pkr(amount)}.`}>
          <Input
            id={`payAmount-${uid}`}
            type="number"
            inputMode="decimal"
            min="0"
            max={amount}
            value={amountText}
            onChange={(e) => setAmountText(e.target.value)}
          />
        </Field>
      ) : (
        <p className="mb-2 text-lg font-bold">{pkr(amount)}</p>
      )}
      <p className="mb-3 text-base font-semibold">Cash</p>
      <Field label="Reference" htmlFor={`payRef-${uid}`} optional helper="Optional note, for example who took the cash.">
        <Input id={`payRef-${uid}`} value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} />
      </Field>
      <Button className="w-full" disabled={!amountOk} onClick={() => onSubmit(0, reference || null, chosen)}>
        {submitLabel}
      </Button>
    </div>
  );
}
