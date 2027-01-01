import { useMemo, useState } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { PauseCircle, PlayCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { ErrorState, SuccessNote, problemMessage } from "@/components/shared";
import { PERM } from "@/lib/permissions";
import { usePermissions } from "@/lib/auth/useSession";
import { useBranch } from "@/lib/branch/BranchContext";
import { storeApi, type BranchDto } from "@/features/store-admin/api";
import {
  PAUSE_CHOICES,
  branchIsActive,
  branchIsPaused,
  customerPausePreview,
  pauseBackLabel,
  pauseUntil,
  type PauseChoice,
} from "./pauseOrders";

/**
 * Pause orders Today shortcut (owner 2027-01-01). Contextual:
 * only owner/manager (store.manage whole-business) or a branch
 * manager (branches.manage in that branch) sees it, only for an
 * Active branch, and it is absent while the plan is known blocked
 * (the plan banner already names that state; the server still
 * refuses for staff who cannot read the plan). Paused branches
 * show Resume + the back time instead of Pause.
 */
export default function PauseOrdersShortcut({
  planBlocked,
  knownBranches,
}: {
  planBlocked: boolean;
  /** Branch rows Today already loaded (shop card); avoids a second
   *  read for owners. Branch managers fetch their branch below. */
  knownBranches?: BranchDto[];
}) {
  const queryClient = useQueryClient();
  const perms = usePermissions();
  const branchCtx = useBranch();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [choice, setChoice] = useState<PauseChoice>("1h");
  const [reason, setReason] = useState("");
  const [pickedBranchId, setPickedBranchId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const manageableIds = useMemo(
    () =>
      branchCtx.branches
        .filter(
          (b) =>
            perms.canTenant(PERM.storeManage) ||
            (typeof perms.canInBranch === "function"
              ? perms.canInBranch(PERM.branchesManage, b.branchId)
              : b.permissions.includes(PERM.branchesManage)),
        )
        .map((b) => b.branchId),
    // perms helpers are recreated each render; branch list + access
    // identity are the real inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [branchCtx.branches, perms.access],
  );

  const known = useMemo(() => {
    const map = new Map<string, BranchDto>();
    for (const b of knownBranches ?? []) if (manageableIds.includes(b.id)) map.set(b.id, b);
    return map;
  }, [knownBranches, manageableIds]);
  const missingIds = manageableIds.filter((id) => !known.has(id));

  const fetched = useQueries({
    queries: missingIds.map((id) => ({
      queryKey: ["store", "branches", id],
      queryFn: () => storeApi.getBranch(id),
      enabled: !planBlocked,
      retry: false,
    })),
  });

  if (planBlocked || manageableIds.length === 0) return null;

  const rows: BranchDto[] = [
    ...known.values(),
    ...fetched.flatMap((q) => (q.data ? [q.data] : [])),
  ].filter(branchIsActive);
  // Nothing loaded yet (or every read refused): claim nothing.
  if (rows.length === 0) return null;

  const pausedRows = rows.filter((b) => branchIsPaused(b));
  const openRows = rows.filter((b) => !branchIsPaused(b));
  const dialogBranch =
    openRows.find((b) => b.id === pickedBranchId) ??
    openRows.find((b) => b.id === branchCtx.selectedBranchId) ??
    openRows[0];
  const until = dialogBranch ? pauseUntil(choice, new Date(), dialogBranch.timezone) : null;

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["store", "branches"] });
    await queryClient.invalidateQueries({ queryKey: ["store"] });
  };

  const run = async (fn: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await fn();
      setMsg(done);
      setDialogOpen(false);
      setReason("");
      await refresh();
    } catch (e) {
      setErr(problemMessage(e));
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="contents">
      <div className="flex flex-wrap items-center gap-2">
        {pausedRows.map((b) => {
          const back = pauseBackLabel(b.pausedUntilUtc, b.timezone);
          return (
            <span
              key={b.id}
              className="inline-flex flex-wrap items-center gap-2 rounded-control border border-warning/50 bg-warning-soft px-3 py-1.5 text-sm font-medium text-ink"
              role="status"
            >
              <PauseCircle className="h-[18px] w-[18px] shrink-0 text-warning" aria-hidden />
              Orders paused at {b.name}
              {back ? <> · back {back} by themselves</> : <> · until you turn them back on</>}
              <Button
                variant="outline"
                size="sm"
                className="min-h-touch lg:min-h-control"
                disabled={busy}
                aria-label={`Resume orders at ${b.name}`}
                onClick={() =>
                  void run(
                    () => storeApi.resumeBranch(b.id),
                    `Orders are on again at ${b.name}.`,
                  )
                }
              >
                <PlayCircle className="h-4 w-4" aria-hidden /> Resume orders
              </Button>
            </span>
          );
        })}
        {openRows.length > 0 ? (
          <button
            type="button"
            className="flex min-h-touch items-center justify-center gap-2 rounded-control border border-warning/50 bg-warning-soft/50 px-3 text-sm font-medium text-ink hover:bg-warning-soft lg:min-h-[42px]"
            onClick={() => {
              setErr(null);
              setPickedBranchId(
                openRows.find((b) => b.id === branchCtx.selectedBranchId)?.id ??
                  openRows[0]?.id ??
                  null,
              );
              setDialogOpen(true);
            }}
          >
            <PauseCircle className="h-[18px] w-[18px] shrink-0 text-warning" aria-hidden />
            Pause orders
          </button>
        ) : null}
      </div>
      {msg ? (
        <div className="mt-2" aria-live="polite">
          <SuccessNote>{msg}</SuccessNote>
        </div>
      ) : null}
      {err && !dialogOpen ? (
        <div className="mt-2">
          <ErrorState message={err} />
        </div>
      ) : null}

      <Dialog
        open={dialogOpen && !!dialogBranch}
        onClose={() => setDialogOpen(false)}
        title="Pause orders"
        footer={
          <>
            <Button
              variant="outline"
              className="min-h-touch lg:min-h-control"
              disabled={busy}
              onClick={() => setDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              className="min-h-touch lg:min-h-control"
              disabled={busy || !dialogBranch}
              onClick={() =>
                dialogBranch &&
                void run(
                  () =>
                    storeApi.pauseBranch(
                      dialogBranch.id,
                      until ? until.toISOString() : null,
                      reason,
                    ),
                  until
                    ? `Orders paused at ${dialogBranch.name}. They start again by themselves.`
                    : `Orders paused at ${dialogBranch.name} until you turn them back on.`,
                )
              }
            >
              {busy ? "Please wait…" : "Pause orders"}
            </Button>
          </>
        }
      >
        {dialogBranch ? (
          <div className="space-y-4">
            {openRows.length > 1 ? (
              <div>
                <span className="mb-1 block text-sm font-semibold">Branch</span>
                <Select
                  id="pause-branch"
                  aria-label="Branch"
                  value={dialogBranch.id}
                  onChange={(e) => setPickedBranchId(e.target.value)}
                >
                  {openRows.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </Select>
              </div>
            ) : (
              <p className="text-sm text-muted">
                New orders stop at <strong className="text-ink">{dialogBranch.name}</strong>.
                Orders already placed keep going.
              </p>
            )}
            <fieldset>
              <legend className="mb-2 text-sm font-semibold">Pause for how long?</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {PAUSE_CHOICES.map((c) => (
                  <label
                    key={c.id}
                    htmlFor={`pause-duration-${c.id}`}
                    aria-label={`${c.label}. ${c.hint}`}
                    className={`flex min-h-touch cursor-pointer items-start gap-2 rounded-control border px-3 py-2 ${
                      choice === c.id
                        ? "border-brand bg-brand-soft/60"
                        : "border-line bg-surface hover:bg-brand-soft/40"
                    }`}
                  >
                    <input
                      id={`pause-duration-${c.id}`}
                      type="radio"
                      name="pause-duration"
                      value={c.id}
                      checked={choice === c.id}
                      onChange={() => setChoice(c.id)}
                      className="mt-1 h-4 w-4 shrink-0 accent-[rgb(var(--color-brand))]"
                    />
                    <span>
                      <span className="block text-sm font-semibold">{c.label}</span>
                      <span className="block text-xs text-muted">{c.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div>
              <label htmlFor="pause-reason" className="mb-1 block text-sm font-semibold">
                Note for your team <span className="font-normal text-muted">(optional)</span>
              </label>
              <Input
                id="pause-reason"
                value={reason}
                maxLength={200}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Example: kitchen break, too many orders"
              />
              <p className="mt-1 text-xs text-muted">Customers do not see this note.</p>
            </div>
            <div className="rounded-control border border-line bg-bg/60 px-3 py-2" role="note">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                Customers will see
              </p>
              <p className="mt-0.5 text-sm font-medium text-ink">
                {customerPausePreview(until, dialogBranch.timezone)}
              </p>
              <p className="mt-1 text-sm text-muted">
                {until
                  ? `Orders start again by themselves ${pauseBackLabel(until, dialogBranch.timezone) ?? ""} — you do not need to come back. You can also resume early from Today.`
                  : "Orders stay paused until you press Resume orders on Today."}
              </p>
            </div>
            {err ? <ErrorState message={err} /> : null}
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
