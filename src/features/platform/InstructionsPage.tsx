import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { EyeOff, Plus } from "lucide-react";
import { EmptyState, ErrorState, Field, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Skeleton, Switch } from "@/components/ui/misc";
import { getPaymentInstructions, savePaymentInstructions, type PaymentInstructionDto } from "./api";
import { Card, Feedback, errText } from "./shared";

/** P-3: the backend keeps ONE row per method and PUT upserts a single
 *  method. There is no delete — hiding is active=false. "Other" is refused
 *  by the backend, so it is not offered. */
const METHODS = ["BankTransfer", "JazzCash", "Easypaisa", "Cash"] as const;

export default function InstructionsPage() {
  const qc = useQueryClient();
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<PaymentInstructionDto[]>([]);
  const query = useQuery({ queryKey: ["platform", "payment-instructions"], queryFn: getPaymentInstructions });

  useEffect(() => {
    if (query.data) setRows(query.data.map((r) => ({ ...r })));
  }, [query.data]);

  const usedMethods = new Set(rows.map((r) => r.method));
  const unused = METHODS.filter((m) => !usedMethods.has(m));
  const duplicate = rows.length !== usedMethods.size;
  const invalid = rows.some((r) => !r.accountTitle.trim() || r.accountTitle.trim().length > 160
    || !r.accountNumber.trim() || r.accountNumber.trim().length > 64);

  const saveMut = useMutation({
    mutationFn: () => savePaymentInstructions(rows),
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
        subtitle="The accounts tenants send money to — one account per method. Shown to tenants word for word, so keep them exact."
        action={
          <Button size="sm" variant="outline" disabled={unused.length === 0}
            onClick={() => setRows((prev) => [...prev, { method: unused[0] ?? "BankTransfer", accountTitle: "", accountNumber: "", instructions: "", active: true }])}>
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
            {rows.map((r, i) => (
              <Card key={`${r.method}-${i}`} title={r.method}
                action={r.active ? (
                  <Button size="sm" variant="ghost" onClick={() => setRow(i, { active: false })}>
                    <EyeOff className="h-4 w-4" aria-hidden /> Hide from tenants
                  </Button>
                ) : <span className="text-xs font-semibold text-muted">Hidden from tenants</span>}>
                <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
                  <Field label="Method" htmlFor={`ins-method-${i}`}
                    helper="One account per method — saving replaces that method's account.">
                    <Select id={`ins-method-${i}`} value={r.method} onChange={(e) => setRow(i, { method: e.target.value })}>
                      {METHODS.map((m) => (
                        <option key={m} value={m} disabled={m !== r.method && usedMethods.has(m)}>{m}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Account title" htmlFor={`ins-title-${i}`}>
                    <Input id={`ins-title-${i}`} maxLength={160} value={r.accountTitle} onChange={(e) => setRow(i, { accountTitle: e.target.value })} />
                  </Field>
                  <Field label="Account number" htmlFor={`ins-number-${i}`}>
                    <Input id={`ins-number-${i}`} maxLength={64} value={r.accountNumber} onChange={(e) => setRow(i, { accountNumber: e.target.value })} />
                  </Field>
                  <div className="flex items-end pb-4">
                    <Switch checked={r.active} onChange={(v) => setRow(i, { active: v })} label="Shown to tenants (active)" />
                  </div>
                </div>
                <Field label="Instructions" htmlFor={`ins-text-${i}`} optional>
                  <Textarea id={`ins-text-${i}`} value={r.instructions ?? ""} onChange={(e) => setRow(i, { instructions: e.target.value })} />
                </Field>
              </Card>
            ))}
          </div>
          {duplicate ? <p role="alert" className="text-sm font-medium text-danger">Two accounts use the same method — keep only one per method.</p> : null}
          {invalid ? <p className="text-sm text-muted">Every account needs a title (up to 160 characters) and a number (up to 64).</p> : null}
          <Button onClick={() => saveMut.mutate()} disabled={saveMut.isPending || duplicate || invalid}>
            {saveMut.isPending ? "Saving…" : "Save instructions"}
          </Button>
        </>
      )}
    </div>
  );
}
