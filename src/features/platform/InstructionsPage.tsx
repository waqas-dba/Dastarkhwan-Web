import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { EmptyState, ErrorState, Field, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Skeleton, Switch } from "@/components/ui/misc";
import { getPaymentInstructions, updatePaymentInstructions, type PaymentInstructionDto } from "./api";
import { Card, Feedback, errText, pick, str } from "./shared";

const METHODS = ["BankTransfer", "JazzCash", "Easypaisa", "Cash", "Other"];

/** Payment instructions tenants see when paying manually (bank / JazzCash /
 *  Easypaisa accounts). Edited as a list; saved with one PUT. */
export default function InstructionsPage() {
  const qc = useQueryClient();
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<PaymentInstructionDto[]>([]);

  const query = useQuery({ queryKey: ["platform", "payment-instructions"], queryFn: getPaymentInstructions });

  useEffect(() => {
    if (query.data) setRows(query.data.map((r) => ({ ...r })));
  }, [query.data]);

  const saveMut = useMutation({
    mutationFn: () => updatePaymentInstructions(rows),
    onSuccess: () => {
      setSuccess("Payment instructions saved.");
      setError(null);
      void qc.invalidateQueries({ queryKey: ["platform", "payment-instructions"] });
    },
    onError: (e) => setError(errText(e)),
  });

  function setRow(i: number, patch: Partial<PaymentInstructionDto>) {
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Payment instructions"
        subtitle="The accounts tenants send money to. These are shown to tenants word for word — keep them exact."
        action={
          <Button
            size="sm"
            variant="outline"
            onClick={() => setRows((prev) => [...prev, { method: "BankTransfer", accountTitle: "", accountNumber: "", instructions: "", isActive: true }])}
          >
            <Plus className="h-4 w-4" aria-hidden /> Add account
          </Button>
        }
      />
      <Feedback success={success} error={error} />

      {query.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : query.isError ? (
        <ErrorState message="Payment instructions could not be loaded." onRetry={() => void query.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState title="No payment instructions yet" body="Add the first bank or wallet account tenants should pay into." />
      ) : (
        <>
          <div className="space-y-4">
            {rows.map((r, i) => {
              const active = pick(r, "isActive", "active") !== false;
              return (
                <Card
                  key={String(pick(r, "id") ?? i)}
                  title={str(pick(r, "methodName", "method")) === "—" ? "Payment account" : str(pick(r, "methodName", "method"))}
                  action={
                    <Button size="sm" variant="ghost" onClick={() => setRows((prev) => prev.filter((_, idx) => idx !== i))}>
                      <Trash2 className="h-4 w-4 text-danger" aria-hidden /> Remove
                    </Button>
                  }
                >
                  <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
                    <Field label="Method" htmlFor={`ins-method-${i}`}>
                      <Select
                        id={`ins-method-${i}`}
                        value={str(pick(r, "method")) === "—" ? "BankTransfer" : str(pick(r, "method"))}
                        onChange={(e) => setRow(i, { method: e.target.value })}
                      >
                        {METHODS.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Account title" htmlFor={`ins-title-${i}`}>
                      <Input id={`ins-title-${i}`} value={str(pick(r, "accountTitle")) === "—" ? "" : str(pick(r, "accountTitle"))} onChange={(e) => setRow(i, { accountTitle: e.target.value })} />
                    </Field>
                    <Field label="Account number" htmlFor={`ins-number-${i}`}>
                      <Input id={`ins-number-${i}`} value={str(pick(r, "accountNumber")) === "—" ? "" : str(pick(r, "accountNumber"))} onChange={(e) => setRow(i, { accountNumber: e.target.value })} />
                    </Field>
                    <div className="flex items-end pb-4">
                      <Switch checked={active} onChange={(v) => setRow(i, { isActive: v, active: v })} label="Shown to tenants (active)" />
                    </div>
                  </div>
                  <Field label="Instructions" htmlFor={`ins-text-${i}`} optional>
                    <Textarea
                      id={`ins-text-${i}`}
                      value={str(pick(r, "instructions")) === "—" ? "" : str(pick(r, "instructions"))}
                      onChange={(e) => setRow(i, { instructions: e.target.value })}
                    />
                  </Field>
                </Card>
              );
            })}
          </div>
          <Button onClick={() => saveMut.mutate()} disabled={saveMut.isPending}>
            {saveMut.isPending ? "Saving…" : "Save instructions"}
          </Button>
        </>
      )}
    </div>
  );
}
