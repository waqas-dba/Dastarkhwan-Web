import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useT } from "@/lib/messages/messages";
import { workflowMessages } from "@/lib/messages/workflows";
import { PERM } from "@/lib/permissions";
import { Link, useNavigate, useLocation, useSearchParams } from "react-router-dom";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Copy, GripVertical, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, Chip, SkeletonPage } from "@/components/ui/misc";
import { ErrorState, InlineField, PageHeader, SuccessNote, ConfirmDialog, TabTools, problemMessage, SectionCard, ListCard, Alert } from "@/components/shared";
import { Dialog } from "@/components/ui/dialog";
import { Checklist, stickyActionBarContentClass, type ChecklistItem as GuidanceItem } from "@/components/shared/guidance";
import { money } from "@/lib/format";
import { usePermissions } from "@/lib/auth/useSession";
import { storeApi, type BranchSummaryDto } from "@/features/store-admin/api";
import { PlanMenuNote, useDealsNotEntitled, useMenuPlanBlocked } from "./PlanMenuNote";
import {
  catalogApi,
  productWriteBody,
  publishAffectedMenusForProducts,
  type MenuDetail,
  type MenuItemWrite,
  type MenuDto,
  type MenuItemDto,
  type MenuSectionDto,
  type ProductDto,
  type PublishCheckResult,
} from "./api";
import {
  buildDragReorderPayload,
  buildReorderPayload,
  buildSectionDragReorderPayload,
  branchStatusWord,
  builderItemMatches,
  groupItemsBySection,
  draftAgeWords,
  publishChangeSummary,
  publishCheckSummary,
  publishWarningTexts,
  sortBuilderItems,
  type BuilderFilter,
  type BuilderSort,
  builderDisplayPrice,
  builderHasVariants,
  builderPriceLeg,
  CATALOG_LIMITS,
  onePricePlan,
  chunk,
  isArchivedMenu,
  menuBranchLabel,
  nextDisplayOrder,
  overrideDiffers,
  parseMoney,
  isBulkPartialError,
  isConcurrencyConflict,
  CONFLICT_MESSAGE,
  runBulkBatches,
  shouldAutoPublish,
  planBulkPrice,
  primaryPublishedMenuId,
  publishBarState,
  publishFailureMessage,
  remainingSuggestions,
  sortByDisplayOrder,
  type BulkPriceBatch,
} from "./menuLogic";
import { mediaSrcSet, resolveMediaUrl } from "@/lib/mediaUrl";
import { AvailabilitySwitch, ExportMenuButton, invalidateCatalogAndStorefront, PublishBar, SeeAsCustomerLink, useUnsavedGuard, useZeroPriceConfirm } from "./catalogUi";
import { extraChoiceNamesByProduct } from "./extraChoices";

/** Shared empty group (stable identity for memoised lookups). */
const EMPTY_ITEMS: MenuItemDto[] = [];
import { DealBadge, DealComponentsLine, DiscountBadge, type DeleteProductResult } from "./productForm";

/**
 * "Your menu" — one screen, plain words.
 *
 * Groups hold foods. Two big actions: + Add food, + Add group. Everything
 * else (sizes, extras, branch prices, copying, bulk changes) sits behind
 * plainly labelled secondary actions. Publication rule (FE-01): a menu
 * that is already live stays live — changes republish it straight away,
 * because the backend only serves the published snapshot. A menu that is
 * not live yet (draft or taken offline) is NEVER put live by an edit;
 * only "Put live now" publishes it.
 */
export default function MenuBuilderPage() {
  const t = useT(workflowMessages);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isLoading: accessLoading, canTenant } = usePermissions();
  // D-146F: without the plan's online-menu feature every catalog write is
  // refused server-side, so write actions pause up front (reads stay).
  const planBlocked = useMenuPlanBlocked();
  const canManage = canTenant(PERM.catalogManage) && !planBlocked;
  const menus = useQuery({ queryKey: ["catalog", "menus", "all"], queryFn: catalogApi.listAllMenus });
  const defaultMenu = useQuery({ queryKey: ["catalog", "menus", "default"], queryFn: catalogApi.getDefaultMenu });
  const branches = useQuery({ queryKey: ["store", "branches", "summary"], queryFn: storeApi.listBranchSummaries });
  const [searchParams] = useSearchParams();
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get("menuId"));
  const menuId = selectedId ?? defaultMenu.data?.id ?? null;
  const detail = useQuery({
    queryKey: ["catalog", "menu", menuId],
    queryFn: () => catalogApi.getMenu(menuId as string),
    enabled: !!menuId,
  });
  // Success note carried from Save & close in the food editor.
  const location = useLocation();
  const [msg, setMsg] = useState<string | null>(
    (location.state as { savedNote?: string } | null)?.savedNote ?? null,
  );
  const [err, setErr] = useState<string | null>(null);
  const [archiveConfirm, setArchiveConfirm] = useState(false);
  const [unpublishConfirm, setUnpublishConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [publishRetry, setPublishRetry] = useState(false);
  // Publish flow: check first (problems linked to the food/group),
  // then a confirmation summary, then Put live. A failure keeps the
  // previous live menu and says so in the dialog.
  const [publishCheck, setPublishCheck] = useState<PublishCheckResult | null>(null);
  const [publishCheckOpen, setPublishCheckOpen] = useState(false);
  const [publishCheckLoading, setPublishCheckLoading] = useState(false);
  const [publishCheckError, setPublishCheckError] = useState<string | null>(null);
  const [publishFailed, setPublishFailed] = useState(false);
  const loadPublishCheck = () => {
    if (!menuId) return;
    setPublishCheckLoading(true);
    setPublishCheckError(null);
    void catalogApi
      .publishCheck(menuId)
      .then((result) => setPublishCheck(result))
      .catch((e) => setPublishCheckError(problemMessage(e)))
      .finally(() => setPublishCheckLoading(false));
  };
  const openPublishCheck = () => {
    if (!menuId) return;
    setPublishCheckOpen(true);
    setPublishFailed(false);
    setPublishCheck(null);
    loadPublishCheck();
  };
  const confirmPublish = () => {
    void run(async () => undefined, "Your menu is live.", { explicitPublish: true }).then((r) => {
      if (r.published) {
        setPublishCheckOpen(false);
        setPublishCheck(null);
      } else {
        // Not live: customers still see the previous menu. Re-run the
        // check so the dialog shows current problems, not stale ones.
        setPublishFailed(true);
        loadPublishCheck();
      }
    });
  };
  const [showReload, setShowReload] = useState(false);
  const [builderDirty, setBuilderDirty] = useState(false);
  // Unpublished edits made in this session, for the publish bar count.
  // The backend only reports hasUnpublishedChanges (a boolean), so a
  // count from before this session is never invented.
  const [sessionChanges, setSessionChanges] = useState(0);
  // The count belongs to the menu being edited: switching, creating,
  // copying or closing a menu starts a fresh count for the new menu —
  // edits made on the previous menu must not inflate this one's bar.
  useEffect(() => {
    setSessionChanges(0);
  }, [menuId]);
  const [pendingMenuId, setPendingMenuId] = useState<string | null>(null);
  const unsavedDialog = useUnsavedGuard(builderDirty);
  useEffect(() => {
    if (selectedId && menus.data && !menus.data.some((m) => m.id === selectedId))
      setSelectedId(null);
  }, [selectedId, menus.data]);

  const refresh = async () => {
    await invalidateCatalogAndStorefront(queryClient);
  };

  /**
   * Run a change, then put it live for customers immediately.
   * Returns whether the change itself saved, so panels stay open with the
   * owner's input intact when it did not. A publish failure is reported
   * honestly: customers still see the previous menu (see
   * publishFailureMessage). Product-level edits also republish every
   * other live menu they touched (publishAffected).
   */
  const run: RunFn = async (fn, ok, opts) => {
    // FE-02: one change at a time — a double-tap never creates duplicates.
    if (busyRef.current) return { ok: false, published: false };
    busyRef.current = true;
    setBusy(true);
    setErr(null);
    setMsg(null);
    setPublishRetry(false);
    setShowReload(false);
    try {
      let extra: unknown;
      try {
        extra = await fn();
      } catch (e) {
        opts?.onError?.();
        if (isConcurrencyConflict(e)) {
          setErr(CONFLICT_MESSAGE);
          setShowReload(true);
        } else {
          setErr(problemMessage(e));
        }
        await refresh();
        return { ok: false, published: false };
      }
      const okText = typeof extra === "string" && extra ? extra : ok;
      const wasPublished = detail.data?.menu.isPublished ?? false;
      // FE-01: only an already-live menu auto-republishes. Draft/offline
      // menus stay not live until the explicit "Put live now".
      const shouldPublish =
        opts?.publish !== false && !!menuId && (opts?.explicitPublish === true || shouldAutoPublish(detail.data?.menu));
      if (!shouldPublish) {
        if (opts?.publish !== false && !opts?.explicitPublish)
          setSessionChanges((n) => n + (opts?.changeCount ?? 1));
        let note = okText;
        if (opts?.publish !== false && menuId && !wasPublished && !opts?.noLiveClaim) {
          note +=
            " This menu is not live yet, so customers do not see this — tap “Put live now” when you are ready.";
        }
        if (opts?.publishAffectedProductIds?.length) {
          const outcome = await publishAffectedMenusForProducts(opts.publishAffectedProductIds, menuId ?? undefined);
          if (outcome.published.length > 0) note += ` Also updated live: ${outcome.published.join(", ")}.`;
          for (const f of outcome.failed)
            note += ` “${f.name}” could not go live: ${publishFailureMessage(f.error, f.wasPublished)}`;
          for (const warning of outcome.warnings) note += ` Please check: ${warning}`;
        }
        setMsg(note);
        await refresh();
        return { ok: true, published: false };
      }
      let publishWarnings: string[] = [];
      try {
        const publishedMenu = opts?.explicitPublish
          ? await catalogApi.publishMenu(menuId as string, detail.data?.menu.concurrencyStamp ?? null)
          : await catalogApi.publishMenu(menuId as string);
        publishWarnings = [...(publishedMenu.warnings ?? [])];
        if (publishedMenu.servingWarning) publishWarnings.push(publishedMenu.servingWarning);
      } catch (e) {
        if (!opts?.explicitPublish) setSessionChanges((n) => n + (opts?.changeCount ?? 1));
        let note = `${okText} ${publishFailureMessage(e, wasPublished)}`;
        if (opts?.availability) {
          note += " Until putting it live succeeds, customers can still order it.";
        }
        setErr(note);
        setPublishRetry(true);
        await refresh();
        return { ok: true, published: false };
      }
      setSessionChanges(0);
      let note = opts?.noLiveClaim ? okText : `${okText} Customers see it now.`;
      if (opts?.publishAffectedProductIds?.length) {
        const outcome = await publishAffectedMenusForProducts(opts.publishAffectedProductIds, menuId as string);
        if (outcome.published.length > 0) note += ` Also updated live: ${outcome.published.join(", ")}.`;
        for (const f of outcome.failed) {
          note += ` “${f.name}” could not go live: ${publishFailureMessage(f.error, f.wasPublished)}`;
        }
        for (const warning of outcome.warnings)
          if (!publishWarnings.includes(warning)) publishWarnings.push(warning);
      }
      for (const warning of publishWarnings) note += ` Please check: ${warning}`;
      setMsg(note);
      await refresh();
      return { ok: true, published: true };
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  if (menus.isLoading || defaultMenu.isLoading) return <SkeletonPage />;
  if (menus.isError || defaultMenu.isError) {
    return (
      <div>
        <PageHeader title={t("catalog.menuTitle")} scope={t("catalog.scope")} />
        <ErrorState
          message={`Your menu could not be loaded. ${problemMessage(menus.error ?? defaultMenu.error)}`}
          onRetry={() => {
            void menus.refetch();
            void defaultMenu.refetch();
          }}
        />
      </div>
    );
  }

  const menuList = menus.data ?? [];
  const selectedMenu = menuList.find((m) => m.id === menuId);
  const archived = isArchivedMenu(detail.data?.menu.status ?? selectedMenu?.status);
  const isPrimaryMenu = !!menuId && primaryPublishedMenuId(menuList) === menuId;
  const bar = detail.data && menuId ? publishBarState(detail.data.menu, sessionChanges, archived) : null;
  return (
    // Bottom padding while the sticky publish bar is up, so the last
    // rows can scroll clear of the bar + mobile bottom nav instead of
    // ending underneath it.
    <div className={bar?.show ? stickyActionBarContentClass : undefined}>
      <PageHeader
        title={t("catalog.menuTitle")}
        scope={t("catalog.scope")}
        chip={
          !detail.data ? undefined : archived ? (
            "Closed menu"
          ) : detail.data.menu.isPublished && !detail.data.menu.hasUnpublishedChanges ? (
            <>
              <span aria-hidden className="h-2 w-2 rounded-full bg-success" />
              {isPrimaryMenu ? "Live" : "Published"}
            </>
          ) : detail.data.menu.isPublished ? (
            "Changes not live yet"
          ) : (
            "Not live yet"
          )
        }
        action={
          detail.data ? (
            <>
              <SeeAsCustomerLink />
              {canManage && menuId && !archived && detail.data.menu.isPublished && !detail.data.menu.hasUnpublishedChanges ? (
                <Button size="compact" variant="ghost" className="text-danger hover:bg-danger/10" disabled={busy} onClick={() => setUnpublishConfirm(true)}>
                  Take offline
                </Button>
              ) : null}
              {canManage && menuId && !archived ? (
                detail.data.menu.isPublished && !detail.data.menu.hasUnpublishedChanges ? (
                  <Button
                    size="compact"
                    onClick={() => {
                      const group = sortByDisplayOrder(detail.data.sections).find((sec) => sec.isActive)?.id;
                      const params = new URLSearchParams({ return: "builder", menuId });
                      if (group) params.set("group", group);
                      navigate(`/app/menu/products/new?${params.toString()}`);
                    }}
                  >
                    <Plus className="h-5 w-5 shrink-0" aria-hidden /> Add food
                  </Button>
                ) : (
                  <Button size="compact" disabled={busy} onClick={openPublishCheck}>
                    Put live now
                  </Button>
                )
              ) : null}
            </>
          ) : undefined
        }
      />
      {menuList.length > 1 ? (
        <TabTools>
          <Select
            id="menuPick"
            aria-label="Which menu are you changing?"
            value={menuId ?? ""}
            onChange={(e) => {
              if (builderDirty && e.target.value !== menuId) setPendingMenuId(e.target.value);
              else setSelectedId(e.target.value);
            }}
            className="min-h-touch max-w-56 lg:min-h-button"
          >
            {menuList.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {m.isDefault ? " (main menu)" : ""}
                {isArchivedMenu(m.status) ? " (closed)" : ""}
              </option>
            ))}
          </Select>
        </TabTools>
      ) : null}
      <PlanMenuNote />
      {(() => {
        const age = detail.data
          ? draftAgeWords(detail.data.menu.draftChangedAtUtc, detail.data.menu.isPublished)
          : null;
        return age ? (
          <p className="mb-2 text-sm font-medium text-warning" role="note">
            {age}
          </p>
        ) : null;
      })()}
      {msg ? (
        <div className="mb-4">
          <SuccessNote>{msg}</SuccessNote>
        </div>
      ) : null}
      {err ? (
        <div className="mb-4">
          <ErrorState message={err} />
          <div className="mt-2 flex flex-wrap gap-2">
            {publishRetry && canManage && menuId ? (
              <Button size="sm" disabled={busy} onClick={openPublishCheck}>
                Put live now
              </Button>
            ) : null}
            {showReload ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setShowReload(false);
                  setErr(null);
                  void refresh();
                }}
              >
                Reload
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      {detail.isLoading ? <SkeletonPage /> : null}
      {detail.isError ? <ErrorState message={problemMessage(detail.error)} onRetry={() => void detail.refetch()} /> : null}
      {detail.data && menuId ? (
        <Builder
          detail={detail.data}
          menuId={menuId}
          menus={menuList}
          archived={archived}
          canManage={canManage && !archived}
          planBlocked={planBlocked}
          branches={branches.data ?? []}
          branchesError={branches.isError}
          accessLoading={accessLoading}
          run={run}
          busy={busy}
          onDirtyChange={setBuilderDirty}
          onSelectMenu={setSelectedId}
          onArchiveMenu={() => setArchiveConfirm(true)}
          onProductMessage={(result) => {
            if (result.isError) { setErr(result.message); setMsg(null); }
            else { setMsg(result.message); setErr(null); }
            if (!(detail.data?.menu.isPublished && !result.isError)) setSessionChanges((n) => n + 1);
            else setSessionChanges(0);
            void refresh();
          }}
        />
      ) : null}
      {detail.data && menuId && bar
        ? (() => {
            return bar.show ? (
              <PublishBar
                headline={bar.headline}
                detail={bar.detail}
                actionLabel={bar.actionLabel}
                busy={busy}
                canManage={canManage && !archived}
                onPublish={openPublishCheck}
              />
            ) : null;
          })()
        : null}
      <Dialog
        open={publishCheckOpen}
        onClose={() => setPublishCheckOpen(false)}
        title="Put this menu live?"
        wide
        footer={publishCheckError ? (
            <div className="mt-4 flex flex-wrap gap-2">
              <Button size="compact" variant="outline" onClick={openPublishCheck}>Check again</Button>
              <Button size="compact" disabled={busy} onClick={confirmPublish}>
                {busy ? "Putting live…" : "Put live now"}
              </Button>
              <Button size="compact" variant="ghost" onClick={() => setPublishCheckOpen(false)}>Go back</Button>
            </div>
        ) : publishCheck ? (
            <div className="flex flex-wrap gap-2">
              <Button
                size="compact"
                disabled={busy || publishCheck.problems.length > 0}
                onClick={confirmPublish}
              >
                {busy ? "Putting live…" : "Put live now"}
              </Button>
              <Link to={menuId ? `/app/menu/preview?menuId=${menuId}` : "/app/menu/preview"} className={buttonClasses({ variant: "outline", size: "compact" })}>
                Preview first
              </Link>
              <Button size="compact" variant="ghost" onClick={() => setPublishCheckOpen(false)}>
                Not yet
              </Button>
            </div>
        ) : undefined}
      >
        {builderDirty ? (
          <p className="mb-2.5 rounded-card border border-warning/50 bg-warning/10 px-3 py-2 text-sm" role="alert">
            Unsaved changes in an open panel will not go live. Save that panel first.
          </p>
        ) : null}
        {publishCheckLoading ? (
          <p className="text-sm text-muted" role="status">Checking your menu before it goes live…</p>
        ) : publishCheckError ? (
          <div>
            <ErrorState message={`The check could not be done. ${publishCheckError}`} />
            {publishFailed ? (
              <p className="mt-2 rounded-card border border-warning/50 bg-warning/10 px-3 py-2 text-sm" role="alert">
                It could not go live. Customers still see the previous menu.
              </p>
            ) : null}
            <p className="mt-2 text-sm text-muted">Try the check again, or put the menu live without it.</p>
          </div>
        ) : publishCheck ? (
          <div>
            <p className="mb-3">
              <span className="font-bold">{publishCheckSummary(publishCheck)}</span>
              <span className="block text-sm text-muted">
                {publishCheck.isPublished
                  ? publishCheck.hasUnpublishedChanges
                    ? "Customers still see the previous menu until you put this live."
                    : "This menu is already live with no unpublished changes."
                  : "Customers cannot see this menu yet."}
              </span>
            </p>
            {(() => {
              const age = draftAgeWords(publishCheck.draftChangedAtUtc, publishCheck.isPublished);
              const summary = publishChangeSummary(publishCheck, money);
              return (
                <div className="mb-3">
                  {age ? <p className="mb-2 text-sm font-medium">{age}</p> : null}
                  {summary.known ? (
                    summary.headline ? (
                      <>
                        <p className="mb-1 font-semibold">{summary.headline}</p>
                        {summary.lines.length > 0 ? (
                          <ul className="max-h-56 list-disc space-y-1 overflow-y-auto ps-5 text-sm">
                            {summary.lines.map((line, i) => (
                              <li key={i}>{line}</li>
                            ))}
                          </ul>
                        ) : null}
                        {summary.moreCount > 0 ? (
                          <p className="mt-1 text-sm text-muted">
                            …and {summary.moreCount} more change{summary.moreCount === 1 ? "" : "s"} (showing the first {summary.lines.length} of {summary.total}).
                          </p>
                        ) : null}
                      </>
                    ) : null
                  ) : publishCheck.hasUnpublishedChanges || !publishCheck.isPublished ? (
                    <p className="text-sm text-muted">
                      A list of what changed is not available from the server yet — preview the menu to check it before putting it live.
                    </p>
                  ) : null}
                </div>
              );
            })()}
            {publishFailed ? (
              <p className="mb-3 rounded-card border border-warning/50 bg-warning/10 p-3" role="alert">
                It could not go live.{" "}
                {publishCheck.isPublished
                  ? "Customers still see the previous menu exactly as it was — nothing was half-published."
                  : "Customers do not see this menu yet."}{" "}
                Fix the problem shown below, then tap “Put live now” again.
              </p>
            ) : null}
            {/* D2b: publish check is a shared-Checklist consumer —
                problems block (Needed, fix action to the exact
                place), warnings are Optional and never block. */}
            <Checklist
              label="Check before putting live"
              items={[
                ...(publishCheck.problems.length === 0
                  ? [{ id: "ready", label: "No problems found. This menu is ready to go live.", state: "done" as const }]
                  : publishCheck.problems.map((problem, index): GuidanceItem => ({
                      id: `problem-${index}`,
                      label:
                        problem.productName && !problem.message.includes(problem.productName)
                          ? `${problem.productName}: ${problem.message}`
                          : problem.message,
                      state: "blocked",
                      consequence: "Fix this first — the menu cannot go live yet.",
                      action: problem.productId ? (
                        <Link to={`/app/menu/products/${problem.productId}`} className="font-semibold text-brand underline">
                          Fix this food
                        </Link>
                      ) : problem.groupId ? (
                        <Link to="/app/menu/addons" className="font-semibold text-brand underline">
                          Go to extra choices
                        </Link>
                      ) : undefined,
                    }))),
                ...publishWarningTexts(publishCheck).map((warning, index): GuidanceItem => ({
                  id: `warning-${index}`,
                  label: warning,
                  state: "optional",
                  consequence: "Please check — this does not stop the menu going live.",
                })),
              ]}
            />
          </div>
        ) : null}
      </Dialog>
      {unsavedDialog}
      <ConfirmDialog
        open={pendingMenuId !== null}
        title="Leave this menu without saving?"
        body="You have changes on this menu that are not saved yet. If you switch menus now, they will be lost."
        confirmLabel="Yes, switch menu"
        destructive
        onClose={() => setPendingMenuId(null)}
        onConfirm={() => {
          setSessionChanges(0);
          if (pendingMenuId) setSelectedId(pendingMenuId);
          setPendingMenuId(null);
          setBuilderDirty(false);
        }}
      />
      <ConfirmDialog
        open={unpublishConfirm}
        title="Take this menu offline?"
        body="Customers will stop seeing this menu. You can put it live again any time."
        confirmLabel="Yes, take it offline"
        onClose={() => setUnpublishConfirm(false)}
        onConfirm={() => {
          setUnpublishConfirm(false);
          if (menuId)
            void run(
              async () => {
                await catalogApi.unpublishMenu(menuId, detail.data?.menu.concurrencyStamp ?? null);
              },
              "Menu is offline. Customers cannot see it now.",
              { publish: false },
            );
        }}
      />
      <ConfirmDialog
        open={archiveConfirm}
        title="Close this menu for good?"
        body="This menu closes for good and cannot be reopened. Customers will not see it."
        confirmLabel="Yes, close it"
        destructive
        onClose={() => setArchiveConfirm(false)}
        onConfirm={() => {
          setArchiveConfirm(false);
          if (menuId)
            void run(
              async () => {
                await catalogApi.archiveMenu(menuId, detail.data?.menu.concurrencyStamp ?? null);
                setSelectedId(null);
              },
              "Menu closed.",
              { publish: false },
            );
        }}
      />
    </div>
  );
}

interface RunResult {
  /** The change itself saved (panels may close). */
  ok: boolean;
  /** The selected menu published successfully. */
  published: boolean;
}
type RunFn = (
  fn: () => Promise<unknown>,
  ok: string,
  opts?: {
    publish?: boolean;
    /** Explicit "Put live now" — publishes even a draft/offline menu. */
    explicitPublish?: boolean;
    /** Sold-out / availability change: publish failure must warn that
     *  customers can still order until publish succeeds (BE-02). */
    availability?: boolean;
    onError?: () => void;
    /** Product-level edit: republish only other live menus containing
     *  these products (C-A09 — never an all-menus sweep). */
    publishAffectedProductIds?: readonly string[];
    /** The change is saved/published but must not claim customers see it
     *  (e.g. a copied or hidden food that is not selling yet). */
    noLiveClaim?: boolean;
    /** Foods changed by one action (bulk edits), for the publish-bar
     *  session count. Defaults to 1. */
    changeCount?: number;
  },
) => Promise<RunResult>;

type BulkJob =
  | { kind: "availability"; isAvailable: boolean; batches: string[][]; totalFoods: number }
  | {
      kind: "prices";
      delta: number;
      scope: "usual" | "menu";
      batches: BulkPriceBatch[];
      skipped: { name: string; reason: string }[];
      shadowedCount: number;
    };

function Builder({
  detail,
  menuId,
  menus,
  archived,
  canManage,
  planBlocked,
  branches,
  branchesError,
  accessLoading,
  run,
  busy,
  onDirtyChange,
  onSelectMenu,
  onArchiveMenu,
  onProductMessage: _onProductMessage,
}: {
  detail: MenuDetail;
  menuId: string;
  menus: MenuDto[];
  archived: boolean;
  canManage: boolean;
  planBlocked: boolean;
  branches: BranchSummaryDto[];
  branchesError: boolean;
  accessLoading: boolean;
  run: RunFn;
  busy: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onSelectMenu: (id: string | null) => void;
  onArchiveMenu: () => void;
  onProductMessage: (result: DeleteProductResult) => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // catalog.deals: adding a new deal pauses when the plan is known to
  // exclude deals; existing deals on the menu stay changeable.
  const dealsNotEntitled = useDealsNotEntitled();
  // Concept A: ONE food editor. Builder Add/Edit open it with the
  // group context; there is no second inline editor to diverge.
  const openAdd = (group: string | null, deal: boolean) => {
    const params = new URLSearchParams({ return: "builder", menuId });
    if (deal) params.set("deal", "1");
    if (group) params.set("group", group);
    navigate(`/app/menu/products/new?${params.toString()}`);
  };
  const [addGroupOpen, setAddGroupOpen] = useState(false);
  const [existingOpen, setExistingOpen] = useState(false);
  const [branchEditOpen, setBranchEditOpen] = useState(false);
  const [branchViewId, setBranchViewId] = useState<string | null>(null); // null = shared menu
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<BuilderFilter>("all");
  const [sort, setSort] = useState<BuilderSort>("menu");
  // Desktop drag reorder (up/down buttons stay for touch). Dragging is
  // only offered in menu order with no search/filter, so what the owner
  // sees is exactly what moves.
  const [dragging, setDragging] = useState<
    { kind: "item"; itemId: string } | { kind: "section"; sectionId: string } | null
  >(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const toggleCollapsed = (key: string) => setCollapsed((c) => ({ ...c, [key]: !c[key] }));
  const [bulkOpen, setBulkOpen] = useState(false);
  const [selectedItems, setSelectedItems] = useState<string[]>([]);
  const [bulkPrice, setBulkPrice] = useState("");
  const [bulkError, setBulkError] = useState<string | null>(null);
  // QA-01: batches that have not applied yet after a partial bulk failure.
  // Retrying runs ONLY these — a price delta is never applied twice.
  const [bulkRemaining, setBulkRemaining] = useState<BulkJob | null>(null);
  const products = useQuery({
    queryKey: ["catalog", "products", "all"],
    queryFn: () => catalogApi.listAllProducts(),
  });
  // Extra-choices names under each food (reuse made visible). A refused
  // read simply leaves the names off; the foods list stays truthful.
  const modifierGroups = useQuery({
    queryKey: ["catalog", "modifier-groups"],
    queryFn: catalogApi.listModifierGroups,
    retry: false,
  });
  const extraNamesByProduct = useMemo(
    () => extraChoiceNamesByProduct(modifierGroups.data ?? []),
    [modifierGroups.data],
  );
  // Unsaved panel work still lives in the builder (bulk ticks/price,
  // group rename, price typing, menu tools, add-group typing) —
  // switching menus or leaving must warn, never silently drop it.
  const [childDirty, setChildDirty] = useState<Record<string, boolean>>({});
  const reportDirty = useCallback((key: string, dirty: boolean) => {
    setChildDirty((prev) => (prev[key] === dirty ? prev : { ...prev, [key]: dirty }));
  }, []);
  const builderDirty =
    selectedItems.length > 0 ||
    bulkPrice.trim() !== "" ||
    bulkRemaining !== null ||
    Object.values(childDirty).some(Boolean);
  useEffect(() => {
    onDirtyChange(builderDirty);
  }, [builderDirty, onDirtyChange]);
  const productById = useMemo(() => {
    const map = new Map<string, ProductDto>();
    for (const p of products.data ?? []) map.set(p.id, p);
    return map;
  }, [products.data]);
  // H-2: sized comes from hasVariants/variantFromPrice, not a null leg.
  // Fetch product detail only when a sized food's from-price is not already
  // on the item (old payloads: no flags, resolvedPrice null was the signal).
  const variantOnlyIds = useMemo(
    () => [
      ...new Set(
        detail.items
          .filter((i) =>
            i.hasVariants !== undefined
              ? i.hasVariants && i.variantFromPrice == null
              : i.displayPrice === undefined && i.resolvedPrice == null,
          )
          .map((i) => i.productId),
      ),
    ],
    [detail.items],
  );
  // WS-11: combine gives a structurally-shared result, so the derived
  // maps below recompute only when variant data/errors actually
  // change — the raw useQueries array identity changed every render.
  const variantQueries = useQueries({
    queries: variantOnlyIds.map((productId) => ({
      queryKey: ["catalog", "product-detail", productId],
      queryFn: () => catalogApi.getProductDetail(productId),
    })),
    combine: (results) => ({
      datas: results.map((q) => q.data),
      errors: results.map((q) => q.isError),
      refetchErrors: () =>
        results.forEach((q) => {
          if (q.isError) void q.refetch();
        }),
    }),
  });
  const variantFromByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const i of detail.items)
      if (i.variantFromPrice != null) map.set(i.productId, i.variantFromPrice);
    variantQueries.datas.forEach((data, idx) => {
      const active = (data?.variants ?? []).filter((v) => v.isActive);
      const productId = variantOnlyIds[idx];
      if (productId && active.length > 0) map.set(productId, Math.min(...active.map((v) => v.price)));
    });
    return map;
  }, [variantQueries.datas, variantOnlyIds, detail.items]);

  const variantErrorProducts = useMemo(() => {
    const set = new Set<string>();
    variantQueries.errors.forEach((isError, idx) => {
      const productId = variantOnlyIds[idx];
      if (isError && productId) set.add(productId);
    });
    return set;
  }, [variantQueries.errors, variantOnlyIds]);
  const sectionsSorted = useMemo(() => sortByDisplayOrder(detail.sections), [detail.sections]);
  // WS-11: one grouping pass memoised on the items identity, and one
  // visible-items map per search/filter/sort change — previously
  // itemsOf/visibleItemsOf re-filtered + re-sorted the full list for
  // every section on every render and search keystroke.
  const itemsBySection = useMemo(() => groupItemsBySection(detail.items), [detail.items]);
  const itemsOf = (sectionId: string | null) => itemsBySection.get(sectionId) ?? EMPTY_ITEMS;
  const searching = search.trim() !== "";
  const filtering = searching || filter !== "all";
  const dragEnabled = canManage && sort === "menu" && !filtering;
  const visibleBySection = useMemo(() => {
    const q = search.trim().toLowerCase();
    const map = new Map<string | null, MenuItemDto[]>();
    for (const [sectionId, group] of itemsBySection) {
      map.set(
        sectionId,
        sortBuilderItems(
          group.filter(
            (i) =>
              (!searching || i.productName.toLowerCase().includes(q)) &&
              builderItemMatches(i, productById.get(i.productId), filter, variantFromByProduct.get(i.productId)),
          ),
          sort,
          productById,
          variantFromByProduct,
        ),
      );
    }
    return map;
  }, [itemsBySection, search, searching, filter, sort, productById, variantFromByProduct]);
  const visibleItemsOf = (sectionId: string | null) =>
    visibleBySection.get(sectionId) ?? EMPTY_ITEMS;
  const isEmptyMenu = detail.sections.length === 0 && detail.items.length === 0;
  // Ticked foods hidden by search/filter: bulk actions would still
  // change them, so the bulk panel names that instead of hiding it.
  const visibleItemIds =
    selectedItems.length === 0
      ? new Set<string>()
      : new Set([
          ...sectionsSorted.flatMap((s) => visibleItemsOf(s.id).map((i) => i.id)),
          ...visibleItemsOf(null).map((i) => i.id),
        ]);
  const hiddenTickedCount = selectedItems.filter((id) => !visibleItemIds.has(id)).length;
  const branchLabel = menuBranchLabel(detail.branchIds, branches);

  /** Patch the cached menu so a change is visible instantly, before saving. */
  const patchItemOptimistic = (itemId: string, patch: Partial<MenuItemDto>) => {
    queryClient.setQueryData<MenuDetail>(["catalog", "menu", menuId], (old) =>
      old ? { ...old, items: old.items.map((i) => (i.id === itemId ? { ...i, ...patch } : i)) } : old,
    );
  };

  const moveItem = (item: MenuItemDto, dir: -1 | 1) => {
    // C-1/QA-04: one atomic reorder request carrying the FULL permutation
    // (all groups incl. hidden, unsectioned entry, unavailable foods).
    // No optimistic move — if it fails, the prior order stays on screen.
    const payload = buildReorderPayload(detail, { kind: "item", itemId: item.id, dir });
    if (!payload) return;
    void run(() => catalogApi.reorderMenu(menuId, payload), "Order changed.");
  };

  const dropOnItem = (target: MenuItemDto) => {
    if (!dragging || dragging.kind !== "item") return;
    const payload = buildDragReorderPayload(detail, {
      itemId: dragging.itemId,
      targetSectionId: target.sectionId ?? null,
      beforeItemId: target.id,
    });
    setDragging(null);
    if (payload) void run(() => catalogApi.reorderMenu(menuId, payload), "Order changed.");
  };
  const dropOnSection = (sectionId: string | null) => {
    if (!dragging) return;
    if (dragging.kind === "section") {
      if (sectionId === null) { setDragging(null); return; }
      const payload = buildSectionDragReorderPayload(detail, {
        sectionId: dragging.sectionId,
        beforeSectionId: sectionId,
      });
      setDragging(null);
      if (payload) void run(() => catalogApi.reorderMenu(menuId, payload), "Group order changed.");
      return;
    }
    const payload = buildDragReorderPayload(detail, {
      itemId: dragging.itemId,
      targetSectionId: sectionId,
      beforeItemId: null,
    });
    setDragging(null);
    if (payload) void run(() => catalogApi.reorderMenu(menuId, payload), "Order changed.");
  };
  /** Drop zone after the last group: a group dragged here goes last. */
  const dropOnEnd = () => {
    if (!dragging || dragging.kind !== "section") return;
    const payload = buildSectionDragReorderPayload(detail, {
      sectionId: dragging.sectionId,
      beforeSectionId: null,
    });
    setDragging(null);
    if (payload) void run(() => catalogApi.reorderMenu(menuId, payload), "Group order changed.");
  };
  const jumpToGroup = (key: string) => {
    // A group hidden by search/filter cannot be jumped to: clear the
    // looking-only view first so the jump always lands somewhere real.
    if (filtering) {
      setSearch("");
      setFilter("all");
    }
    setCollapsed((c) => ({ ...c, [key]: false }));
    window.setTimeout(
      () => document.getElementById(`builder-group-${key}`)?.scrollIntoView({ behavior: "smooth", block: "start" }),
      filtering ? 60 : 0,
    );
  };

  const toggleSelling = (item: MenuItemDto) => {
    patchItemOptimistic(item.id, { isAvailable: !item.isAvailable });
    void run(
      () => catalogApi.updateItem(menuId, item.id, itemBody(item, { isAvailable: !item.isAvailable })),
      item.isAvailable ? `${item.productName} is sold out on this menu — customers see it but cannot order it here.` : `${item.productName} is available again on this menu.`,
      { availability: true },
    );
  };

  const createGroup = (name: string) =>
    run(
      () =>
        catalogApi.createSection(menuId, {
          name: name.trim(),
          displayOrder: nextDisplayOrder(detail.sections),
        }),
      `Group “${name.trim()}” added. Now add foods to it.`,
    );

  /**
   * QA-01: apply bulk batches tracking what already applied. A failure
   * part-way reports exactly that, and the remaining batches are kept for
   * a retry that resumes only those — never re-applying a price delta.
   */
  const executeBulkJob = async (job: BulkJob): Promise<string> => {
    if (job.kind === "availability") {
      try {
        const results = await runBulkBatches(job.batches, (ids) =>
          catalogApi.bulkAvailability({ menuId, menuItemIds: ids, target: 0, isAvailable: job.isAvailable, branchId: null }),
        );
        setBulkRemaining(null);
        const changed = results.reduce((n, r) => n + r.changed, 0);
        return job.isAvailable
          ? `${changed} ticked food${changed === 1 ? " is" : "s are"} available again on this menu.`
          : `${changed} ticked food${changed === 1 ? " is" : "s are"} sold out on this menu — customers see them but cannot order them here.`;
      } catch (e) {
        if (isBulkPartialError<string[]>(e)) {
          setBulkRemaining({ ...job, batches: e.remainingBatches });
          const doneFoods = job.totalFoods - e.remainingBatches.reduce((n, b) => n + b.length, 0);
          return `Only part of that finished: ${doneFoods} of ${job.totalFoods} ticked foods were changed before it stopped (${problemMessage(e.cause)}). Tap “Finish the rest” below to do only the foods that are left — the finished ones will not be changed again.`;
        }
        throw e;
      }
    }
    try {
      const results = await runBulkBatches(job.batches, (batch) =>
        catalogApi.bulkPrices({ menuId, branchId: null, ...batch }),
      );
      setBulkRemaining(null);
      const changed = results.reduce((n, r) => n + r.changed, 0);
      const otherMenus = results.reduce(
        (n, r) => n + (r.changes ?? []).reduce((m, c) => m + (c.otherMenusBumped ?? 0), 0),
        0,
      );
      let note = `Prices changed for ${changed} food${changed === 1 ? "" : "s"} by ${job.delta > 0 ? "+" : ""}${money(job.delta)}.`;
      if (job.scope === "usual" && otherMenus > 0) note += " Other menus showing these foods were updated too.";
      if (job.shadowedCount > 0) {
        note += ` ${job.shadowedCount} ticked food${job.shadowedCount === 1 ? " has" : "s have"} a different price on this menu from before, so what customers pay here did not change for ${job.shadowedCount === 1 ? "it" : "them"} — open Edit on ${job.shadowedCount === 1 ? "it" : "them"} and save to make one price everywhere.`;
      }
      if (job.skipped.length > 0) {
        note += ` Not changed: ${job.skipped.map((x) => `${x.name} (${x.reason})`).join("; ")}.`;
      }
      return note;
    } catch (e) {
      if (isBulkPartialError<BulkPriceBatch>(e)) {
        setBulkRemaining({ ...job, batches: e.remainingBatches, skipped: [], shadowedCount: 0 });
        return `Only part of the price change finished: ${e.appliedBatches} of ${job.batches.length} groups of foods were changed before it stopped (${problemMessage(e.cause)}). Tap “Finish the rest” below to change only the foods that are left — prices already changed will NOT be changed again.`;
      }
      throw e;
    }
  };

  const startBulkJob = (job: BulkJob) => {
    void run(() => executeBulkJob(job), "Done.", {
      publishAffectedProductIds:
        job.kind === "prices" && job.scope === "usual"
          ? detail.items
              .filter((i) => job.batches.some((b) => b.menuItemIds.includes(i.id)))
              .map((i) => i.productId)
          : undefined,
      availability: job.kind === "availability" && !job.isAvailable,
      changeCount:
        job.kind === "availability"
          ? job.batches.reduce((n, b) => n + b.length, 0)
          : job.batches.reduce((n, b) => n + b.menuItemIds.length, 0),
    }).then((r) => {
      if (r.ok) {
        setSelectedItems([]);
        if (job.kind === "prices") setBulkPrice("");
      }
    });
  };

  return (
    <div>
      {archived ? (
        <Alert tone="info" className="mb-2">
          <span className="font-semibold">This menu is closed.</span>{" "}
          <span className="text-muted">Pick another menu above.</span>
        </Alert>
      ) : null}
      {!archived && !detail.menu.isPublished ? (
        <p className="mb-2 rounded-card border border-warning/50 bg-warning/10 px-3 py-2 text-sm" role="status">
          <span className="font-semibold">Not live yet.</span>{" "}
          <span className="text-muted">Customers cannot see it until you tap “Put live now”.</span>
        </p>
      ) : null}
      {detail.menu.servingWarning ? (
        <p className="mb-2 rounded-card border border-warning/50 bg-warning/10 px-3 py-2 text-sm" role="alert">
          {detail.menu.servingWarning}
        </p>
      ) : null}
      {products.isError ? (
        <div className="mb-4">
          <ErrorState
            message="Your foods list could not be loaded, so some prices and the “already added” list may be missing. The menu below is still correct."
            onRetry={() => void products.refetch()}
          />
        </div>
      ) : null}
      {!archived && !detail.menu.isDefault ? (
        <Alert tone="info" className="mb-2">
          <span className="font-semibold">Not your main menu.</span>{" "}
          <span className="text-muted">Customers mainly see the main menu.</span>
        </Alert>
      ) : null}
      {branchesError ? (
        <p className="mb-4 rounded-card border border-warning/50 bg-warning/10 p-4" role="alert">
          <span className="font-semibold">Prices cannot be shown.</span> Your sign-in cannot list branches
          (that needs branch permission), so branch choices and different branch prices are hidden here. The shared
          menu below still works — ask the owner if a branch price needs changing.
        </p>
      ) : null}
      {/* Which branch is this menu for? Stated when it can differ;
          a single-branch shop needs no card before the first food. */}
      {branches.length > 1 || branchesError ? (
      <SectionCard variant="stat" className="mb-2">
        <p className="text-sm">
          {branchesError ? (
            <>
              <span className="font-semibold">This menu is for:</span> {branchLabel}
              <span className="text-muted"> (branch names could not be loaded)</span>
            </>
          ) : branches.length > 1 && detail.branchIds.length === 0 ? (
            <>
              <span className="font-semibold">Shared menu</span>
              <span className="text-muted"> — all branches sell from this menu.</span>
            </>
          ) : (
            <>
              <span className="font-semibold">This menu is for:</span> {branchLabel}
            </>
          )}
        </p>
        {branches.length > 1 ? (
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Shared menu or one branch">
            <Chip selected={branchViewId === null} onClick={() => setBranchViewId(null)}>
              Shared menu
            </Chip>
            {branches
              .filter((b) => detail.branchIds.length === 0 || detail.branchIds.includes(b.id))
              .map((b) => (
                <Chip key={b.id} selected={branchViewId === b.id} onClick={() => setBranchViewId(b.id)}>
                  {b.name} only{branchStatusWord(b.status) ? ` (${branchStatusWord(b.status)})` : ""}
                </Chip>
              ))}
          </div>
        ) : null}
        {canManage && branches.length > 1 ? (
          <>
            <Button size="sm" variant="outline" className="mt-2" onClick={() => setBranchEditOpen((v) => !v)}>
              Change which branches show this menu
            </Button>
            {branchEditOpen ? (
              <div className="mt-3">
                <p className="mb-2 text-sm text-muted">
                  Tick the branches that show this menu. Tick none to show it at every branch.
                </p>
                {branches.map((b) => (
                  <label key={b.id} className="flex min-h-touch items-center gap-2">
                    <input
                      type="checkbox"
                      className="h-5 w-5"
                      disabled={busy}
                      checked={detail.branchIds.includes(b.id)}
                      onChange={(e) => {
                        const next = e.target.checked
                          ? [...detail.branchIds, b.id]
                          : detail.branchIds.filter((x) => x !== b.id);
                        void run(() => catalogApi.setMenuBranches(menuId, next, detail.menu.concurrencyStamp ?? null), "Branches saved.");
                      }}
                    />
                    {b.name}
                  </label>
                ))}
              </div>
            ) : null}
          </>
        ) : null}
      </SectionCard>
      ) : null}

      {branchViewId === null && !canManage && !archived && !accessLoading && !planBlocked ? (
        <Alert tone="info" className="mb-2">
          You can look here. Changing needs menu permission.
        </Alert>
      ) : null}
      {branchViewId !== null && branches.length > 1 ? (
        <BranchViewLink
          menuId={menuId}
          branch={branches.find((b) => b.id === branchViewId) as BranchSummaryDto}
        />
      ) : null}
      {branchViewId === null && canManage ? (
        <TabTools>
          {detail.menu.isPublished && !detail.menu.hasUnpublishedChanges ? null : (
            <Button size="sm" variant="ghost" onClick={() => openAdd(sectionsSorted.find((sec) => sec.isActive)?.id ?? null, false)}>
              <Plus className="h-4 w-4 shrink-0" aria-hidden /> Add food
            </Button>
          )}
          {!dealsNotEntitled ? (
            <Button size="sm" variant="ghost" onClick={() => openAdd(sectionsSorted.find((sec) => sec.isActive)?.id ?? null, true)}>
              <Plus className="h-4 w-4 shrink-0" aria-hidden /> Add deal
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" aria-expanded={addGroupOpen} onClick={() => setAddGroupOpen((v) => !v)}>
            <Plus className="h-4 w-4 shrink-0" aria-hidden /> Add group
          </Button>
          {(products.data?.length ?? 0) > 0 ? (
            <Button size="sm" variant="ghost" aria-expanded={existingOpen} onClick={() => setExistingOpen((v) => !v)}>
              Add existing food
            </Button>
          ) : null}
        </TabTools>
      ) : null}

      {branchViewId === null && canManage && addGroupOpen ? (
        <AddGroupPanel
          onDirtyChange={(dirty) => reportDirty("add-group", dirty)}
          existingNames={sectionsSorted.map((s) => s.name)}
          onCreate={(name) => {
            void createGroup(name).then((r) => {
              if (r.ok) setAddGroupOpen(false);
            });
          }}
          onClose={() => setAddGroupOpen(false)}
        />
      ) : null}

      {branchViewId === null && canManage && existingOpen && (products.data?.length ?? 0) > 0 ? (
        <AlreadyAddedPanel
          detail={detail}
          menuId={menuId}
          sections={sectionsSorted}
          products={products.data ?? []}
          run={run}
          busy={busy}
        />
      ) : null}

      {branchViewId === null && detail.items.length > 0 ? (
        <div className="mb-4">
          <div className="relative mb-2">
            <Search className="absolute start-3 top-3 h-5 w-5 text-muted" aria-hidden />
            <Input
              aria-label="Find a food"
              placeholder="Find a food…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="ps-10"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show foods">
              {(
                [
                  { value: "all", label: "All" },
                  { value: "selling", label: "Selling" },
                  { value: "soldout", label: "Sold out" },
                  { value: "deals", label: "Deals" },
                  { value: "discount", label: "Discount" },
                  { value: "noprice", label: "No price" },
                ] as { value: BuilderFilter; label: string }[]
              ).filter(
                (chip) =>
                  chip.value !== "deals" ||
                  !dealsNotEntitled ||
                  detail.items.some((i) => productById.get(i.productId)?.isDeal),
              ).map((chip) => (
                <Chip key={chip.value} selected={filter === chip.value} onClick={() => setFilter(chip.value)}>
                  {chip.label}
                </Chip>
              ))}
            </div>
            <Select
              aria-label="Sort foods"
              value={sort}
              onChange={(e) => setSort(e.target.value as BuilderSort)}
              className="min-h-touch lg:min-h-button max-w-48 text-sm lg:min-h-control sm:text-base"
            >
              <option value="menu">Menu order</option>
              <option value="name">Name A–Z</option>
              <option value="priceAsc">Price: low to high</option>
              <option value="priceDesc">Price: high to low</option>
            </Select>
          </div>
          {sort !== "menu" || filtering ? (
            <p className="mt-2 text-sm text-muted" role="status">
              {sort !== "menu"
                ? "Sorted for looking only — your menu order for customers does not change. Pick “Menu order” to move foods."
                : "Showing only some foods. Pick “All” and clear the search to move foods."}
            </p>
          ) : null}
        </div>
      ) : null}

      {branchViewId === null && sectionsSorted.length > 1 ? (
        <nav aria-label="Jump to a group" className="mb-4 flex flex-wrap gap-1.5 lg:hidden">
          {sectionsSorted.map((section) => (
            <button
              key={section.id}
              type="button"
              onClick={() => jumpToGroup(section.id)}
              className="min-h-touch lg:min-h-button shrink-0 rounded-control border border-line bg-surface px-3 text-sm font-bold text-ink transition active:scale-95"
            >
              {section.name} ({itemsOf(section.id).length})
            </button>
          ))}
          {itemsOf(null).length > 0 ? (
            <button
              type="button"
              onClick={() => jumpToGroup("__other")}
              className="min-h-touch lg:min-h-button shrink-0 rounded-control border border-line bg-surface px-3 text-sm font-bold text-ink transition active:scale-95"
            >
              Other foods ({itemsOf(null).length})
            </button>
          ) : null}
        </nav>
      ) : null}

      {branchViewId === null && isEmptyMenu && canManage ? (
        <SectionCard variant="stat" className="mb-3 text-center">
          <h2 className="mb-2 text-xl font-semibold">Start your menu</h2>
          <p className="mb-4 text-muted">Tap the groups you sell. You can change them any time.</p>
          <div className="mb-5 flex flex-wrap justify-center gap-2">
            {remainingSuggestions([]).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => void createGroup(g)}
                className="min-h-touch rounded-control border border-line bg-brand-soft/60 px-3 py-1.5 text-sm font-medium text-brand-deep lg:min-h-control sm:px-4 sm:py-2 sm:text-base"
              >
                + {g}
              </button>
            ))}
          </div>
          <p className="mb-3 text-muted">Or go straight to your first food:</p>
          <Button size="compact" onClick={() => openAdd(null, false)}>
            <Plus className="h-5 w-5 shrink-0" aria-hidden /> Add your first food
          </Button>
        </SectionCard>
      ) : null}

      {branchViewId === null ? (
      <div className="lg:grid lg:grid-cols-[220px_minmax(0,1fr)] lg:items-start lg:gap-5">
        {sectionsSorted.length > 1 ? (
          <aside className="sticky top-4 mb-4 hidden rounded-card border border-line bg-surface p-3 lg:block" aria-label="Groups">
            <p className="mb-2 text-sm font-bold text-muted">Groups</p>
            <ul className="space-y-1">
              {sectionsSorted.map((section) => (
                <li key={section.id}>
                  <button
                    type="button"
                    onClick={() => jumpToGroup(section.id)}
                    className="flex min-h-touch w-full items-center justify-between gap-2 rounded-control px-2 text-start text-base font-medium hover:bg-brand-soft"
                  >
                    <span className="min-w-0 truncate">{section.name}</span>
                    <span className="text-sm text-muted">{itemsOf(section.id).length}</span>
                  </button>
                </li>
              ))}
              {itemsOf(null).length > 0 ? (
                <li>
                  <button
                    type="button"
                    onClick={() => jumpToGroup("__other")}
                    className="flex min-h-touch w-full items-center justify-between gap-2 rounded-control px-2 text-start text-base font-medium hover:bg-brand-soft"
                  >
                    <span>Other foods</span>
                    <span className="text-sm text-muted">{itemsOf(null).length}</span>
                  </button>
                </li>
              ) : null}
            </ul>
          </aside>
        ) : <span className="hidden lg:block" />}
        <div className="min-w-0">
      {sectionsSorted.map((section) => {
        const items = visibleItemsOf(section.id);
        if (filtering && items.length === 0) return null;
        const isCollapsed = !filtering && !!collapsed[section.id];
        const soldOutCount = itemsOf(section.id).filter((i) => !i.isAvailable).length;
        return (
          <SectionCard key={section.id} id={`builder-group-${section.id}`} ariaLabel={section.name} variant="stat" className="mb-4 scroll-mt-24">
            <GroupHeader
              section={section}
              detail={detail}
              menuId={menuId}
              canManage={canManage}
              run={run}
              collapsed={isCollapsed}
              onToggleCollapsed={() => toggleCollapsed(section.id)}
              foodCount={itemsOf(section.id).length}
              soldOutCount={soldOutCount}
              onAddFood={() => openAdd(section.id, false)}
              onDirtyChange={(dirty) => reportDirty(`group-${section.id}`, dirty)}
              dragEnabled={dragEnabled}
              moveEnabled={dragEnabled}
              onDragStart={(e) => {
                e.dataTransfer.setData("text/plain", section.id);
                e.dataTransfer.effectAllowed = "move";
                setDragging({ kind: "section", sectionId: section.id });
              }}
              onDragEnd={() => setDragging(null)}
            />
            {isCollapsed ? null : (
            <div
              onDragOver={dragEnabled ? (e) => e.preventDefault() : undefined}
              onDrop={dragEnabled ? (e) => { e.preventDefault(); dropOnSection(section.id); } : undefined}
            >
            <ul className="space-y-2">
              {items.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  product={productById.get(item.productId)}
                  extraChoiceNames={extraNamesByProduct.get(item.productId)}
                  variantFrom={variantFromByProduct.get(item.productId)}
                  variantError={variantErrorProducts.has(item.productId)}
                  onRetryVariant={variantQueries.refetchErrors}
                  canManage={canManage}
                  bulkOpen={bulkOpen}
                  bulkChecked={selectedItems.includes(item.id)}
                  onBulkToggle={(checked) =>
                    setSelectedItems((s) => (checked ? [...s, item.id] : s.filter((x) => x !== item.id)))
                  }
                  onMove={(dir) => moveItem(item, dir)}
                  moveEnabled={dragEnabled}
                  dragEnabled={dragEnabled}
                  onDragStart={(e) => {
                    e.dataTransfer.setData("text/plain", item.id);
                    e.dataTransfer.effectAllowed = "move";
                    setDragging({ kind: "item", itemId: item.id });
                  }}
                  onDragEnd={() => setDragging(null)}
                  onDropOn={() => dropOnItem(item)}
                  onToggleSelling={() => toggleSelling(item)}
                  editing={false}
                  onEditToggle={() => navigate(`/app/menu/products/${item.productId}?return=builder&menuId=${menuId}`)}
                editPanel={null}
                  run={run}
                  menuId={menuId}
                  onDirtyChange={(dirty) => reportDirty(`item-${item.id}`, dirty)}
                  patchItemOptimistic={patchItemOptimistic}
                />
              ))}
            </ul>
            {items.length === 0 ? (
              <p className="text-sm text-muted">
                Nothing in this group yet.
                {canManage ? (
                  <>
                    {" "}
                    <button
                      type="button"
                      className="font-semibold text-brand underline"
                      onClick={() => openAdd(section.id, false)}
                    >
                      Add a food to {section.name}
                    </button>
                  </>
                ) : null}
              </p>
            ) : null}
            </div>
            )}
          </SectionCard>
        );
      })}
      {dragEnabled && dragging?.kind === "section" ? (
        <div
          aria-hidden
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); dropOnEnd(); }}
          className="mb-4 rounded-card border-2 border-dashed border-brand/50 p-4 text-center text-sm font-semibold text-brand-deep"
        >
          Drop here to move the group to the end
        </div>
      ) : null}

      {branchViewId === null && visibleItemsOf(null).length > 0 ? (
        <SectionCard
          id="builder-group-__other"
          variant="stat"
          className="mb-4 scroll-mt-24"
          ariaLabel="Other foods"
          onDragOver={dragEnabled ? (e) => e.preventDefault() : undefined}
          onDrop={dragEnabled ? (e) => { e.preventDefault(); dropOnSection(null); } : undefined}
        >
          <button
            type="button"
            aria-expanded={filtering || !collapsed["__other"]}
            onClick={() => toggleCollapsed("__other")}
            className="mb-2 flex w-full items-center gap-2 text-start"
          >
            {filtering || !collapsed["__other"] ? (
              <ChevronDown className="h-5 w-5 shrink-0" aria-hidden />
            ) : (
              <ChevronRight className="h-5 w-5 shrink-0" aria-hidden />
            )}
            <span className="text-base font-bold">Other foods</span>
            <span className="text-sm text-muted">
              {visibleItemsOf(null).length} food{visibleItemsOf(null).length === 1 ? "" : "s"}
            </span>
          </button>
          {filtering || !collapsed["__other"] ? (
          <ul className="space-y-2">
            {visibleItemsOf(null).map((item) => (
              <ItemRow
                key={item.id}
                item={item}
                product={productById.get(item.productId)}
                  extraChoiceNames={extraNamesByProduct.get(item.productId)}
                variantFrom={variantFromByProduct.get(item.productId)}
                variantError={variantErrorProducts.has(item.productId)}
                onRetryVariant={variantQueries.refetchErrors}
                canManage={canManage}
                bulkOpen={bulkOpen}
                bulkChecked={selectedItems.includes(item.id)}
                onBulkToggle={(checked) =>
                  setSelectedItems((s) => (checked ? [...s, item.id] : s.filter((x) => x !== item.id)))
                }
                onMove={(dir) => moveItem(item, dir)}
                moveEnabled={dragEnabled}
                dragEnabled={dragEnabled}
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/plain", item.id);
                  e.dataTransfer.effectAllowed = "move";
                  setDragging({ kind: "item", itemId: item.id });
                }}
                onDragEnd={() => setDragging(null)}
                onDropOn={() => dropOnItem(item)}
                onToggleSelling={() => toggleSelling(item)}
                editing={false}
                onEditToggle={() => navigate(`/app/menu/products/${item.productId}?return=builder&menuId=${menuId}`)}
                editPanel={null}
                run={run}
                menuId={menuId}
                onDirtyChange={(dirty) => reportDirty(`item-${item.id}`, dirty)}
                patchItemOptimistic={patchItemOptimistic}
              />
            ))}
          </ul>
          ) : null}
        </SectionCard>
      ) : null}
      {branchViewId === null && filtering && detail.items.every((i) => visibleItemsOf(i.sectionId ?? null).every((v) => v.id !== i.id)) ? (
        <p className="mb-6 text-muted">
          No food matches.{" "}
          <button
            type="button"
            className="font-semibold text-brand underline"
            onClick={() => { setSearch(""); setFilter("all"); }}
          >
            Show all foods
          </button>
        </p>
      ) : null}

      {branchViewId === null && canManage ? (
        <details
          className="mb-6 rounded-card border border-line bg-surface p-4"
          onToggle={(e) => setBulkOpen((e.target as HTMLDetailsElement).open)}
        >
          <summary className="flex cursor-pointer items-center text-base font-semibold">Change many foods at once</summary>
          <p className="mb-3 mt-2 text-sm text-muted">
            Tick foods above, then choose. Ticked: {selectedItems.length}
            {hiddenTickedCount > 0 ? (
              <span className="block font-medium text-warning" role="status">
                {hiddenTickedCount} ticked food{hiddenTickedCount === 1 ? " is" : "s are"} hidden
                by the search/filter above and will change too.{" "}
                <button
                  type="button"
                  className="font-semibold underline"
                  onClick={() => setSelectedItems((s) => s.filter((id) => visibleItemIds.has(id)))}
                >
                  Untick the hidden ones
                </button>
              </span>
            ) : null}
          </p>
          {bulkError ? (
            <div className="mb-3">
              <ErrorState message={bulkError} />
            </div>
          ) : null}
          {bulkRemaining ? (
            <div className="mb-3 rounded-control border border-warning/50 bg-warning/10 p-3">
              <p className="mb-2 text-sm font-medium">
                Part of the last change did not finish. Finishing it does only the foods that are left — nothing
                already changed will be changed again.
              </p>
              <Button size="compact" variant="outline" disabled={busy} onClick={() => startBulkJob(bulkRemaining)}>
                Finish the rest
              </Button>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="compact"
              variant="outline"
              disabled={busy || selectedItems.length === 0}
              onClick={() =>
                startBulkJob({
                  kind: "availability",
                  isAvailable: false,
                  batches: chunk(selectedItems),
                  totalFoods: selectedItems.length,
                })
              }
            >
              Mark sold out on this menu
            </Button>
            <Button
              size="compact"
              variant="outline"
              disabled={busy || selectedItems.length === 0}
              onClick={() =>
                startBulkJob({
                  kind: "availability",
                  isAvailable: true,
                  batches: chunk(selectedItems),
                  totalFoods: selectedItems.length,
                })
              }
            >
              Mark available again
            </Button>
          </div>
          <div className="mt-4 border-t border-line pt-3">
            <p className="mb-2 font-medium">Change prices by an amount</p>
            <p className="mb-2 text-sm text-muted">
              Changes the one price of each ticked food, everywhere it is sold. Sizes keep their own
              prices — customer pays the size price.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                aria-label="Add or take away an amount"
                type="text"
                inputMode="decimal"
                placeholder="+/- amount"
                value={bulkPrice}
                onChange={(e) => setBulkPrice(e.target.value)}
                className="max-w-36"
              />
              <Button
                size="compact"
                variant="outline"
                disabled={busy || selectedItems.length === 0 || bulkPrice.trim() === ""}
                onClick={() => {
                  const parsed = parseMoney(bulkPrice, { allowNegative: true, label: "amount" });
                  if ("error" in parsed || parsed.value == null || parsed.value === 0) {
                    setBulkError(
                      "error" in parsed ? parsed.error : "Write an amount to add or take away, like 20 or -20.",
                    );
                    return;
                  }
                  setBulkError(null);
                  const delta = parsed.value;
                  const ticked = detail.items.filter((i) => selectedItems.includes(i.id));
                  const plan = planBulkPrice(
                    ticked,
                    new Map([...productById.values()].map((prod) => [prod.id, prod.basePrice])),
                    delta,
                    "usual",
                  );
                  if (plan.batches.length === 0) {
                    setBulkError(
                      `None of the ticked foods can be changed this way: ${plan.skipped.map((x) => `${x.name} (${x.reason})`).join("; ")}.`,
                    );
                    return;
                  }
                  startBulkJob({
                    kind: "prices",
                    delta,
                    scope: "usual",
                    batches: plan.batches,
                    skipped: plan.skipped,
                    shadowedCount: plan.shadowedCount,
                  });
                }}
              >
                Change prices by this amount
              </Button>
            </div>
          </div>
        </details>
      ) : null}

      {branchViewId === null && canManage ? (
        <MenuTools
          onDirtyChange={(dirty) => reportDirty("menu-tools", dirty)}
          detail={detail}
          menus={menus}
          menuId={menuId}
          run={run}
          onSelectMenu={onSelectMenu}
          onArchiveMenu={onArchiveMenu}
        />
      ) : null}
        </div>
      </div>
      ) : null}
    </div>
  );
}

/** Restored journey (Concept A convergence removed it): a food/deal
 *  already in the shop can be put on THIS menu in a chosen group
 *  without remaking it. Same food in a different group is allowed;
 *  a repeat in the same group is not offered. */
function AlreadyAddedPanel({
  detail,
  menuId,
  sections,
  products,
  run,
  busy,
}: {
  detail: MenuDetail;
  menuId: string;
  sections: MenuSectionDto[];
  products: ProductDto[];
  run: RunFn;
  busy: boolean;
}) {
  const [search, setSearch] = useState("");
  const [groupId, setGroupId] = useState<string>("");
  const activeSections = sections.filter((sec) => sec.isActive);
  const targetGroup = activeSections.find((sec) => sec.id === groupId) ?? activeSections[0];
  const candidates = products
    .filter((prod) => !detail.items.some(
      (i) => i.productId === prod.id && (i.sectionId ?? null) === (targetGroup?.id ?? null),
    ))
    .filter((prod) => prod.name.toLowerCase().includes(search.trim().toLowerCase()))
    .slice(0, 50);
  return (
    <section aria-label="Add existing food" className="mb-3 rounded-card border border-line bg-surface px-3 py-2">
      <h2 className="flex min-h-touch items-center text-sm font-semibold lg:min-h-button">
        Add existing food
      </h2>
      <div className="pb-2">
        {activeSections.length === 0 ? (
          <p className="text-sm text-muted">Add a group first, then put a food you already added into it.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-2">
              <span className="min-w-0">
                <label htmlFor="already-added-group" className="mb-1 block text-sm font-semibold">Group on this menu</label>
                <Select
                  id="already-added-group"
                  value={targetGroup?.id ?? ""}
                  onChange={(e) => setGroupId(e.target.value)}
                  className="max-w-60"
                >
                  {activeSections.map((sec) => (
                    <option key={sec.id} value={sec.id}>{sec.name}</option>
                  ))}
                </Select>
              </span>
              <Input
                aria-label="Find a food you already added"
                placeholder="Find a food…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="max-w-72"
              />
            </div>
            {candidates.length === 0 ? (
              <p className="mt-2 text-sm text-muted">No food matches, or everything matching is already in {targetGroup?.name}.</p>
            ) : (
              <ul className="mt-2 space-y-2">
                {candidates.map((prod) => (
                  <li key={prod.id} className="flex items-center justify-between gap-2 rounded-control border border-line px-3 py-2">
                    <span className="min-w-0">
                      {prod.name}{" "}
                      <span className="text-sm text-muted">{prod.basePrice != null ? money(prod.basePrice, prod.currency) : ""}</span>
                      {!prod.isActive ? <Badge tone="danger" className="ms-2">Not selling anywhere</Badge> : null}{" "}
                      <DealBadge product={prod} /> <DiscountBadge product={prod} />
                      <DealComponentsLine product={prod} />
                      {prod.description ? <span className="line-clamp-2 break-words text-sm text-muted">{prod.description}</span> : null}
                    </span>
                    <Button
                      size="sm"
                      disabled={busy || !targetGroup}
                      aria-label={`Add ${prod.name} to ${targetGroup?.name ?? "this menu"}`}
                      onClick={() =>
                        void run(
                          () =>
                            catalogApi.addItem(menuId, {
                              productId: prod.id,
                              sectionId: targetGroup?.id ?? null,
                              price: null,
                              description: null,
                              displayOrder: nextDisplayOrder(
                                detail.items.filter((i) => (i.sectionId ?? null) === (targetGroup?.id ?? null)),
                              ),
                              isAvailable: true,
                              dineIn: true,
                              takeaway: true,
                              whatsAppOrdering: true,
                              delivery: true,
                            }),
                          prod.isActive
                            ? `${prod.name} added to ${targetGroup?.name} on this menu.`
                            : `${prod.name} added, but customers will not see it yet — it is not selling anywhere. Turn it Available in its food page to show it.`,
                          { noLiveClaim: !prod.isActive },
                        )
                      }
                    >
                      <Plus className="h-4 w-4" aria-hidden /> Add
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function GroupHeader({
  section,
  detail,
  menuId,
  canManage,
  run,
  collapsed = false,
  onToggleCollapsed,
  foodCount = 0,
  soldOutCount = 0,
  onAddFood,
  onDirtyChange,
  dragEnabled = false,
  moveEnabled = true,
  onDragStart,
  onDragEnd,
}: {
  section: MenuSectionDto;
  detail: MenuDetail;
  menuId: string;
  canManage: boolean;
  run: RunFn;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  foodCount?: number;
  soldOutCount?: number;
  onAddFood?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  dragEnabled?: boolean;
  /** Up/down only in menu order with no filter (same rule as drag). */
  moveEnabled?: boolean;
  onDragStart?: (e: React.DragEvent) => void;
  onDragEnd?: () => void;
}) {
  const moveGroup = (dir: -1 | 1) => {
    const payload = buildReorderPayload(detail, { kind: "section", sectionId: section.id, dir });
    if (!payload) return;
    void run(() => catalogApi.reorderMenu(menuId, payload), "Group order changed.");
  };
  const [renaming, setRenaming] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [name, setName] = useState(section.name);
  const dirty = renaming && name !== section.name;
  const dirtyCallback = useRef(onDirtyChange);
  dirtyCallback.current = onDirtyChange;
  useEffect(() => {
    dirtyCallback.current?.(dirty);
    return () => dirtyCallback.current?.(false);
  }, [dirty]);
  if (renaming) {
    return (
      <div className="mb-2 flex flex-wrap items-end gap-2">
        <InlineField label="Group name" htmlFor={`group-rename-${section.id}`}>
          <Input id={`group-rename-${section.id}`} value={name} maxLength={CATALOG_LIMITS.sectionName} onChange={(e) => setName(e.target.value)} className="max-w-64" autoFocus />
        </InlineField>
        <Button
          size="compact"
          disabled={!name.trim()}
          onClick={() => {
            void run(
              () =>
                catalogApi.updateSection(menuId, section.id, {
                  name: name.trim(),
                  displayOrder: section.displayOrder,
                  concurrencyStamp: section.concurrencyStamp ?? null,
                }),
              "Group name saved.",
            ).then((r) => {
              if (r.ok) setRenaming(false);
            });
          }}
        >
          Save name
        </Button>
        <Button size="compact" variant="ghost" onClick={() => setRenaming(false)}>
          Go back
        </Button>
      </div>
    );
  }
  return (
    <div className="mb-2">
      <div className="flex items-center gap-1">
        {dragEnabled ? (
          <span
            draggable
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            title="Drag to move this group — drop it on another group to put it before that group, or in the dashed box after the last group to put it last"
            aria-hidden
            className="hidden cursor-grab items-center px-1 text-muted lg:flex"
          >
            <GripVertical className="h-5 w-5" aria-hidden />
          </span>
        ) : null}
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-label={`${collapsed ? "Show" : "Hide"} foods in ${section.name}`}
          onClick={onToggleCollapsed}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-card text-start"
        >
          {collapsed ? (
            <ChevronRight className="h-5 w-5 shrink-0" aria-hidden />
          ) : (
            <ChevronDown className="h-5 w-5 shrink-0" aria-hidden />
          )}
          <span className="min-w-0">
            <span className="block truncate text-base font-bold">{section.name}</span>
            <span className="block text-sm text-muted">
              {foodCount} food{foodCount === 1 ? "" : "s"}
              {soldOutCount > 0 ? ` · ${soldOutCount} sold out` : ""}
              {!section.isActive ? " · hidden from customers" : ""}
            </span>
          </span>
        </button>
        {!section.isActive ? <Badge tone="neutral">Hidden</Badge> : null}
        {canManage && onAddFood ? (
          <Button size="compact" variant="outline" className="shrink-0 whitespace-nowrap" aria-label={`Add a food to ${section.name}`} onClick={onAddFood}>
            <Plus className="h-5 w-5 shrink-0" aria-hidden /> <span className="sm:hidden">Add</span><span className="hidden sm:inline">Add food</span>
          </Button>
        ) : null}
      </div>
      {canManage ? (
        <div className="mt-1 flex flex-wrap gap-1">
          <Button size="compact" variant="ghost" className="whitespace-nowrap" aria-label={`Rename group ${section.name}`} onClick={() => { setName(section.name); setRenaming(true); }}>
            <Pencil className="h-4 w-4" aria-hidden /> Rename
          </Button>
          <Button
            size="compact"
            variant="ghost"
            className="whitespace-nowrap"
            onClick={() =>
              void run(
                () => catalogApi.toggleSection(menuId, section.id, !section.isActive),
                section.isActive ? `Group “${section.name}” is hidden from customers.` : `Group “${section.name}” is showing again.`,
              )
            }
          >
            {section.isActive ? "Hide group" : "Show group"}
          </Button>
          <Button size="compact" variant="ghost" className="min-w-touch px-1 lg:min-w-10" aria-label={`Move group ${section.name} up`} disabled={!moveEnabled} title={moveEnabled ? undefined : "Pick “Menu order” and clear the filter to move groups"} onClick={() => moveGroup(-1)}>
            <ArrowUp className="h-5 w-5" aria-hidden />
          </Button>
          <Button size="compact" variant="ghost" className="min-w-touch px-1 lg:min-w-10" aria-label={`Move group ${section.name} down`} disabled={!moveEnabled} title={moveEnabled ? undefined : "Pick “Menu order” and clear the filter to move groups"} onClick={() => moveGroup(1)}>
            <ArrowDown className="h-5 w-5" aria-hidden />
          </Button>
          <Button
            size="compact"
            variant="ghost"
            className="whitespace-nowrap"
            aria-label={`Copy group ${section.name}`}
            onClick={() =>
              void run(
                () => catalogApi.copySection(menuId, section.id),
                `Copy of group “${section.name}” made with its foods. Rename it or change its foods as you like.`,
              )
            }
          >
            <Copy className="h-4 w-4" aria-hidden /> Copy group
          </Button>
          <Button
            size="compact"
            variant="ghost"
            className="whitespace-nowrap text-danger"
            aria-label={`Delete group ${section.name}`}
            onClick={() => setDeleteConfirm(true)}
          >
            <Trash2 className="h-4 w-4" aria-hidden /> Delete group
          </Button>
        </div>
      ) : null}
      <ConfirmDialog
        open={deleteConfirm}
        title={`Delete the group “${section.name}”?`}
        body={
          foodCount > 0
            ? `Only the heading goes. Its ${foodCount} food${foodCount === 1 ? "" : "s"} are kept and will sit under “Other foods” until you put them in a group. Nothing is deleted from your foods.`
            : "Only the heading goes. No foods are in this group, and nothing else changes."
        }
        confirmLabel="Yes, delete group"
        destructive
        onClose={() => setDeleteConfirm(false)}
        onConfirm={() => {
          setDeleteConfirm(false);
          void run(
            () => catalogApi.deleteSection(menuId, section.id),
            foodCount > 0
              ? `Group “${section.name}” deleted. Its foods are under “Other foods”.`
              : `Group “${section.name}” deleted.`,
          );
        }}
      />
    </div>
  );
}

function ItemRow({
  item,
  product,
  extraChoiceNames,
  variantFrom,
  variantError,
  onRetryVariant,
  canManage,
  bulkOpen,
  bulkChecked,
  onBulkToggle,
  onMove,
  onToggleSelling,
  editing,
  onEditToggle,
  editPanel,
  run,
  menuId,
  onDirtyChange,
  patchItemOptimistic,
  dragEnabled = false,
  moveEnabled = true,
  onDragStart,
  onDragEnd,
  onDropOn,
}: {
  item: MenuItemDto;
  product?: ProductDto;
  extraChoiceNames?: string[];
  variantFrom?: number;
  variantError?: boolean;
  onRetryVariant?: () => void;
  canManage: boolean;
  bulkOpen: boolean;
  bulkChecked: boolean;
  onBulkToggle: (checked: boolean) => void;
  onMove: (dir: -1 | 1) => void;
  onToggleSelling: () => void;
  editing: boolean;
  onEditToggle: () => void;
  editPanel: React.ReactNode;
  run: RunFn;
  menuId: string;
  onDirtyChange?: (dirty: boolean) => void;
  patchItemOptimistic: (itemId: string, patch: Partial<MenuItemDto>) => void;
  dragEnabled?: boolean;
  /** Up/down only in menu order with no filter (same rule as drag). */
  moveEnabled?: boolean;
  onDragStart?: (e: React.DragEvent) => void;
  onDragEnd?: () => void;
  onDropOn?: () => void;
}) {
  const [priceEditing, setPriceEditing] = useState(false);
  const [priceText, setPriceText] = useState("");
  const finished = !item.isAvailable;
  const [priceError, setPriceError] = useState<string | null>(null);
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();
  const itemCurrency = item.currency ?? product?.currency;
  const legPrice = builderPriceLeg(item, product?.basePrice);
  const dirty = priceEditing && priceText !== (legPrice == null ? "" : String(legPrice));
  const dirtyCallback = useRef(onDirtyChange);
  dirtyCallback.current = onDirtyChange;
  useEffect(() => {
    dirtyCallback.current?.(dirty);
    return () => dirtyCallback.current?.(false);
  }, [dirty]);
  const displayPrice = builderDisplayPrice(item, product?.basePrice) ?? variantFrom ?? null;
  const sized = builderHasVariants(item, variantFrom);
  const isFromPrice = sized || (displayPrice != null && legPrice != null && displayPrice !== legPrice);
  // ONE price: tapping the price changes the one price everywhere.
  // Sized foods open Edit instead — customer pays the size price.
  const savePrice = () => {
    if (!product) {
      setPriceError("This food's details could not be loaded. Tap Edit to change the price.");
      return;
    }
    const parsed = parseMoney(priceText, { allowEmpty: !product.isDeal, label: product.isDeal ? "deal price" : "price" });
    if ("error" in parsed) {
      setPriceError(parsed.error);
      return;
    }
    const value = parsed.value;
    if (value === 0) {
      confirmZero(`${item.productName} will be free for customers. Is that right?`, () => savePriceValue(0));
      return;
    }
    savePriceValue(value);
  };
  const savePriceValue = (value: number | null) => {
    if (!product) return;
    setPriceError(null);
    const plan = onePricePlan({ menuPrice: item.price, foodPrice: product.basePrice, typedPrice: value });
    if (value === legPrice && !plan.hadDifferentMenuPrice && item.price == null) {
      setPriceEditing(false);
      return;
    }
    patchItemOptimistic(item.id, {
      price: null,
      resolvedPrice: value,
      ...(item.displayPrice != null && legPrice != null && value != null
        ? { displayPrice: Math.round((item.displayPrice + (value - legPrice)) * 100) / 100 }
        : {}),
    });
    void run(
      async () => {
        await catalogApi.updateProduct(
          product.id,
          productWriteBody(product, {
            name: product.name,
            description: product.description ?? null,
            imageUrl: product.imageUrl ?? null,
            basePrice: plan.foodPrice,
            prepNotes: product.prepNotes ?? null,
            discountEnabled: !!product.discountEnabled,
            discountType: product.discountType ?? null,
            discountValue: product.discountValue ?? null,
            isDeal: !!product.isDeal,
            dealComponents: (product.dealComponents ?? []).map((c) => ({
              componentProductId: c.componentProductId,
              quantity: c.quantity,
            })),
          }),
        );
        if (item.price != null)
          await catalogApi.updateItem(menuId, item.id, itemBody(item, { price: plan.menuPrice }));
      },
      plan.hadDifferentMenuPrice
        ? `Price saved. ${item.productName} now has one price everywhere.`
        : `Price of ${item.productName} saved.`,
      { publishAffectedProductIds: [item.productId] },
    ).then((r) => {
      if (r.ok) setPriceEditing(false);
    });
  };
  return (
    <ListCard as="li" divide={false} className={`px-2.5 py-2 ${finished ? "opacity-75" : ""}`}
      onDragOver={dragEnabled ? (e) => e.preventDefault() : undefined}
      onDrop={dragEnabled ? (e) => { e.preventDefault(); e.stopPropagation(); onDropOn?.(); } : undefined}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {dragEnabled ? (
          <span
            draggable
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            title="Drag to move this food — drop it on a food to put it before that food, or on a group's list to put it at the end of that group"
            aria-hidden
            className="hidden cursor-grab items-center px-1 text-muted lg:flex"
          >
            <GripVertical className="h-5 w-5" aria-hidden />
          </span>
        ) : null}
        {bulkOpen && canManage ? (
          <label className="flex min-w-touch lg:min-w-10 cursor-pointer items-center justify-center">
            <input
              type="checkbox"
              aria-label={`Tick ${item.productName} for changing many at once`}
              checked={bulkChecked}
              onChange={(e) => onBulkToggle(e.target.checked)}
              className="h-6 w-6"
            />
          </label>
        ) : null}
        {product?.imageUrl ? (
          <img src={resolveMediaUrl(product.imageUrl) ?? undefined} srcSet={mediaSrcSet(product.imageUrl)} sizes="56px" alt="" className="h-11 w-11 shrink-0 rounded-card object-cover sm:h-14 sm:w-14" loading="lazy" decoding="async" width={56} height={56}  referrerPolicy="no-referrer"/>
        ) : (
          <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-card bg-brand-soft text-base font-bold text-brand-deep sm:h-14 sm:w-14">
            {item.productName.trim().charAt(0).toUpperCase() || "?"}
          </span>
        )}
        <span className="min-w-0 flex-1 basis-36 break-words">
          <span className="text-sm font-semibold">{item.productName}</span>{" "}
          {finished ? <Badge tone="warning">Sold out</Badge> : null}
          {!item.productIsActive ? <Badge tone="danger">Not selling anywhere</Badge> : null}{" "}
          <DealBadge product={product} /> <DiscountBadge product={product} />
          <DealComponentsLine product={product} />
          {extraChoiceNames && extraChoiceNames.length > 0 ? (
            <span className="block text-sm font-normal text-brand-deep">
              Extra choices: {extraChoiceNames.join(", ")}
            </span>
          ) : null}
          {item.description ? (
            <span className="line-clamp-1 break-words text-sm font-normal text-muted">Menu wording: {item.description}</span>
          ) : product?.description ? (
            <span className="line-clamp-1 break-words text-sm font-normal text-muted">{product.description}</span>
          ) : null}
        </span>
        {priceEditing && canManage ? (
          <span className="flex items-center gap-1">
            <Input
              aria-label={`Price for ${item.productName}, in rupees`}
              type="text"
              inputMode="decimal"
              min={0}
              step="0.01"
              placeholder="Price" 
              value={priceText}
              onChange={(e) => setPriceText(e.target.value)}
              className="max-w-28"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === "Enter") savePrice();
                if (e.key === "Escape") setPriceEditing(false);
              }}
            />
            <Button size="sm" onClick={savePrice}>
              Save price
            </Button>
            {priceError ? (
              <span role="alert" className="text-sm font-medium text-danger">
                {priceError}
              </span>
            ) : null}
          </span>
        ) : canManage ? (
          <button
            type="button"
            aria-label={sized ? `Change sizes of ${item.productName}` : `Change price of ${item.productName}`}
            title={sized ? "Tap to change sizes" : "Tap to change the price"}
            className="min-h-touch rounded-card px-2 text-start text-sm font-bold text-brand-deep underline decoration-dotted lg:min-h-control"
            onClick={() => {
              if (sized) {
                if (!editing) onEditToggle();
                return;
              }
              setPriceError(null);
              setPriceText(legPrice == null ? "" : String(legPrice));
              setPriceEditing(true);
            }}
          >
            {displayPrice != null
              ? `${isFromPrice ? "from " : ""}${money(displayPrice, itemCurrency)}`
              : variantError
                ? "Price could not be loaded"
                : "Add price"}
            <span className="block text-xs font-normal text-muted">
              {sized
                ? "Customer pays the size price"
                : legPrice != null
                  ? isFromPrice
                    ? "incl. must-pick extras"
                    : "tap to change"
                  : variantError
                    ? "tap Try again below"
                    : "no price yet"}
            </span>
          </button>
        ) : (
          <span className="font-semibold">
            {displayPrice != null
              ? `${isFromPrice ? "from " : ""}${money(displayPrice, itemCurrency)}`
              : variantError
                ? "Price could not be loaded"
                : "No price"}
          </span>
        )}
        {canManage ? (
          <span className="flex w-full flex-wrap items-center gap-1 sm:w-auto">
            <AvailabilitySwitch
              checked={item.isAvailable}
              subject={item.productName}
              onToggle={onToggleSelling}
            />
            <span className="flex-1 sm:hidden" />
            <Button size="compact" variant="ghost" className="min-w-touch px-1 lg:min-w-10" aria-label={`Move ${item.productName} up`} disabled={!moveEnabled} title={moveEnabled ? undefined : "Pick “Menu order” and clear the filter to move foods"} onClick={() => onMove(-1)}>
              <ArrowUp className="h-5 w-5" aria-hidden />
            </Button>
            <Button size="compact" variant="ghost" className="min-w-touch px-1 lg:min-w-10" aria-label={`Move ${item.productName} down`} disabled={!moveEnabled} title={moveEnabled ? undefined : "Pick “Menu order” and clear the filter to move foods"} onClick={() => onMove(1)}>
              <ArrowDown className="h-5 w-5" aria-hidden />
            </Button>
            <Button size="compact" variant="outline" className="whitespace-nowrap" aria-expanded={editing} onClick={onEditToggle}>
              <Pencil className="h-4 w-4" aria-hidden /> Edit
            </Button>
          </span>
        ) : (
          <Badge tone={item.isAvailable ? "success" : "warning"}>{item.isAvailable ? "Available" : "Sold out"}</Badge>
        )}
      </div>
      {variantError && sized && displayPrice == null ? (
        <p className="mt-1 text-sm text-warning">
          This food's size prices could not be loaded, so no price is shown.{" "}
          <button type="button" className="font-semibold underline" onClick={onRetryVariant}>
            Try again
          </button>
        </p>
      ) : null}
      {zeroDialog}
      {editPanel}
    </ListCard>
  );
}

function AddGroupPanel({
  existingNames,
  onCreate,
  onClose,
  onDirtyChange,
}: {
  existingNames: string[];
  onDirtyChange?: (dirty: boolean) => void;
  onCreate: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const dirtyCallback = useRef(onDirtyChange);
  dirtyCallback.current = onDirtyChange;
  useEffect(() => {
    dirtyCallback.current?.(name.trim() !== "");
    return () => dirtyCallback.current?.(false);
  }, [name]);
  const suggestions = remainingSuggestions(existingNames);
  return (
    <SectionCard variant="stat" className="mb-3">
      <h3 className="mb-2 font-semibold">Add a group</h3>
      {suggestions.length > 0 ? (
        <div className="mb-3 flex flex-wrap gap-2">
          {suggestions.map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => onCreate(g)}
              className="min-h-touch rounded-control border border-line bg-brand-soft/60 px-3 py-1.5 text-sm font-medium text-brand-deep lg:min-h-control sm:px-4 sm:py-2 sm:text-base"
            >
              + {g}
            </button>
          ))}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Input
          aria-label="Group name"
          maxLength={CATALOG_LIMITS.sectionName}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Or write your own, e.g. Breakfast"
          className="max-w-72"
          onKeyDown={(e) => {
            if (e.key === "Enter" && name.trim()) onCreate(name);
          }}
        />
        <Button size="compact" disabled={!name.trim()} onClick={() => onCreate(name)}>
          <Plus className="h-5 w-5 shrink-0" aria-hidden /> Add group
        </Button>
        <Button size="compact" variant="ghost" onClick={onClose}>
          Go back
        </Button>
      </div>
    </SectionCard>
  );
}

function MenuTools({
  onDirtyChange,
  detail,
  menus,
  menuId,
  run,
  onSelectMenu,
  onArchiveMenu,
}: {
  onDirtyChange?: (dirty: boolean) => void;
  detail: MenuDetail;
  menus: MenuDto[];
  menuId: string;
  run: RunFn;
  onSelectMenu: (id: string | null) => void;
  onArchiveMenu: () => void;
}) {
  const [menuName, setMenuName] = useState<string | null>(null);
  const [menuDescription, setMenuDescription] = useState<string | null>(null);
  const [newMenuName, setNewMenuName] = useState("");
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [exportErr, setExportErr] = useState<string | null>(null);
  const dirty =
    (menuName !== null && menuName !== detail.menu.name) ||
    (menuDescription !== null && menuDescription !== (detail.menu.description ?? "")) ||
    newMenuName.trim() !== "";
  const dirtyCallback = useRef(onDirtyChange);
  dirtyCallback.current = onDirtyChange;
  useEffect(() => {
    dirtyCallback.current?.(dirty);
    return () => dirtyCallback.current?.(false);
  }, [dirty]);
  return (
    <details className="rounded-card border border-line bg-surface p-4">
      <summary className="flex cursor-pointer items-center text-base font-semibold">More menu tools</summary>
      <div className="mt-3 space-y-5">
        <div>
          <p className="mb-2 font-medium">Menu name and description</p>
          <div className="flex flex-wrap gap-2">
            <Input
              aria-label="Menu name"
              maxLength={CATALOG_LIMITS.menuName}
              value={menuName ?? detail.menu.name}
              onChange={(e) => setMenuName(e.target.value)}
              className="max-w-72"
            />
            <Button
              variant="outline"
              disabled={!(menuName ?? detail.menu.name).trim()}
              onClick={() =>
                void run(
                  () =>
                    catalogApi.updateMenu(menuId, {
                      name: (menuName ?? detail.menu.name).trim(),
                      description: (menuDescription ?? detail.menu.description ?? "").trim() || null,
                      displayOrder: detail.menu.displayOrder,
                      concurrencyStamp: detail.menu.concurrencyStamp ?? null,
                    }),
                  "Menu name saved.",
                )
              }
            >
              Save name
            </Button>
          </div>
          <Input
            aria-label="Menu description"
            placeholder="Short description (optional)"
            maxLength={CATALOG_LIMITS.menuDescription}
            value={menuDescription ?? detail.menu.description ?? ""}
            onChange={(e) => setMenuDescription(e.target.value)}
            className="mt-2 max-w-md"
          />
        </div>
        <div>
          <p className="mb-2 font-medium">Another menu (for example, a breakfast menu)</p>
          <p className="mb-2 text-sm text-muted">
            Customers are shown one menu — your main menu first. Another menu only shows where the main menu does
            not apply, so most shops only need the main menu.
          </p>
          <div className="flex flex-wrap gap-2">
            <Input
              aria-label="New menu name"
              maxLength={CATALOG_LIMITS.menuName}
              value={newMenuName}
              onChange={(e) => setNewMenuName(e.target.value)}
              placeholder="New menu name"
              className="max-w-72"
            />
            <Button
              variant="outline"
              disabled={!newMenuName.trim()}
              onClick={() =>
                void run(
                  async () => {
                    const created = await catalogApi.createMenu({
                      name: newMenuName.trim(),
                      description: null,
                      displayOrder: nextDisplayOrder(menus),
                    });
                    setNewMenuName("");
                    onSelectMenu(created.id);
                  },
                  "New menu started as a draft. Add groups and foods to it — customers keep seeing your main menu until this one applies somewhere the main menu does not.",
                  { publish: false },
                )
              }
            >
              <Plus className="h-4 w-4" aria-hidden /> Start another menu
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                void run(
                  async () => {
                    const copy = await catalogApi.copyMenu(menuId);
                    onSelectMenu(copy.menu.id);
                  },
                  "Menu copied as a draft. You are now looking at the copy — customers still see the original.",
                  { publish: false },
                )
              }
            >
              <Copy className="h-4 w-4" aria-hidden /> Copy this menu
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to={detail.menu.isDefault ? "/app/menu/import" : `/app/menu/import?menuId=${menuId}`}>
            <Button size="compact" variant="outline">Bring in a list for this menu</Button>
          </Link>
          <ExportMenuButton
            menuId={menuId}
            onDone={(message) => { setExportMsg(message); setExportErr(null); }}
            onError={(message) => { setExportErr(message); setExportMsg(null); }}
          />
          {detail.menu.isDefault ? (
            <p className="text-sm text-muted">Your main menu cannot be closed.</p>
          ) : (
            <Button size="compact" variant="ghost" onClick={onArchiveMenu}>
              Close this menu for good
            </Button>
          )}
        </div>
        {exportMsg ? <SuccessNote>{exportMsg}</SuccessNote> : null}
        {exportErr ? <ErrorState message={exportErr} /> : null}
      </div>
    </details>
  );
}

function itemBody(item: MenuItemDto, patch: Partial<MenuItemDto>): MenuItemWrite {
  const merged = { ...item, ...patch };
  return {
    sectionId: merged.sectionId ?? null,
    price: merged.price ?? null,
    description: merged.description ?? null,
    displayOrder: merged.displayOrder,
    isAvailable: merged.isAvailable,
    dineIn: merged.dineIn,
    takeaway: merged.takeaway,
    whatsAppOrdering: merged.whatsAppOrdering,
    delivery: merged.delivery,
    // D-146B: guard the full replace against a stale editor.
    concurrencyStamp: item.concurrencyStamp ?? null,
  };
}

/**
 * One branch's differences (Phase 4 D5a/D5c): the unified sold-here +
 * branch-price row lives in Menu → Prices. This view only
 * summarises how much differs at the branch and links there.
 */
function BranchViewLink({ menuId, branch }: { menuId: string; branch: BranchSummaryDto }) {
  const overridesQuery = useQuery({
    queryKey: ["catalog", "menu-branch-overrides", menuId],
    queryFn: () => catalogApi.listMenuBranchOverrides(menuId),
  });
  const mine = (overridesQuery.data ?? []).filter((o) => o.branchId === branch.id);
  const different = mine.filter((o) => overrideDiffers(o)).length;
  const notSold = mine.filter((o) => !o.isAvailable).length;
  return (
    <SectionCard variant="stat" className="mb-0">
      <h2 className="mb-1 text-base font-semibold">{branch.name} only</h2>
      {overridesQuery.isLoading ? (
        <p className="text-sm text-muted">Loading {branch.name} differences…</p>
      ) : overridesQuery.isError ? (
        <ErrorState
          message={`Branch differences for ${branch.name} could not be loaded.`}
          onRetry={() => void overridesQuery.refetch()}
        />
      ) : (
        <p className="mb-3 text-sm text-muted">
          {different === 0
            ? `${branch.name} sells the shared menu at the one price — nothing is different here.`
            : `${different} food${different === 1 ? "" : "s"} different at ${branch.name}${notSold > 0 ? `, ${notSold} not sold here` : ""}.`}{" "}
          Sold-here and different prices are changed in one place, on one row per food.
        </p>
      )}
      <Link
        to={`/app/menu/branch-prices?menuId=${menuId}&branchId=${branch.id}`}
        className={buttonClasses({ size: "compact" })}
      >
        Change in Prices
      </Link>
    </SectionCard>
  );
}
