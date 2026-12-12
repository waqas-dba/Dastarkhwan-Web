import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Field } from "@/components/shared";
import { pkr } from "@/lib/format";

/** Counter payment / refund form (G-10 extraction from OrderDetailPage).
 *  Delivery orders do not use this — they collect cash on delivery. */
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
  const [method, setMethod] = useState("0");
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
      <Field label="How did they pay?" htmlFor={`payMethod-${uid}`}>
        <Select id={`payMethod-${uid}`} value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="0">Cash</option>
          <option value="1">Bank transfer</option>
        </Select>
      </Field>
      <Field label="Reference" htmlFor={`payRef-${uid}`} optional helper="For bank transfers, the transaction reference.">
        <Input id={`payRef-${uid}`} value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} />
      </Field>
      <Button className="w-full" disabled={!amountOk} onClick={() => onSubmit(Number(method), reference || null, chosen)}>
        {submitLabel}
      </Button>
    </div>
  );
}
