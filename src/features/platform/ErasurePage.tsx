import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { ShieldAlert } from "lucide-react";
import { ConfirmDialog, Field, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { formatDateTime } from "@/lib/format";
import { eraseTenantOrders } from "./api";
import { isGuid } from "./platformAccess";
import { Feedback, errText } from "./shared";

/**
 * DANGER ZONE — P-17 truth: erasure ANONYMISES customer-identifying fields
 * on orders/table sessions (name, phone, address, notes, location). Orders
 * and all financial records stay for the books. It cannot be undone, and
 * running it again is safe (idempotent).
 */
export default function ErasurePage() {
  const [tenantId, setTenantId] = useState("");
  const [reason, setReason] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mut = useMutation({
    mutationFn: () => eraseTenantOrders({ tenantId: tenantId.trim(), reason: reason.trim() || undefined }),
    onSuccess: (res) => {
      setSuccess(
        `Done. Customer details were removed from ${res.ordersAnonymised} order(s) and ${res.tableSessionsAnonymised} table session(s) at ${formatDateTime(res.erasedAtUtc)}. Order totals and payment records were kept.`,
      );
      setError(null); setConfirmOpen(false); setTenantId(""); setReason("");
    },
    onError: (e) => { setError(errText(e)); setConfirmOpen(false); },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSuccess(null); setError(null); setConfirmOpen(true);
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Danger zone" subtitle="Actions here cannot be undone. Read everything twice before continuing." />
      <Feedback success={success} error={error} />
      <section className="rounded-xl border-2 border-danger/60 bg-danger/5 p-4">
        <div className="mb-3 flex items-center gap-2">
          <ShieldAlert className="h-5 w-5 text-danger" aria-hidden />
          <h2 className="text-base font-semibold text-danger">Remove customer details from a tenant's orders</h2>
        </div>
        <p className="mb-4 text-sm text-ink">
          This removes customer names, phone numbers, addresses and notes from this tenant's orders and table
          sessions. The orders themselves stay, and order totals and payment records stay for the books — this
          does <strong>not</strong> delete orders or financial records. The tenant's account, store and
          subscription are not touched. This cannot be undone.
        </p>
        <form onSubmit={onSubmit}>
          <Field label="Tenant ID" htmlFor="er-tenant" helper="Copy the exact tenant id from the Tenants page."
            error={tenantId.trim() && !isGuid(tenantId) ? "That is not a tenant id. Copy the exact id from the Tenants page." : undefined}>
            <Input id="er-tenant" value={tenantId} onChange={(e) => setTenantId(e.target.value)} required />
          </Field>
          <Field label="Reason" htmlFor="er-reason" optional
            helper="Strongly recommended: recorded with the erasure for the audit trail (first 500 characters kept).">
            <Textarea id="er-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
          </Field>
          <Button type="submit" variant="destructive" disabled={!isGuid(tenantId)}>
            Continue to confirmation
          </Button>
        </form>
      </section>
      <ConfirmDialog
        open={confirmOpen}
        title="Remove customer details from this tenant's orders?"
        body={`Customer names, phone numbers and addresses on tenant ${tenantId.trim()}'s orders will be removed for good. Orders, totals and payment records stay. This cannot be undone.`}
        confirmLabel="Remove customer details"
        destructive
        typed="ERASE"
        busy={mut.isPending}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => mut.mutate()}
      />
    </div>
  );
}
