import { useEffect, useRef, useState } from "react";
import { ConfirmDialog, EmptyState, ErrorState, Field, PageHeader, SectionCard } from "@/components/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2, Landmark } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Skeleton, Switch } from "@/components/ui/misc";
import { deletePaymentInstruction, getPaymentInstructions, savePaymentInstructions, type PaymentInstructionDto } from "./api";
import { Feedback, errText } from "./shared";
import { paymentMethodLabel } from "@/features/subscription/model";

/** P-3/D-146C: the backend keeps ONE row per method and PUT upserts a
 *  single method; hiding is active=false, deleting is DELETE by id.
 *  "Other" is refused by the backend, so it is not offered. */
const METHODS = ["BankTransfer", "JazzCash", "Easypaisa", "Cash"] as const;

export default function InstructionsPage() {
  const qc = useQueryClient();
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<PaymentInstructionDto[]>([]);
  const [deleting, setDeleting] = useState<PaymentInstructionDto | null>(null);
  const query = useQuery({ queryKey: ["platform", "payment-instructions"], queryFn: getPaymentInstructions });

  // Seed once only: a background refetch (window focus) must never wipe
  // unsaved edits. Saves keep the edited rows; deletes remove locally.
  const seeded = useRef(false);
  useEffect(() => {
    if (query.data && !seeded.current) {
      seeded.current = true;
      setRows(query.data.map((r) => ({ ...r })));
    }
  }, [query.data]);

  const usedMethods = new Set(rows.map((r) => r.method));
  const unused = METHODS.filter((m) => !usedMethods.has(m));
  const duplicate = rows.length !== usedMethods.size;
  const invalid = rows.some((r) => {
    const titleLen = r.accountTitle.trim().length;
    const numberLen = r.accountNumber.trim().length;
    if (r.method === "Cash") return titleLen > 160 || numberLen > 64;
    return titleLen === 0 || titleLen > 160 || numberLen === 0 || numberLen > 64;
  });

  const saveMut = useMutation({
    mutationFn: () => savePaymentInstructions(rows),
    onSuccess: () => {
      setSuccess("Payment instructions saved.");
      setError(null);
      void qc.invalidateQueries({ queryKey: ["platform", "payment-instructions"] });
    },
    onError: (e) => setError(errText(e)),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => deletePaymentInstruction(id),
    onSuccess: (_d, id) => {
      setSuccess("Payment instruction deleted.");
      setError(null);
      setDeleting(null);
      setRows((prev) => prev.filter((r) => r.id !== id));
      void qc.invalidateQueries({ queryKey: ["platform", "payment-instructions"] });
    },
    onError: (e) => setError(errText(e)),
  });

  function setRow(i: number, patch: Partial<PaymentInstructionDto>) {
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }

  return (
    <div className="space-y-4">
      <PageHeader icon={<Landmark />}
        title="Payment instructions"
        subtitle="The accounts tenants send money to — one account per method, shown to tenants word for word. Cash instructions tell tenants how to pay in person; our team records cash payments, tenants never submit them."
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
        <EmptyState kind="first-run" title="No payment instructions yet" body="Add the first bank or wallet account tenants should pay into, using the button above." />
      ) : (
        <>
          <div className="space-y-4">
            {rows.map((r, i) => (
              <SectionCard key={`${r.method}-${i}`} title={paymentMethodLabel(r.method)}
                action={(
                  <span className="flex items-center gap-1">
                    {!r.active ? <span className="text-xs font-semibold text-muted">Hidden from tenants</span> : null}
                    {r.id ? (
                      <Button size="sm" variant="ghost" onClick={() => setDeleting(r)}>
                        <Trash2 className="h-4 w-4" aria-hidden /> Delete
                      </Button>
                    ) : null}
                  </span>
                )}>
                <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
                  <Field label="Method" htmlFor={`ins-method-${i}`}
                    helper={r.id
                      ? "One account per method. To change method, delete this account and add the new one — renaming here would leave the old account live."
                      : "One account per method — saving replaces that method's account."}>
                    <Select id={`ins-method-${i}`} value={r.method} disabled={!!r.id} onChange={(e) => setRow(i, { method: e.target.value })}>
                      {METHODS.map((m) => (
                        <option key={m} value={m} disabled={m !== r.method && usedMethods.has(m)}>{paymentMethodLabel(m)}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field
                    label={r.method === "Cash" ? "Location / contact" : "Account title"}
                    htmlFor={`ins-title-${i}`}
                    optional={r.method === "Cash"}
                    helper={r.method === "Cash" ? "Where or who to pay (e.g. Office reception)." : undefined}
                  >
                    <Input id={`ins-title-${i}`} maxLength={160} value={r.accountTitle} onChange={(e) => setRow(i, { accountTitle: e.target.value })} />
                  </Field>
                  <Field
                    label={r.method === "Cash" ? "Reference / phone" : "Account number"}
                    htmlFor={`ins-number-${i}`}
                    optional={r.method === "Cash"}
                    helper={r.method === "Cash" ? "Optional phone or desk reference." : undefined}
                  >
                    <Input id={`ins-number-${i}`} maxLength={64} value={r.accountNumber} onChange={(e) => setRow(i, { accountNumber: e.target.value })} />
                  </Field>
                  <div className="flex items-end pb-4">
                    <Switch checked={r.active} onChange={(v) => setRow(i, { active: v })} label="Shown to tenants (active)" />
                  </div>
                </div>
                <Field label="Instructions" htmlFor={`ins-text-${i}`} optional>
                  <Textarea id={`ins-text-${i}`} maxLength={2000} value={r.instructions ?? ""} onChange={(e) => setRow(i, { instructions: e.target.value })} />
                </Field>
              </SectionCard>
            ))}
          </div>
          {duplicate ? <p role="alert" className="text-sm font-medium text-danger">Two accounts use the same method — keep only one per method.</p> : null}
          {invalid ? <p className="text-sm text-muted">Bank and wallet accounts need a title (up to 160 characters) and a number (up to 64). Cash fields are optional.</p> : null}
          <Button onClick={() => saveMut.mutate()} disabled={saveMut.isPending || duplicate || invalid}>
            {saveMut.isPending ? "Saving…" : "Save instructions"}
          </Button>
        </>
      )}
      <ConfirmDialog
        open={!!deleting}
        title={`Delete the ${deleting ? paymentMethodLabel(deleting.method) : ""} payment instruction?`}
        body="Tenants will no longer see this account. This cannot be undone — hiding it instead keeps it for later."
        confirmLabel="Delete instruction"
        destructive
        onClose={() => setDeleting(null)}
        onConfirm={() => { if (deleting?.id) deleteMut.mutate(deleting.id); }}
      />
    </div>
  );
}
