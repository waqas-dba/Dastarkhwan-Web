import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldAlert, Trash2 } from "lucide-react";
import { ConfirmDialog, Field, PageHeader, SectionCard } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Badge, Skeleton } from "@/components/ui/misc";
import { formatDate, formatDateTime } from "@/lib/format";
import { eraseTenantOrders, getTenant, listErasureLog, type TenantDto } from "./api";
import { TenantPicker } from "./pickers";
import { P, isGuid, usePlatformAccess } from "./platformAccess";
import { Feedback, errText } from "./shared";

/**
 * DANGER ZONE — erasure ANONYMISES customer-identifying fields on
 * orders/table sessions (name, phone, address, notes, location). Orders
 * and all financial records stay for the books. It cannot be undone, and
 * running it again is safe (idempotent).
 *
 * Identity before intent: the tenant is picked from search results and
 * its name, status and joining date are echoed back — in the form and
 * again in the typed confirmation — so a wrong-but-valid id can never
 * silently erase the wrong business. Roles that cannot search tenants
 * (no tenants.platform) fall back to an id plus a support-read echo when
 * they hold platform.support.read; with neither, the screen says plainly
 * that the identity cannot be checked here.
 */
export default function ErasurePage() {
  const qc = useQueryClient();
  const { can } = usePlatformAccess();
  const canSearchTenants = can(P.tenantsPlatform);
  const canSupportRead = can(P.supportRead);
  const [picked, setPicked] = useState<TenantDto | null>(null);
  const [fallbackId, setFallbackId] = useState("");
  const [reason, setReason] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Fallback identity echo: resolve a pasted id through the support read.
  const fallbackDetail = useQuery({
    queryKey: ["platform", "tenant", fallbackId.trim(), "erasure-echo"],
    queryFn: () => getTenant(fallbackId.trim()),
    enabled: !canSearchTenants && canSupportRead && isGuid(fallbackId),
  });
  const echoed: TenantDto | null = picked ?? fallbackDetail.data?.tenant ?? null;
  const tenantId = picked?.id ?? fallbackId.trim();
  const identityKnown = !!echoed;
  const canContinue =
    isGuid(tenantId) && reason.trim().length > 0
    && (canSearchTenants ? identityKnown : !canSupportRead || identityKnown);
  const erasureLog = useQuery({
    queryKey: ["platform", "erasure-log"],
    queryFn: listErasureLog,
  });

  const mut = useMutation({
    mutationFn: () => eraseTenantOrders({ tenantId, reason: reason.trim() || undefined }),
    onSuccess: (res) => {
      setSuccess(
        `Done for ${echoed ? `"${echoed.name}"` : `tenant ${res.tenantId}`}. Customer details were removed from ${res.ordersAnonymised} order(s) and ${res.tableSessionsAnonymised} table session(s) at ${formatDateTime(res.erasedAtUtc)}. Order totals and payment records were kept.`,
      );
      setError(null);
      setConfirmOpen(false);
      setPicked(null);
      setFallbackId("");
      setReason("");
      void qc.invalidateQueries({ queryKey: ["platform", "erasure-log"] });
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

  const identityLine = echoed
    ? `"${echoed.name}" (${echoed.status}, joined ${formatDate(echoed.createdAt)}, id ${echoed.id})`
    : `tenant id ${tenantId} — identity NOT checked on this screen`;

  return (
    <div className="space-y-4">
      <PageHeader icon={<Trash2 />}
        title="Danger zone"
        subtitle="Actions here cannot be undone. Check the business name twice before continuing."
      />
      <Feedback success={success} error={error} />
      <section className="rounded-card border-2 border-danger/60 bg-danger/5 p-4">
        <div className="mb-3 flex items-center gap-2">
          <ShieldAlert className="h-5 w-5 text-danger" aria-hidden />
          <h2 className="text-base font-semibold text-danger">
            Remove customer details from a business's orders
          </h2>
        </div>
        <p className="mb-4 text-sm text-ink">
          This removes customer names, phone numbers, addresses and notes from this business's
          orders and table sessions. The orders themselves stay, and order totals and payment
          records stay for the books — this does <strong>not</strong> delete orders or financial
          records. The business's account, store and subscription are not touched. This cannot be
          undone.
        </p>
        <form onSubmit={onSubmit}>
          {canSearchTenants ? (
            <TenantPicker
              idPrefix="er-tenant"
              label="Business whose customer details will be removed"
              helper="Search by business name and pick the exact business. Its details are shown back to you before you confirm."
              value={picked}
              onChange={setPicked}
            />
          ) : (
            <>
              <Field
                label="Tenant ID"
                htmlFor="er-tenant"
                helper={
                  canSupportRead
                    ? "Your role cannot search businesses, so paste the tenant id — its name and details will be shown back to you before you can continue."
                    : "Your role cannot search businesses or read tenant details, so the identity cannot be checked on this screen. Double-check this id against the request before continuing."
                }
                error={
                  fallbackId.trim() && !isGuid(fallbackId)
                    ? "That is not a tenant id."
                    : undefined
                }
              >
                <Input
                  id="er-tenant"
                  value={fallbackId}
                  onChange={(e) => setFallbackId(e.target.value)}
                  required
                />
              </Field>
              {canSupportRead && isGuid(fallbackId) ? (
                fallbackDetail.isLoading ? (
                  <Skeleton className="mb-3 h-14 w-full" />
                ) : fallbackDetail.isError ? (
                  <p className="mb-3 text-sm font-medium text-danger" role="alert">
                    No business could be loaded for that id — check it and try again. Erasure stays
                    blocked until the business is shown here.
                  </p>
                ) : echoed ? (
                  <p
                    className="mb-3 rounded-card border border-brand/50 bg-brand-soft/50 px-3 py-2 text-sm"
                    role="status"
                  >
                    <span className="font-semibold text-ink">{echoed.name}</span>{" "}
                    <Badge tone={echoed.status === "Active" ? "success" : "warning"}>
                      {echoed.status}
                    </Badge>
                    <span className="block text-muted">
                      Joined {formatDate(echoed.createdAt)}
                      {echoed.statusReason ? ` · ${echoed.statusReason}` : ""}
                    </span>
                    <span className="block break-all font-mono text-xs text-muted">{echoed.id}</span>
                  </p>
                ) : null
              ) : null}
            </>
          )}
          <Field
            label="Reason (required)"
            htmlFor="er-reason"
            helper="Required: recorded with the erasure for the audit trail (first 500 characters kept)."
          >
            <Textarea
              id="er-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={500}
            />
          </Field>
          <Button type="submit" variant="destructive" disabled={!canContinue}>
            Continue to confirmation
          </Button>
          {canSearchTenants && !picked ? (
            <p className="mt-2 text-sm text-muted">
              Pick the business first — the confirmation names it, so you can be sure it is the
              right one.
            </p>
          ) : null}
        </form>
      </section>
      <SectionCard ariaLabel="Erasure log" variant="stat" className="mt-4 mb-0">
        <h2 className="mb-2 text-base font-semibold">Recent erasures</h2>
        {erasureLog.isLoading ? <Skeleton className="h-10 w-full" />
        : erasureLog.isError ? <p className="text-sm text-danger" role="alert">The erasure log could not be loaded.</p>
        : (erasureLog.data ?? []).length === 0 ? <p className="text-sm text-muted">No erasures recorded yet.</p>
        : (
          <ul className="space-y-1 text-sm">
            {(erasureLog.data ?? []).slice(0, 20).map((row) => (
              <li key={row.id}>
                {formatDateTime(row.erasedAtUtc)} · tenant {row.tenantId} · {row.ordersAnonymised} order(s)
                {row.reason ? ` · ${row.reason}` : ""}
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
      <ConfirmDialog
        open={confirmOpen}
        title={echoed ? `Remove customer details for "${echoed.name}"?` : "Remove customer details?"}
        body={`Customer names, phone numbers and addresses on orders belonging to ${identityLine} will be removed for good. Orders, totals and payment records stay. ${reason.trim() ? `Reason recorded: "${reason.trim()}"` : "No reason will be recorded."} This cannot be undone.`}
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
