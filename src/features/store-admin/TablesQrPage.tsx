import { useCallback, useEffect, useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { SkeletonPage } from "@/components/ui/misc";
import {
  ErrorState,
  Field,
  PageHeader,
  SaveStatus,
  SectionCard,
  SuccessNote,
  problemMessage,
} from "@/components/shared";
import { qk } from "@/lib/api/queryKeys";
import { usePermissions } from "@/lib/auth/useSession";
import { useBusyGuard } from "@/features/catalog/catalogUi";
import { useUnsavedGuard } from "@/components/shared/unsavedGuard";
import { storeApi } from "./api";
import { BranchTablesTab } from "./BranchDetailPage";
import { DineInVerificationSection } from "./DineInVerificationSection";
import type { StoreTabPageProps } from "./storeTabs";
import { EditedBranchNote, useSyncedBranchPicker } from "@/lib/branch/branchPicker";
import { useBranch } from "@/lib/branch/BranchContext";

/**
 * Tables & QR codes (owner prototype 2027-01-02): tables, print-same
 * QR cards, pause/resume, ordering toggle + advanced location check,
 * table-session lifetime. Shop/branch QR codes are NOT here — table
 * cards only, so nobody confuses the codes. One editor, two entry
 * points: Shop tab (searchable branch dropdown; a manager sees
 * assigned branches only) and the branch tab (branch fixed). Floor
 * operations stay on Tables. Table setup is tables.manage in the
 * branch being edited OR whole-business store.manage; Change QR /
 * Stop QR are owner-only (store.manage) under Advanced.
 */
export default function TablesQrPage({ embedded = false, onDirtyChange, fixedBranchId, readOnly = false }: StoreTabPageProps = {}) {
  const queryClient = useQueryClient();
  const { can, canTenant, canInBranch } = usePermissions();
  const branchCtx = useBranch();
  const canManageStore = canTenant(PERM.storeManage) && !readOnly;
  const { busy, guard } = useBusyGuard();
    const store = useQuery({ queryKey: qk.store, queryFn: storeApi.getStore, retry: false });
  const branches = useQuery({ queryKey: qk.branches, queryFn: storeApi.listBranches, retry: false });
  const summaries = useQuery({
    queryKey: ["store", "branch-summaries"],
    queryFn: storeApi.listBranchSummaries,
    enabled: branches.isError,
    retry: false,
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [lifetime, setLifetime] = useState("");

  const branchItems = branches.data?.items ?? [];
  const summaryItems = summaries.data ?? [];
  const allOptions =
    branchItems.length > 0
      ? branchItems.map((b) => ({ id: b.id, name: b.name, isMain: b.isMain }))
      : summaryItems.map((b) => ({ id: b.id, name: b.name, isMain: b.isMain }));
  // A branch manager sees assigned branches only (their tables.manage
  // branches); the owner sees every branch. A fixed branch (branch
  // workspace tab) always resolves its own name.
  const options = fixedBranchId || canTenant(PERM.storeManage)
    ? allOptions
    : allOptions.filter(
        (b) =>
          canInBranch(PERM.tablesManage, b.id) &&
          branchCtx.branches.some((x) => x.branchId === b.id),
      );
  // Mirror of the branch forms' dirty state for the switch guard
  // (lifetime/verification dirty is derived from the picked branch,
  // so it feeds back into the picker one render later).
  const [formDirty, setFormDirty] = useState(false);
  // B3: one picker source (shell working branch; deep link wins on
  // arrival). Inside a branch workspace tab the branch is fixed.
  const picker = useSyncedBranchPicker(options, fixedBranchId, undefined, {
    dirty: formDirty,
    dirtyLabel: "table settings",
  });
  const branchId = picker.branchId;
  // Per-branch gate: the branch being edited decides, never the
  // working branch's effective set.
  const canManageTables =
    (canInBranch(PERM.tablesManage, branchId) || canTenant(PERM.storeManage)) && !readOnly;
  const branch = branchItems.find((b) => b.id === branchId);
  const lifetimeDirty =
    !!branch && lifetime !== "" && lifetime !== String(branch.tableSessionLifetimeHours ?? 12);
  // One unsaved-changes guard for the whole page (dialog standard):
  // the table-lifetime form and the dine-in location check share it.
  const [verificationDirty, setVerificationDirty] = useState(false);
  const onVerificationDirty = useCallback((dirty: boolean) => {
    setVerificationDirty(dirty);
  }, []);
  const unsavedLifetimeDialog = useUnsavedGuard((lifetimeDirty || verificationDirty) && !busy, !embedded);
  useEffect(() => {
    setFormDirty(lifetimeDirty || verificationDirty);
    onDirtyChange?.(lifetimeDirty || verificationDirty);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- report value only
  }, [lifetimeDirty, verificationDirty]);

  const lifetimeBranchRef = useRef<string | null>(null);
  useEffect(() => {
    if (!branch) return;
    if (lifetimeBranchRef.current !== branch.id) {
      // Branch switch always loads that branch's own value — never carry
      // the previous branch's unsaved lifetime across.
      lifetimeBranchRef.current = branch.id;
      setLifetime(String(branch.tableSessionLifetimeHours ?? 12));
    } else if (!lifetimeDirty) {
      setLifetime(String(branch.tableSessionLifetimeHours ?? 12));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branch?.id, branch?.tableSessionLifetimeHours]);

  if (branches.isLoading) return <SkeletonPage />;
  if (options.length === 0 && (branches.isError || summaries.isError) && !can(PERM.storeView) && !can(PERM.catalogView))
    return (
      <div>
        <PageHeader title="Tables & QR codes" scope="Editing branch: branch list could not be read" subtitle="Set up table areas, tables and QR codes." />
        <p className="text-sm text-muted">
          Your sign-in can manage tables, but it cannot read the branch list, so table setup cannot
          open here. Ask the shop owner to add shop viewing to your role. Open tables and bills are
          on the{" "}
          <Link className="font-semibold text-brand" to="/app/tables">Tables screen</Link>.
        </p>
      </div>
    );
  if (options.length === 0 && (branches.isError || summaries.isError))
    return (
      <ErrorState
        message={problemMessage(branches.error ?? summaries.error)}
        onRetry={() => {
          void branches.refetch();
          void summaries.refetch();
        }}
      />
    );

  const run = (fn: () => Promise<unknown>, ok: string) =>
    guard(async () => {
      setErr(null);
      setMsg(null);
      try {
        await fn();
        setMsg(ok);
        await queryClient.invalidateQueries({ queryKey: qk.branches });
        if (branchId) await queryClient.invalidateQueries({ queryKey: qk.branch(branchId) });
      } catch (e) {
        setErr(problemMessage(e));
      }
    });

  return (
    <div>
      {embedded ? null : (
        <PageHeader
          title="Tables & QR codes"
          scope={`Editing branch: ${options.find((b) => b.id === branchId)?.name ?? "none found yet"}`}
          subtitle="The one home for table areas, tables and QR codes. Open tables and bills are on the Tables screen."
        />
      )}
      {msg ? (
        <div className="mb-4">
          <SuccessNote>{msg}</SuccessNote>
        </div>
      ) : null}
      {err ? (
        <div className="mb-4">
          <ErrorState message={err} />
        </div>
      ) : null}

      {options.length === 0 ? (
        <p className="text-sm text-muted">Add a branch first — tables belong to a branch.</p>
      ) : (
        <>
          {!fixedBranchId && options.length > 1 ? (
            <Field label="Branch" htmlFor="tablesBranch">
              <Select id="tablesBranch" value={branchId} onChange={(e) => picker.pickBranch(e.target.value)}>
                {options.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                    {b.isMain ? " (main branch)" : ""}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          {!fixedBranchId ? (
            <>
              <EditedBranchNote
                editedId={branchId}
                editedName={options.find((b) => b.id === branchId)?.name ?? "this branch"}
              />
            </>
          ) : null}
          {!canManageTables && !readOnly ? (
            <p className="mb-3 text-sm text-muted" role="note">
              You can see tables at this branch, but changing them needs table
              managing at this branch. Pick a branch you manage tables at, or
              ask the owner.
            </p>
          ) : null}
          <BranchTablesTab
            branchId={branchId}
            branchName={options.find((b) => b.id === branchId)?.name}
            storeName={store.data?.name ?? "Our shop"}
            readOnly={!canManageTables}
            isOwner={canTenant(PERM.storeManage) && !readOnly}
          />
          {canManageTables || readOnly ? (
            <DineInVerificationSection
              key={branchId}
              branchId={branchId}
              branchName={options.find((b) => b.id === branchId)?.name ?? "this branch"}
              branchLatitude={branch?.latitude ?? null}
              branchLongitude={branch?.longitude ?? null}
              canManage={canManageTables}
              canManageShop={canTenant(PERM.storeManage)}
              canOpenPin={can(PERM.storeView)}
              onDirtyChange={onVerificationDirty}
            />
          ) : null}
          {branch && canTenant(PERM.storeManage) ? (
            <SectionCard title="Table setting — this branch">
              <Field
                label="How long a table stays open (hours)"
                htmlFor="lifetime"
                helper="Empty tables close after this time. Tables with unpaid food stay open for staff to settle. Default: 12 hours."
              >
                <Input
                  id="lifetime"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={24}
                  value={lifetime}
                  disabled={!canManageStore}
                  onChange={(e) => setLifetime(e.target.value)}
                  className="max-w-52"
                />
              </Field>
              {canManageStore ? (
              <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="outline"
                disabled={busy || !lifetimeDirty}
                onClick={() => {
                  const hours = Number(lifetime);
                  if (!Number.isInteger(hours) || hours < 1 || hours > 24) {
                    setErr("How long a table stays open must be a whole number of hours from 1 to 24.");
                    return;
                  }
                  void run(() => storeApi.updateSessionSettings(branch.id, hours), "Table setting saved.");
                }}
              >
                {busy ? "Saving…" : "Save table setting"}
              </Button>
              <SaveStatus state={busy ? "saving" : lifetimeDirty ? "unsaved" : "pristine"} what="Table setting" />
              </div>
              ) : null}
            </SectionCard>
          ) : null}
          {unsavedLifetimeDialog}
          {picker.switchDialog}
          <p className="mt-4 text-sm text-muted">
            Working the floor?{" "}
            <Link className="font-semibold text-brand" to="/app/tables">
              Go to Tables
            </Link>{" "}
            for open tables and bills.
          </p>
        </>
      )}
    </div>
  );
}
