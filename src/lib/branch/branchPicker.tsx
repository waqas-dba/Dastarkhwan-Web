import { useEffect, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/shared";
import { useBranch } from "./BranchContext";
import { isClosedBranchStatus } from "./branchState";
import { resolveBranchIdParam } from "./branchScope";

/**
 * One branch picker source (B3, UX-012/029): the three settings pickers
 * (Delivery settings, Orders & payments, Tables & QR) and the shell
 * working-branch switcher used to disagree about "which branch am I
 * editing". Now a picker is the working branch, shown honestly:
 * - Initial value: ?branchId= deep link, else the shell working
 *   branch, else the main branch, else the first.
 * - Picking a branch updates the URL AND the shell working branch
 *   (when it is a branch this person works at), so orders/kitchen and
 *   the settings being edited name the same branch.
 * - A ?branchId= deep link to an authorized branch syncs the shell to
 *   it; switching the shell while a picker page is open moves the
 *   picker (and its URL) with it.
 * - Inside a branch workspace tab the branch is fixed instead: no
 *   picker, no shell sync — edited-vs-working is bannered there.
 * A picker branch the person does not work at (tables setup for
 * another branch) never becomes the working branch; EditedBranchNote
 * names the difference instead of hiding it.
 *
 * Dirty sub-forms: a branch switch (picker OR shell switcher) while
 * the page's branch form is unsaved never silently resets it or
 * carries its values to the other branch. The switch is held behind
 * a plain confirm naming what will be lost; a shell switch is
 * reverted until confirmed. Pages pass `dirty` + `dirtyLabel` and
 * render `switchDialog`.
 */
export interface PickerBranchOption {
  id: string;
  name: string;
  isMain?: boolean;
}

export function resolvePickerBranchId(
  paramId: string | null | undefined,
  workingId: string | null | undefined,
  options: PickerBranchOption[],
): string {
  if (paramId && options.some((b) => b.id === paramId)) return paramId;
  if (workingId && options.some((b) => b.id === workingId)) return workingId;
  return options.find((b) => b.isMain)?.id ?? options[0]?.id ?? "";
}

export function useSyncedBranchPicker(
  options: PickerBranchOption[],
  fixedBranchId?: string,
  paramFallback?: string,
  guard?: { dirty: boolean; dirtyLabel: string },
): {
  branchId: string;
  pickBranch: (branchId: string) => void;
  workingBranchId: string | null;
  workingBranchName: string | null;
  /** Confirm dialog for a held dirty switch; render it on the page. */
  switchDialog: ReactNode;
} {
  const branchCtx = useBranch();
  const [params, setParams] = useSearchParams();
  const paramId = params.get("branchId") ?? paramFallback ?? null;
  const workingId = branchCtx.selectedBranchId;
  const resolvedBranchId =
    fixedBranchId ?? resolvePickerBranchId(paramId, workingId, options);
  const authorized = (id: string) =>
    branchCtx.branches.some((b) => b.branchId === id && !isClosedBranchStatus(b.status));
  const dirty = !!guard?.dirty && !fixedBranchId;
  const [pendingSwitch, setPendingSwitch] = useState<string | null>(null);
  // While dirty, the editing branch is frozen: a shell switch flips
  // the resolved branch before effects can revert it, and keyed
  // sub-forms would remount/reset on that render. Only a confirmed
  // switch (allowedBranch) may move it.
  const frozenBranch = useRef(resolvedBranchId);
  const allowedBranch = useRef<string | null>(null);
  if (!dirty) {
    frozenBranch.current = resolvedBranchId;
    allowedBranch.current = null;
  }
  const branchId =
    dirty && resolvedBranchId !== frozenBranch.current && resolvedBranchId !== allowedBranch.current
      ? frozenBranch.current
      : resolvedBranchId;
  // Working-branch values this hook itself set (pick, deep-link sync,
  // revert, confirmed switch): the shell-switch watcher ignores them.
  const expectedWorking = useRef<string | null | undefined>(undefined);
  const selectWorking = (id: string | null) => {
    expectedWorking.current = id;
    branchCtx.selectBranch(id);
  };

  const setParam = (id: string | null) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (id) next.set("branchId", id);
        else next.delete("branchId");
        return next;
      },
      { replace: true },
    );

  const applyPick = (id: string) => {
    setParam(id);
    if (authorized(id)) selectWorking(id);
  };
  const pickBranch = (id: string) => {
    if (fixedBranchId || id === branchId) return;
    if (dirty) {
      setPendingSwitch(id);
      return;
    }
    applyPick(id);
  };

  // Deep link / picker URL naming an authorized branch: the shell
  // working branch follows, once per distinct param value.
  const syncedParam = useRef<string | null>(null);
  useEffect(() => {
    if (fixedBranchId || !paramId) return;
    if (syncedParam.current === paramId) return;
    if (!options.some((b) => b.id === paramId)) return;
    syncedParam.current = paramId;
    if (paramId !== workingId && authorized(paramId)) selectWorking(paramId);
    // authorized/selectWorking read at sync time; param+options trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fixedBranchId, paramId, options.length]);

  // Stale ?branchId= in the URL (deleted branch / old link): the
  // resolved branch already ignores it — replace the URL too, with
  // the only branch at one branch, else drop the param, so the
  // address never names a ghost branch.
  const urlParamId = params.get("branchId");
  useEffect(() => {
    if (fixedBranchId || !urlParamId || options.length === 0) return;
    if (options.some((b) => b.id === urlParamId)) return;
    setParam(resolveBranchIdParam(urlParamId, options));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fixedBranchId, urlParamId, options.length]);

  // Shell switcher moved while this picker page is open: the picker
  // (and its deep-link param) follows the new working branch — unless
  // the branch form is unsaved, when the shell switch is reverted and
  // held behind the same confirm as a picker switch.
  const prevWorking = useRef<string | null>(workingId);
  useEffect(() => {
    const prev = prevWorking.current;
    prevWorking.current = workingId;
    if (fixedBranchId || prev === workingId) return;
    if (expectedWorking.current !== undefined && workingId === expectedWorking.current) {
      expectedWorking.current = undefined;
      return;
    }
    const targetKnown = !workingId || options.some((b) => b.id === workingId);
    if (dirty && targetKnown) {
      // Hold: put the shell back where it was until the person
      // confirms losing the unsaved branch form.
      selectWorking(prev);
      prevWorking.current = prev;
      setPendingSwitch(workingId ?? "");
      return;
    }
    if (workingId && options.some((b) => b.id === workingId)) {
      if (paramId !== workingId) setParam(workingId);
    } else if (!workingId && paramId) {
      // "All branches": no single editing branch — drop the stale param
      // so the picker falls back to main/first, like a fresh visit.
      setParam(null);
    }
    // setParam/selectWorking stable enough; workingId+dirty trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fixedBranchId, workingId, dirty]);

  const currentName = options.find((b) => b.id === branchId)?.name ?? "this branch";
  const pendingName =
    pendingSwitch === ""
      ? "All branches"
      : (options.find((b) => b.id === pendingSwitch)?.name ?? "the other branch");
  const switchDialog = (
    <ConfirmDialog
      open={pendingSwitch !== null}
      title="Switch branch without saving?"
      body={`Your unsaved ${guard?.dirtyLabel ?? "changes"} for ${currentName} will be lost if you switch to ${pendingName}. Save first to keep them.`}
      confirmLabel="Switch — lose my changes"
      destructive
      onClose={() => setPendingSwitch(null)}
      onConfirm={() => {
        const target = pendingSwitch;
        setPendingSwitch(null);
        if (target === null) return;
        if (target === "") {
          allowedBranch.current = resolvePickerBranchId(null, null, options);
          selectWorking(null);
          setParam(null);
        } else {
          allowedBranch.current = target;
          applyPick(target);
        }
      }}
    />
  );

  return {
    branchId,
    pickBranch,
    workingBranchId: workingId,
    workingBranchName: branchCtx.selectedBranch?.name ?? null,
    switchDialog,
  };
}

/**
 * Edited-vs-working banner (UX-029): when the branch being edited is
 * not the shell working branch, say so in plain words and offer the
 * switch. Renders nothing when they agree. The switch is offered only
 * for a branch this person works at that is not Closed.
 */
export function EditedBranchNote({
  editedId,
  editedName,
}: {
  editedId: string;
  editedName: string;
}) {
  const branchCtx = useBranch();
  const working = branchCtx.selectedBranch;
  if (working?.branchId === editedId) return null;
  const canSwitch = branchCtx.branches.some(
    (b) => b.branchId === editedId && !isClosedBranchStatus(b.status),
  );
  return (
    <div
      className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink"
      role="note"
    >
      <span>
        Editing branch: <strong>{editedName}</strong>.{" "}
        {working ? (
          <>
            Working branch: <strong>{working.name}</strong> — orders and kitchen still show{" "}
            {working.name}.
          </>
        ) : (
          <>Working branch: <strong>All branches</strong> — orders and kitchen show every branch.</>
        )}
      </span>
      {canSwitch ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => branchCtx.selectBranch(editedId)}
        >
          Work in {editedName} instead
        </Button>
      ) : null}
    </div>
  );
}
