import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { ShieldAlert } from "lucide-react";
import { ConfirmDialog, Field, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { eraseTenantOrders } from "./api";
import { Feedback, errText } from "./shared";

/**
 * DANGER ZONE — tenant order data erasure. Irreversible. Requires the tenant
 * id, a written reason, and typing ERASE in the confirmation dialog.
 */
export default function ErasurePage() {
  const [tenantId, setTenantId] = useState("");
  const [reason, setReason] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mut = useMutation({
    mutationFn: () => eraseTenantOrders({ tenantId: tenantId.trim(), reason: reason.trim() || undefined }),
    onSuccess: () => {
      setSuccess("Erasure completed for this tenant's order data.");
      setError(null);
      setConfirmOpen(false);
      setTenantId("");
      setReason("");
    },
    onError: (e) => {
      setError(errText(e));
      setConfirmOpen(false);
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSuccess(null);
    setError(null);
    setConfirmOpen(true);
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Danger zone" subtitle="Actions here cannot be undone. Read everything twice before continuing." />
      <Feedback success={success} error={error} />

      <section className="rounded-xl border-2 border-danger/60 bg-danger/5 p-4">
        <div className="mb-3 flex items-center gap-2">
          <ShieldAlert className="h-5 w-5 text-danger" aria-hidden />
          <h2 className="text-base font-semibold text-danger">Erase a tenant's order data</h2>
        </div>
        <p className="mb-4 text-sm text-ink">
          This permanently deletes the order data for one tenant (data-erasure request). The tenant's account,
          store and subscription are not deleted — only their orders. There is no undo and no recovery.
        </p>
        <form onSubmit={onSubmit}>
          <Field label="Tenant ID" htmlFor="er-tenant" helper="Copy the exact tenant id from the Tenants page.">
            <Input id="er-tenant" value={tenantId} onChange={(e) => setTenantId(e.target.value)} required />
          </Field>
          <Field label="Reason" htmlFor="er-reason" helper="Recorded with the erasure for the audit trail.">
            <Textarea id="er-reason" value={reason} onChange={(e) => setReason(e.target.value)} required />
          </Field>
          <Button type="submit" variant="destructive" disabled={!tenantId.trim() || !reason.trim()}>
            Continue to confirmation
          </Button>
        </form>
      </section>

      <ConfirmDialog
        open={confirmOpen}
        title="Erase this tenant's order data?"
        body={`All order data for tenant ${tenantId.trim()} will be permanently deleted. This cannot be undone.`}
        confirmLabel="Erase order data"
        destructive
        typed="ERASE"
        busy={mut.isPending}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => mut.mutate()}
      />
    </div>
  );
}
