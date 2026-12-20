import { useEffect, useMemo, useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link } from "react-router-dom";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, CheckCircle2, ChevronDown, ChevronRight, Copy, GripVertical, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Badge, SkeletonPage, Switch } from "@/components/ui/misc";
import { ErrorState, Field, PageHeader, SuccessNote, ConfirmDialog, problemMessage, JourneyBar } from "@/components/shared";
import { Dialog } from "@/components/ui/dialog";
import { currencyLabel, money } from "@/lib/format";
import { usePermissions } from "@/lib/auth/useSession";
import { storeApi, type BranchSummaryDto } from "@/features/store-admin/api";
import { ImageUpload } from "@/features/media/ImageUpload";
import { DealsPlanNote, PlanMenuNote, useDealsNotEntitled, useMenuPlanBlocked } from "./PlanMenuNote";
import { BranchSizePriceRows } from "./BranchSizePrices";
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
  type VariantDto,
} from "./api";
import {
  buildDragReorderPayload,
  buildOverridePayload,
  buildReorderPayload,
  buildSectionDragReorderPayload,
  branchStatusWord,
  builderItemMatches,
  groupItemsBySection,
  publishCheckSummary,
  publishWarningTexts,
  sortBuilderItems,
  type BuilderFilter,
  type BuilderSort,
  builderDisplayPrice,
  builderHasVariants,
  builderPriceLeg,
  CATALOG_LIMITS,
  discountDraftOf,
  discountWriteFields,
  NO_DISCOUNT,
  onePricePlan,
  plainPriceLabel,
  shownOnePrice,
  validateProductFields,
  type DealComponentDraft,
  type DiscountDraft,
  chunk,
  isArchivedMenu,
  isRedundantOverride,
  lengthProblem,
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
import { resolveMediaUrl } from "@/lib/mediaUrl";
import { AvailabilitySwitch, ExportMenuButton, invalidateCatalogAndStorefront, MenuScreenLinks, OptionalDisclosure, PublishBar, SeeAsCustomerLink, useUnsavedGuard, useZeroPriceConfirm } from "./catalogUi";
import { ModifierGroupsEditor, VariantsEditor } from "./VariantsExtrasEditor";

/** Shared empty group (stable identity for memoised lookups). */
const EMPTY_ITEMS: MenuItemDto[] = [];
import { DealBadge, DealComponentsEditor, DealComponentsLine, DeleteProductDialog, DescriptionField, DiscountBadge, DiscountFields, type DeleteProductResult } from "./productForm";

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
  const queryClient = useQueryClient();
  const { isLoading: accessLoading, canTenant } = usePermissions();
  // D-146F: without the plan's online-menu feature every catalog write is
  // refused server-side, so write actions pause up front (reads stay).
  const planBlocked = useMenuPlanBlocked();
  const canManage = canTenant(PERM.catalogManage) && !planBlocked;
  const menus = useQuery({ queryKey: ["catalog", "menus", "all"], queryFn: catalogApi.listAllMenus });
  const defaultMenu = useQuery({ queryKey: ["catalog", "menus", "default"], queryFn: catalogApi.getDefaultMenu });
  const branches = useQuery({ queryKey: ["store", "branches", "summary"], queryFn: storeApi.listBranchSummaries });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const menuId = selectedId ?? defaultMenu.data?.id ?? null;
  const detail = useQuery({
    queryKey: ["catalog", "menu", menuId],
    queryFn: () => catalogApi.getMenu(menuId as string),
    enabled: !!menuId,
  });
  const [msg, setMsg] = useState<string | null>(null);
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
        <PageHeader title="Your menu" scope="Whole shop — one menu, branch prices can differ" />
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
    <div className={bar?.show ? "pb-52 md:pb-36" : undefined}>
      <PageHeader
        title="Your menu"
        scope="Whole shop — one menu, branch prices can differ"
        subtitle={
          detail.data?.menu.isPublished
            ? "Live for customers."
            : "Not live yet — tap “Put live now” when ready."
        }
        action={
          detail.data ? (
            archived ? (
              <Badge tone="neutral">Closed menu</Badge>
            ) : detail.data.menu.isPublished && !detail.data.menu.hasUnpublishedChanges ? (
              <span className="flex items-center gap-2">
                {isPrimaryMenu ? (
                  <Badge tone="success">
                    <CheckCircle2 className="h-4 w-4" aria-hidden /> Live for customers
                  </Badge>
                ) : (
                  <Badge tone="info">Published — customers mainly see the main menu</Badge>
                )}
                {canManage && menuId ? (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => setUnpublishConfirm(true)}>
                    Take offline
                  </Button>
                ) : null}
              </span>
            ) : (
              <span className="flex items-center gap-2">
                <Badge tone="warning">
                  {detail.data.menu.isPublished ? "Changes not live yet" : "Not live yet"}
                </Badge>
                {canManage && menuId ? (
                  <Button size="sm" disabled={busy} onClick={openPublishCheck}>
                    Put live now
                  </Button>
                ) : null}
              </span>
            )
          ) : undefined
        }
      />
      <PlanMenuNote />
      <DealsPlanNote />
      {/* P1 journey bar: Draft → Check → Preview → Put live, current
          step from real menu state (live+clean = done; checking =
          Check; otherwise Draft). Preview is its own screen. */}
      {detail.data ? (
        <JourneyBar
          label="Menu steps"
          steps={["Draft", "Check", "Preview", "Put live"]}
          current={publishCheckOpen ? 1 : 0}
          done={detail.data.menu.isPublished && !detail.data.menu.hasUnpublishedChanges && !publishCheckOpen}
        />
      ) : null}
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        <SeeAsCustomerLink />
        {/* Links show for whole-business catalog.manage even when the
            plan pauses writes: Preview is read-only and has no nav
            entry, so hiding these would make it unreachable. */}
        {canTenant(PERM.catalogManage) ? <MenuScreenLinks menuId={menuId} /> : null}
      </div>
      {menuList.length > 1 ? (
        <div className="mb-2 max-w-xs">
          <label htmlFor="menuPick" className="mb-1 block text-sm font-medium">
            Which menu are you changing?
          </label>
          <Select
            id="menuPick"
            value={menuId ?? ""}
            onChange={(e) => {
              if (builderDirty && e.target.value !== menuId) setPendingMenuId(e.target.value);
              else setSelectedId(e.target.value);
            }}
          >
            {menuList.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {m.isDefault ? " (main menu)" : ""}
                {isArchivedMenu(m.status) ? " (closed)" : ""}
              </option>
            ))}
          </Select>
        </div>
      ) : null}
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
            {publishFailed ? (
              <p className="mb-3 rounded-card border border-warning/50 bg-warning/10 p-3" role="alert">
                It could not go live.{" "}
                {publishCheck.isPublished
                  ? "Customers still see the previous menu exactly as it was — nothing was half-published."
                  : "Customers do not see this menu yet."}{" "}
                Fix the problem shown below, then tap “Put live now” again.
              </p>
            ) : null}
            {publishCheck.problems.length > 0 ? (
              <div className="mb-3">
                <p className="mb-2 font-semibold text-danger">
                  Fix {publishCheck.problems.length === 1 ? "this" : "these"} first — the menu cannot go live yet:
                </p>
                <ul className="space-y-2">
                  {publishCheck.problems.map((problem, index) => (
                    <li key={index} className="rounded-card border border-danger/40 px-3 py-2 text-sm">
                      <span>
                        {problem.productName && !problem.message.includes(problem.productName)
                          ? `${problem.productName}: ${problem.message}`
                          : problem.message}
                      </span>
                      {problem.productId ? (
                        <Link
                          to={`/app/menu/products/${problem.productId}`}
                          className="ms-2 font-semibold text-brand underline"
                        >
                          Fix this food
                        </Link>
                      ) : null}
                      {problem.groupId ? (
                        <Link
                          to="/app/menu/addons"
                          className="ms-2 font-semibold text-brand underline"
                        >
                          Go to add-on groups
                        </Link>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="mb-2.5 rounded-card bg-success/10 px-3 py-2 text-sm font-medium text-success" role="status">
                No problems found. This menu is ready to go live.
              </p>
            )}
            {publishWarningTexts(publishCheck).length > 0 ? (
              <div className="mb-3">
                <p className="mb-1 font-semibold">Please check:</p>
                <ul className="list-disc ps-5 text-sm text-muted">
                  {publishWarningTexts(publishCheck).map((warning, index) => (
                    <li key={index}>{warning}</li>
                  ))}
                </ul>
              </div>
            ) : null}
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
  onProductMessage,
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
  // catalog.deals: adding a new deal pauses when the plan is known to
  // exclude deals; existing deals on the menu stay changeable.
  const dealsNotEntitled = useDealsNotEntitled();
  const [addFoodGroup, setAddFoodGroup] = useState<string | null | undefined>(undefined); // undefined = closed
  const [addIsDeal, setAddIsDeal] = useState(false);
  const openAdd = (group: string | null, deal: boolean) => {
    setAddIsDeal(deal);
    setAddFoodGroup(group);
  };
  const [addGroupOpen, setAddGroupOpen] = useState(false);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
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
  const [panelDirty, setPanelDirty] = useState<Record<string, boolean>>({});
  const anyPanelDirty = Object.values(panelDirty).some(Boolean);
  const reportDirty = (key: string) => (dirty: boolean) =>
    setPanelDirty((s) => (s[key] === dirty ? s : { ...s, [key]: dirty }));
  // QA-01: batches that have not applied yet after a partial bulk failure.
  // Retrying runs ONLY these — a price delta is never applied twice.
  const [bulkRemaining, setBulkRemaining] = useState<BulkJob | null>(null);
  const products = useQuery({
    queryKey: ["catalog", "products", "all"],
    queryFn: () => catalogApi.listAllProducts(),
  });
  useEffect(() => {
    onDirtyChange(anyPanelDirty);
  }, [anyPanelDirty, onDirtyChange]);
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
      item.isAvailable ? `${item.productName} is not selling.` : `${item.productName} is selling again.`,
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
          ? `${changed} ticked food${changed === 1 ? " is" : "s are"} selling again.`
          : `${changed} ticked food${changed === 1 ? " is" : "s are"} not selling.`;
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
        <p className="mb-2 rounded-card border border-line bg-surface px-3 py-2 text-sm" role="status">
          <span className="font-semibold">This menu is closed.</span>{" "}
          <span className="text-muted">Pick another menu above.</span>
        </p>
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
        <p className="mb-2 rounded-card border border-line bg-surface px-3 py-2 text-sm" role="status">
          <span className="font-semibold">Not your main menu.</span>{" "}
          <span className="text-muted">Customers mainly see the main menu.</span>
        </p>
      ) : null}
      {branchesError ? (
        <p className="mb-4 rounded-card border border-warning/50 bg-warning/10 p-4" role="alert">
          <span className="font-semibold">Branch prices cannot be shown.</span> Your sign-in cannot list branches
          (that needs branch permission), so branch choices and different branch prices are hidden here. The shared
          menu below still works — ask the owner if a branch price needs changing.
        </p>
      ) : null}
      {/* Which branch is this menu for? Stated when it can differ;
          a single-branch shop needs no card before the first food. */}
      {branches.length > 1 || branchesError ? (
      <div className="mb-2 rounded-card border border-line bg-surface px-3 py-2">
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
            <button
              type="button"
              aria-pressed={branchViewId === null}
              onClick={() => setBranchViewId(null)}
              className={`min-h-touch rounded-control border px-3 py-1.5 text-sm font-medium lg:min-h-button ${branchViewId === null ? "border-brand bg-brand text-white" : "border-line bg-surface"}`}
            >
              Shared menu
            </button>
            {branches
              .filter((b) => detail.branchIds.length === 0 || detail.branchIds.includes(b.id))
              .map((b) => (
                <button
                  key={b.id}
                  type="button"
                  aria-pressed={branchViewId === b.id}
                  onClick={() => setBranchViewId(b.id)}
                  className={`min-h-touch rounded-control border px-3 py-1.5 text-sm font-medium lg:min-h-button ${branchViewId === b.id ? "border-brand bg-brand text-white" : "border-line bg-surface"}`}
                >
                  {b.name} only{branchStatusWord(b.status) ? ` (${branchStatusWord(b.status)})` : ""}
                </button>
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
      </div>
      ) : null}

      {branchViewId === null && !canManage && !archived && !accessLoading && !planBlocked ? (
        <p className="mb-2 rounded-card border border-line bg-surface px-3 py-2 text-sm text-muted">
          You can look here. Changing needs menu permission.
        </p>
      ) : null}
      {branchViewId !== null && branches.length > 1 ? (
        <BranchView
          detail={detail}
          menuId={menuId}
          branch={branches.find((b) => b.id === branchViewId) as BranchSummaryDto}
          sections={sectionsSorted}
          productById={productById}
          variantFromByProduct={variantFromByProduct}
          variantErrorProducts={variantErrorProducts}
          canManage={canManage}
          run={run}
        />
      ) : null}
      {branchViewId === null && canManage ? (
        <div className="mb-4 flex flex-nowrap gap-2 sm:mb-5 sm:gap-3" data-menu-actions>
          <Button size="compact" className="min-w-0 flex-1 whitespace-nowrap sm:flex-none" onClick={() => openAdd(sectionsSorted.find((sec) => sec.isActive)?.id ?? null, false)}>
            <Plus className="h-5 w-5 shrink-0" aria-hidden /> Add food
          </Button>
          {!dealsNotEntitled ? (
          <Button size="compact" variant="outline" className="min-w-0 flex-1 whitespace-nowrap sm:flex-none" onClick={() => openAdd(sectionsSorted.find((sec) => sec.isActive)?.id ?? null, true)}>
            <Plus className="h-5 w-5 shrink-0" aria-hidden /> Add deal
          </Button>
          ) : null}
          <Button size="compact" variant="outline" className="min-w-0 flex-1 whitespace-nowrap sm:flex-none" onClick={() => setAddGroupOpen((v) => !v)}>
            <Plus className="h-5 w-5 shrink-0" aria-hidden /> Add group
          </Button>
        </div>
      ) : null}

      {branchViewId === null && canManage && addGroupOpen ? (
        <AddGroupPanel
          existingNames={sectionsSorted.map((s) => s.name)}
          onCreate={(name) => {
            void createGroup(name).then((r) => {
              if (r.ok) setAddGroupOpen(false);
            });
          }}
          onClose={() => setAddGroupOpen(false)}
        />
      ) : null}

      {branchViewId === null && canManage && addFoodGroup !== undefined ? (
        <AddFoodPanel
          key={addIsDeal ? "deal" : "food"}
          isDealMode={addIsDeal}
          menuId={menuId}
          detail={detail}
          sections={sectionsSorted}
          presetGroupId={addFoodGroup}
          existingProducts={products.data ?? []}
          run={run}
          onDirtyChange={reportDirty("addFood")}
          onClose={() => setAddFoodGroup(undefined)}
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
              ).map((chip) => (
                <button
                  key={chip.value}
                  type="button"
                  aria-pressed={filter === chip.value}
                  onClick={() => setFilter(chip.value)}
                  className={`min-h-touch rounded-control border px-3 text-sm font-bold transition active:scale-95 lg:min-h-button sm:px-3.5 sm:text-sm ${
                    filter === chip.value ? "border-brand bg-brand text-on-brand" : "border-line bg-surface text-ink"
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>
            <Select
              aria-label="Sort foods"
              value={sort}
              onChange={(e) => setSort(e.target.value as BuilderSort)}
              className="min-h-touch lg:min-h-button max-w-[190px] text-sm lg:min-h-control sm:text-base"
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
        <nav aria-label="Jump to a group" className="mb-4 flex gap-1.5 overflow-x-auto pb-1 lg:hidden">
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
        <div className="mb-3 rounded-card border border-line bg-surface p-3.5 sm:p-4 text-center">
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
        </div>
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
          <section
            key={section.id}
            id={`builder-group-${section.id}`}
            className="mb-4 scroll-mt-24 rounded-card border border-line bg-surface p-3 sm:p-4"
            aria-label={section.name}
          >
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
                  editing={editingItemId === item.id}
                  onEditToggle={() => setEditingItemId(editingItemId === item.id ? null : item.id)}
                  editPanel={
                    editingItemId === item.id ? (
                      <ItemEditPanel
                        item={item}
                        detail={detail}
                        menuId={menuId}
                        sections={sectionsSorted}
                        branches={branches}
                        run={run}
                        canManage={canManage}
                        onDirtyChange={reportDirty(`edit-${item.id}`)}
                        onDone={() => setEditingItemId(null)}
                        onProductMessage={onProductMessage}
                      />
                    ) : null
                  }
                  run={run}
                  menuId={menuId}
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
          </section>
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
        <section
          id="builder-group-__other"
          className="mb-4 scroll-mt-24 rounded-card border border-line bg-surface p-3 sm:p-4"
          aria-label="Other foods"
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
                editing={editingItemId === item.id}
                onEditToggle={() => setEditingItemId(editingItemId === item.id ? null : item.id)}
                editPanel={
                  editingItemId === item.id ? (
                    <ItemEditPanel
                      item={item}
                      detail={detail}
                      menuId={menuId}
                      sections={sectionsSorted}
                      branches={branches}
                      run={run}
                      canManage={canManage}
                      onDirtyChange={reportDirty(`edit-${item.id}`)}
                      onDone={() => setEditingItemId(null)}
                      onProductMessage={onProductMessage}
                    />
                  ) : null
                }
                run={run}
                menuId={menuId}
                patchItemOptimistic={patchItemOptimistic}
              />
            ))}
          </ul>
          ) : null}
        </section>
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
              Mark not selling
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
              Mark selling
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
                type="number"
                inputMode="decimal"
                placeholder="+/- amount"
                value={bulkPrice}
                onChange={(e) => setBulkPrice(e.target.value)}
                className="max-w-[140px]"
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
  if (renaming) {
    return (
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Input aria-label="Group name" value={name} maxLength={CATALOG_LIMITS.sectionName} onChange={(e) => setName(e.target.value)} className="max-w-[260px]" autoFocus />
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
          <Button size="compact" variant="ghost" className="min-w-touch px-1 sm:min-w-10" aria-label={`Move group ${section.name} up`} disabled={!moveEnabled} title={moveEnabled ? undefined : "Pick “Menu order” and clear the filter to move groups"} onClick={() => moveGroup(-1)}>
            <ArrowUp className="h-5 w-5" aria-hidden />
          </Button>
          <Button size="compact" variant="ghost" className="min-w-touch px-1 sm:min-w-10" aria-label={`Move group ${section.name} down`} disabled={!moveEnabled} title={moveEnabled ? undefined : "Pick “Menu order” and clear the filter to move groups"} onClick={() => moveGroup(1)}>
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
  patchItemOptimistic,
  dragEnabled = false,
  moveEnabled = true,
  onDragStart,
  onDragEnd,
  onDropOn,
}: {
  item: MenuItemDto;
  product?: ProductDto;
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
    <li
      className={`rounded-card border border-line bg-surface px-2.5 py-2 ${finished ? "opacity-75" : ""}`}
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
          <label className="flex min-w-touch sm:min-w-10 cursor-pointer items-center justify-center">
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
          <img src={resolveMediaUrl(product.imageUrl) ?? undefined} alt="" className="h-11 w-11 shrink-0 rounded-card object-cover sm:h-14 sm:w-14" loading="lazy" decoding="async" width={56} height={56}  referrerPolicy="no-referrer"/>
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
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              placeholder="Price" 
              value={priceText}
              onChange={(e) => setPriceText(e.target.value)}
              className="max-w-[110px]"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === "Enter") savePrice();
                if (e.key === "Escape") setPriceEditing(false);
              }}
            />
            <Button size="sm" onClick={savePrice}>
              Save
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
            <Button size="compact" variant="ghost" className="min-w-touch px-1 sm:min-w-10" aria-label={`Move ${item.productName} up`} disabled={!moveEnabled} title={moveEnabled ? undefined : "Pick “Menu order” and clear the filter to move foods"} onClick={() => onMove(-1)}>
              <ArrowUp className="h-5 w-5" aria-hidden />
            </Button>
            <Button size="compact" variant="ghost" className="min-w-touch px-1 sm:min-w-10" aria-label={`Move ${item.productName} down`} disabled={!moveEnabled} title={moveEnabled ? undefined : "Pick “Menu order” and clear the filter to move foods"} onClick={() => onMove(1)}>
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
    </li>
  );
}

function AddGroupPanel({
  existingNames,
  onCreate,
  onClose,
}: {
  existingNames: string[];
  onCreate: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const suggestions = remainingSuggestions(existingNames);
  return (
    <div className="mb-3 rounded-card border border-line bg-surface p-3.5">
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
          className="max-w-[300px]"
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
    </div>
  );
}

function AddFoodPanel({
  isDealMode = false,
  menuId,
  detail,
  sections,
  presetGroupId,
  existingProducts,
  run,
  onDirtyChange,
  onClose,
}: {
  isDealMode?: boolean;
  menuId: string;
  detail: MenuDetail;
  sections: MenuSectionDto[];
  presetGroupId: string | null;
  existingProducts: ProductDto[];
  run: RunFn;
  onDirtyChange?: (dirty: boolean) => void;
  onClose: () => void;
}) {
  const isFirstFood = !isDealMode && detail.items.length === 0;
  const [photo, setPhoto] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [groupId, setGroupId] = useState<string | null>(
    presetGroupId ?? sections.find((s) => s.isActive)?.id ?? null,
  );
  // When no groups exist yet, open inline new-group input right away so saving
  // never dead-ends on a hidden required group picker.
  const [newGroup, setNewGroup] = useState<string | null>(
    sections.length === 0 && !presetGroupId ? "" : null,
  ); // null = not creating
  const [moreOpen, setMoreOpen] = useState(false);
  const [description, setDescription] = useState("");
  const [kitchenNote, setKitchenNote] = useState("");
  const [discount, setDiscount] = useState<DiscountDraft>({ ...NO_DISCOUNT });
  const [dealComponents, setDealComponents] = useState<DealComponentDraft[]>([]);
  const [dealSelling, setDealSelling] = useState(true);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [existingSearch, setExistingSearch] = useState("");
  const [photoUploading, setPhotoUploading] = useState(false);
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();
  const dirty = !!(name.trim() || price.trim() || description.trim() || kitchenNote.trim() || photo || discount.enabled || dealComponents.length > 0 || !dealSelling || (newGroup ?? "").trim());
  // Callback identity changes every parent render; depend on dirty only,
  // or cleanup/effect ping-pong (false/true) loops forever while typing.
  const dirtyCallback = useRef(onDirtyChange);
  dirtyCallback.current = onDirtyChange;
  useEffect(() => {
    dirtyCallback.current?.(dirty);
    return () => dirtyCallback.current?.(false);
  }, [dirty]);
  // Remember what a failed multi-step save already created, so a retry
  // finishes the job instead of minting a duplicate group/food.
  const createdSectionId = useRef<string | null>(null);
  const createdProductId = useRef<string | null>(null);

  const nextOrderFor = (sectionId: string | null) =>
    nextDisplayOrder(detail.items.filter((i) => (i.sectionId ?? null) === sectionId));

  const save = async (addAnother = false) => {
    const validated = validateProductFields({
      name,
      description,
      priceText: price,
      priceLabel: isDealMode ? "deal price" : "price",
      imageUrl: photo,
      discount,
      isDeal: isDealMode,
      dealComponents,
    });
    const nextErrors: Record<string, string> = {
      ...(validated.errors.name ? { name: validated.errors.name } : {}),
      ...(validated.errors.description ? { description: validated.errors.description } : {}),
      ...(validated.errors.price
        ? { price: isDealMode ? validated.errors.price : `${validated.errors.price} Or leave it empty for now — but the menu cannot go live until this food has a price or sizes.` }
        : {}),
      ...(validated.errors.dealComponents ? { dealComponents: validated.errors.dealComponents } : {}),
      ...(validated.errors.discount ? { discount: validated.errors.discount } : {}),
      ...(validated.errors.imageUrl ? { imageUrl: validated.errors.imageUrl } : {}),
    };
    const noteProblem = lengthProblem(kitchenNote, CATALOG_LIMITS.prepNotes, "The kitchen note");
    if (noteProblem) nextErrors.kitchenNote = noteProblem;
    // Owner rule 2026-12-16: without a group, do not create/add a food.
    if (newGroup === null && groupId === null)
      nextErrors.group = "Pick a group for this food, or make a new group.";
    else if (newGroup !== null && !newGroup.trim()) nextErrors.group = "Write the new group's name, or pick a group above.";
    else if (newGroup !== null) {
      const groupProblem = lengthProblem(newGroup, CATALOG_LIMITS.sectionName, "The group name");
      if (groupProblem) nextErrors.group = groupProblem;
    }
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      setError("Please fix the marked fields below, then save again.");
      if (nextErrors.kitchenNote || nextErrors.discount) setMoreOpen(true);
      const firstId = nextErrors.name ? "addFoodName"
        : nextErrors.description ? "addFoodDesc"
        : nextErrors.price ? "addFoodPrice"
        : nextErrors.dealComponents ? "addFood-deal-search"
        : nextErrors.discount ? "addFood-discount-value"
        : nextErrors.kitchenNote ? "addFoodNote" : null;
      if (firstId) document.getElementById(firstId)?.focus();
      return;
    }
    if (photoUploading) {
      setError("Your photo is still sending. Wait a moment, then tap Save food — saving now would save without the photo.");
      return;
    }
    const priceValue = validated.priceValue;
    if (priceValue === 0) {
      confirmZero(`${name.trim()} will be free for customers. Is that right?`, () => void doSave(priceValue, validated.discountValue, addAnother));
      return;
    }
    await doSave(priceValue, validated.discountValue, addAnother);
  };

  const doSave = async (priceValue: number | null, discountValue: number | null, addAnother = false) => {
    setError(null);
    setBusy(true);
    const result = await run(async () => {
      let sectionId = groupId;
      if (newGroup !== null) {
        if (!createdSectionId.current) {
          const created = await catalogApi.createSection(menuId, {
            name: newGroup.trim(),
            displayOrder: nextDisplayOrder(detail.sections),
          });
          createdSectionId.current = created.id;
        }
        sectionId = createdSectionId.current;
      }
      const retrying = !!createdProductId.current;
      if (!createdProductId.current) {
        // F-01: the group rides the create — placement is atomic, so
        // there is no addItem after (re-adding the same group 409s).
        const product = await catalogApi.createProduct(
          productWriteBody(null, {
            sectionId,
            name: name.trim(),
            description: description.trim() || null,
            imageUrl: photo,
            basePrice: priceValue,
            prepNotes: kitchenNote.trim() || null,
            ...discountWriteFields(discount, discountValue),
            isDeal: isDealMode,
            dealComponents: isDealMode
              ? dealComponents.map((c) => ({ componentProductId: c.componentProductId, quantity: c.quantity }))
              : [],
          }),
        );
        createdProductId.current = product.id;
      } else {
        // Retry after a partial save: apply any corrections typed since.
        const existing = await catalogApi.getProductDetail(createdProductId.current);
        await catalogApi.updateProduct(
          createdProductId.current,
          productWriteBody(existing.product, {
            name: name.trim(),
            description: description.trim() || null,
            imageUrl: photo,
            basePrice: priceValue,
            prepNotes: kitchenNote.trim() || null,
            ...discountWriteFields(discount, discountValue),
            isDeal: isDealMode,
            dealComponents: isDealMode
              ? dealComponents.map((c) => ({ componentProductId: c.componentProductId, quantity: c.quantity }))
              : [],
          }),
        );
      }
      // Retry after a partial save: the food was placed in its group
      // at create, so only a group changed since needs a move (or, for
      // a food made before atomic placement, its first placement).
      // A fresh create above is already placed — nothing to do.
      if (retrying) {
        const fresh = await catalogApi.getMenu(menuId);
        const placed = fresh.items.find((i) => i.productId === createdProductId.current);
        if (!placed) {
          await catalogApi.addItem(menuId, {
            productId: createdProductId.current,
            sectionId,
            price: null,
            description: null,
            displayOrder: nextDisplayOrder(fresh.items.filter((i) => (i.sectionId ?? null) === sectionId)),
            isAvailable: true,
            dineIn: true,
            takeaway: true,
            whatsAppOrdering: true,
            delivery: true,
          });
        } else if ((placed.sectionId ?? null) !== sectionId) {
          await catalogApi.updateItem(
            menuId,
            placed.id,
            itemBody(placed, {
              sectionId,
              displayOrder: nextDisplayOrder(
                fresh.items.filter((i) => (i.sectionId ?? null) === sectionId && i.id !== placed.id),
              ),
            }),
          );
        }
      }
      if (isDealMode && !dealSelling) await catalogApi.deactivateProduct(createdProductId.current);
    }, isDealMode && !dealSelling
      ? `${name.trim()} deal added to your menu, turned off. Turn it on when you are ready to sell it.`
      : `${name.trim()} added to your menu.`);
    setBusy(false);
    // Keep the panel (and everything typed) open when the save failed.
    if (result.ok && addAnother) {
      // Save-and-add-another: keep the group (and deal/food choice),
      // clear the rest so the next food can be typed straight away.
      createdProductId.current = null;
      if (newGroup !== null) {
        setGroupId(createdSectionId.current);
        setNewGroup(null);
        createdSectionId.current = null;
      }
      setPhoto(null);
      setName("");
      setPrice("");
      setDescription("");
      setKitchenNote("");
      setDiscount({ ...NO_DISCOUNT });
      setDealComponents([]);
      setDealSelling(true);
      setFieldErrors({});
      setError(null);
      requestAnimationFrame(() => document.getElementById("addFoodName")?.focus());
    } else if (result.ok) onClose();
    else setError(`That did not save fully. Your words are still here — fix the problem above and tap ${isDealMode ? "Save deal" : "Save food"} again; nothing will be duplicated.`);
  };

  const chipClass = (active: boolean) =>
    `min-h-touch rounded-control border px-3 py-1.5 text-sm font-medium lg:min-h-button ${active ? "border-brand bg-brand text-white" : "border-line bg-surface text-ink"}`;

  return (
    <div className="mb-3 rounded-card border-2 border-brand/40 bg-surface p-3.5">
      <h3 className="text-base font-semibold">
        {isDealMode ? "Add a deal" : isFirstFood ? "Add your first food item" : "Add a food"}
      </h3>
      <p className="mb-3 text-sm text-muted">
        {isDealMode
          ? "Combine foods you already sell into one deal price."
          : "Add a food item so customers can see it in your menu. Name, group and price are enough to start."}
      </p>
      {error ? (
        <div className="mb-3">
          <ErrorState message={error} />
        </div>
      ) : null}
      <Field label={isDealMode ? "Deal name" : "Food name"} htmlFor="addFoodName" error={fieldErrors.name}>
        <Input id="addFoodName" maxLength={CATALOG_LIMITS.productName} value={name} onChange={(e) => setName(e.target.value)} placeholder={isDealMode ? "e.g. Burger Deal" : "e.g. Chicken Burger"} autoFocus />
      </Field>
      {fieldErrors.group ? <p role="alert" className="mb-2 text-sm font-medium text-danger">{fieldErrors.group}</p> : null}
      <div className="mb-2.5">
        <p className="mb-1.5 text-sm font-semibold">Group <span className="font-normal text-muted">(required)</span></p>
        {sections.length === 0 && newGroup === null ? (
          <p className="mb-2 text-sm text-muted">No groups yet — tap “+ New group”. A food needs a group.</p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {sections.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={newGroup === null && groupId === s.id}
              className={chipClass(newGroup === null && groupId === s.id)}
              onClick={() => {
                setGroupId(s.id);
                setNewGroup(null);
              }}
            >
              {s.name}
              {!s.isActive ? " (hidden)" : ""}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={newGroup !== null}
            className={chipClass(newGroup !== null)}
            onClick={() => setNewGroup(newGroup ?? "")}
          >
            + New group
          </button>
        </div>
        {newGroup !== null ? (
          <Input
            aria-label="New group name"
            maxLength={CATALOG_LIMITS.sectionName}
            value={newGroup}
            onChange={(e) => setNewGroup(e.target.value)}
            placeholder="New group name, e.g. Burgers"
            className="mt-2 max-w-[300px]"
          />
        ) : null}
      </div>
      {newGroup === null && groupId !== null && sections.find((sec) => sec.id === groupId)?.isActive === false ? (
        <p className="mb-3 text-sm font-medium text-warning" role="status">
          This group is hidden from customers, so the food will not show until you show the group again.
        </p>
      ) : null}
      <Field label={isDealMode ? `Deal price (${currencyLabel()})` : `Price (${currencyLabel()})`} htmlFor="addFoodPrice" error={fieldErrors.price} helper={isDealMode ? undefined : "Leave empty only if you will add sizes after saving."}>
        <Input id="addFoodPrice" type="number" inputMode="decimal" min={0} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} placeholder={isDealMode ? "e.g. 799" : "e.g. 450"} className="max-w-[200px]" />
      </Field>
      {isDealMode ? (
        <DealComponentsEditor
          idPrefix="addFood"
          components={dealComponents}
          onChange={setDealComponents}
          products={existingProducts}
          error={fieldErrors.dealComponents}
          dealPrice={(() => { const v = parseMoney(price, { allowEmpty: true }); return "error" in v ? null : v.value; })()}
          discount={discount}
        />
      ) : null}
      {isDealMode ? (
        <div className="mb-2">
          <Switch label="Selling this deal" checked={dealSelling} onChange={setDealSelling} />
          <p className="text-sm text-muted">
            {dealSelling ? "Customers can order this deal." : "Turned off: customers will not see this deal until you turn it on."}
          </p>
        </div>
      ) : null}
      {fieldErrors.imageUrl ? <p role="alert" className="mb-3 text-sm font-medium text-danger">{fieldErrors.imageUrl}</p> : null}
      <OptionalDisclosure
        summary="Description & photo"
        hint="(optional)"
        defaultOpen={Boolean(description || photo || fieldErrors.description || fieldErrors.imageUrl)}
        className="mb-2.5"
      >
        <DescriptionField id="addFoodDesc" value={description} onChange={setDescription} error={fieldErrors.description} />
        <div className="mb-1">
          <p className="mb-1 text-sm font-semibold">Photo <span className="font-normal text-muted">(optional)</span></p>
          <ImageUpload id="addFoodPhoto" purpose="menu-item" value={photo} onChange={(url) => setPhoto(url)} onUploadingChange={setPhotoUploading} collapsible />
        </div>
      </OptionalDisclosure>
      <button
        type="button"
        aria-expanded={moreOpen}
        className="mb-2 flex min-h-touch items-center gap-1 text-sm font-semibold text-brand lg:min-h-button"
        onClick={() => setMoreOpen((v) => !v)}
      >
        More options (discount, kitchen note) <ChevronDown className={`h-4 w-4 transition-transform ${moreOpen ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {moreOpen ? (
        <div className="mb-4 rounded-card border border-line bg-surface p-3">
          <DiscountFields
            idPrefix="addFood"
            draft={discount}
            onChange={setDiscount}
            error={fieldErrors.discount}
            usualPrice={(() => { const v = parseMoney(price, { allowEmpty: true }); return "error" in v ? null : v.value; })()}
          />
          <Field label="Note for the kitchen" htmlFor="addFoodNote" optional helper="Staff only." error={fieldErrors.kitchenNote}>
            <Input maxLength={CATALOG_LIMITS.prepNotes} id="addFoodNote" value={kitchenNote} onChange={(e) => setKitchenNote(e.target.value)} placeholder="e.g. Always well done" />
          </Field>
          {!isDealMode ? (
            <p className="text-sm text-muted">Sizes and extras can be added right after saving — tap Edit on the food.</p>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button size="compact" disabled={busy || photoUploading} onClick={() => void save()}>
          {busy ? "Saving…" : photoUploading ? "Photo sending…" : isDealMode ? "Save deal" : "Save food"}
        </Button>
        <Button size="compact" variant="outline" disabled={busy || photoUploading} onClick={() => void save(true)}>
          {isDealMode ? "Save & add another deal" : "Save & add another"}
        </Button>
        {photoUploading ? <span className="text-sm text-muted">Wait for the photo to finish sending, then save.</span> : null}
        {zeroDialog}
        <Button size="compact" variant="ghost" onClick={onClose}>
          Go back
        </Button>
      </div>

      {!isDealMode && existingProducts.length > 0 ? (
        <details className="mt-3 border-t border-line pt-2">
          <summary className="flex min-h-touch cursor-pointer items-center text-sm font-semibold lg:min-h-button">Already added a food? Put it on this menu</summary>
          <Input
            aria-label="Find a food you already added"
            placeholder="Find a food…"
            value={existingSearch}
            onChange={(e) => setExistingSearch(e.target.value)}
            className="mt-2 max-w-[300px]"
          />
          <ul className="mt-2 space-y-2">
            {existingProducts
              // The same food may sit in a different group; only a repeat
              // in the SAME group is refused by the backend.
              .filter(
                (prod) =>
                  !detail.items.some(
                    (i) => i.productId === prod.id && (i.sectionId ?? null) === (newGroup === null ? groupId : null),
                  ),
              )
              .filter((prod) => prod.name.toLowerCase().includes(existingSearch.trim().toLowerCase()))
              .slice(0, 50)
              .map((prod) => {
                const targetSection =
                  newGroup === null ? sections.find((sec) => sec.id === groupId) : undefined;
                const hiddenTarget = targetSection?.isActive === false;
                const notShowing = !prod.isActive || hiddenTarget;
                return (
                  <li key={prod.id} className="flex items-center justify-between gap-2 rounded-control border border-line px-3 py-2">
                    <span>
                      {prod.name}{" "}
                      <span className="text-sm text-muted">{prod.basePrice != null ? money(prod.basePrice, prod.currency) : ""}</span>
                      {!prod.isActive ? <Badge tone="danger" className="ms-2">Not selling anywhere</Badge> : null}{" "}
                      <DealBadge product={prod} /> <DiscountBadge product={prod} />
                      <DealComponentsLine product={prod} />
                      {prod.description ? <span className="line-clamp-2 break-words text-sm text-muted">{prod.description}</span> : null}
                    </span>
                    <Button
                      size="sm"
                      onClick={() => {
                        if (newGroup === null && groupId === null) {
                          setFieldErrors((e) => ({ ...e, group: "Pick a group for this food, or make a new group." }));
                          setError("Pick a group for this food, or make a new group.");
                          return;
                        }
                        if (newGroup !== null && !newGroup.trim()) {
                          setFieldErrors((e) => ({ ...e, group: "Write the new group's name, or pick a group above." }));
                          setError("Write the new group's name, or pick a group above.");
                          return;
                        }
                        void run(
                          async () => {
                            let sectionId = groupId;
                            if (newGroup !== null) {
                              if (!createdSectionId.current) {
                                const created = await catalogApi.createSection(menuId, {
                                  name: newGroup.trim(),
                                  displayOrder: nextDisplayOrder(detail.sections),
                                });
                                createdSectionId.current = created.id;
                              }
                              sectionId = createdSectionId.current;
                            }
                            await catalogApi.addItem(menuId, {
                              productId: prod.id,
                              sectionId,
                              price: null,
                              description: null,
                              displayOrder: nextOrderFor(sectionId),
                              isAvailable: true,
                              dineIn: true,
                              takeaway: true,
                              whatsAppOrdering: true,
                              delivery: true,
                            });
                          },
                          notShowing
                            ? `${prod.name} added, but customers will not see it yet — ${
                                !prod.isActive
                                  ? "it is stopped from selling everywhere. Start it selling to show it."
                                  : "this group is hidden. Show the group to show it."
                              }`
                            : `${prod.name} added to your menu.`,
                          { noLiveClaim: notShowing },
                        ).then((r) => {
                          if (r.ok) onClose();
                        });
                      }}
                    >
                      <Plus className="h-4 w-4" aria-hidden /> Add
                    </Button>
                  </li>
                );
              })}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function ItemEditPanel({
  item,
  detail,
  menuId,
  sections,
  branches,
  run,
  canManage,
  onDirtyChange,
  onDone,
  onProductMessage,
}: {
  item: MenuItemDto;
  detail: MenuDetail;
  menuId: string;
  sections: MenuSectionDto[];
  branches: BranchSummaryDto[];
  run: RunFn;
  canManage: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onDone: () => void;
  onProductMessage: (result: DeleteProductResult) => void;
}) {
  const productDetail = useQuery({
    queryKey: ["catalog", "product-detail", item.productId],
    queryFn: () => catalogApi.getProductDetail(item.productId),
  });
  const p = productDetail.data?.product;
  const [name, setName] = useState<string | null>(null);
  const [photo, setPhoto] = useState<string | null | undefined>(undefined);
  // ONE price (owner directive): what customers pay here. Saving makes
  // it the price everywhere and clears any menu-only price (onePricePlan).
  const [price, setPrice] = useState<string | null>(null);
  const [placementDescription, setPlacementDescription] = useState<string | null>(null);
  const [removeConfirm, setRemoveConfirm] = useState(false);
  const copiedProductId = useRef<string | null>(null);
  const [groupId, setGroupId] = useState<string | null | undefined>(undefined);
  const [description, setDescription] = useState<string | null>(null);
  const [kitchenNote, setKitchenNote] = useState<string | null>(null);
  const [ways, setWays] = useState<{ dineIn: boolean; takeaway: boolean; delivery: boolean; whatsAppOrdering: boolean } | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [discount, setDiscount] = useState<DiscountDraft | null>(null);
  const [dealComponents, setDealComponents] = useState<DealComponentDraft[] | null>(null);
  const [dealSelling, setDealSelling] = useState<boolean | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [photoUploading, setPhotoUploading] = useState(false);
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();
  const dirty =
    name !== null || photo !== undefined || price !== null ||
    placementDescription !== null || groupId !== undefined || description !== null || kitchenNote !== null || ways !== null ||
    discount !== null || dealComponents !== null || dealSelling !== null;
  // Callback identity changes every parent render; depend on dirty only,
  // or cleanup/effect ping-pong (false/true) loops forever while typing.
  const dirtyCallback = useRef(onDirtyChange);
  dirtyCallback.current = onDirtyChange;
  useEffect(() => {
    dirtyCallback.current?.(dirty);
    return () => dirtyCallback.current?.(false);
  }, [dirty]);

  const shownName = name ?? p?.name ?? item.productName;
  const shownPhoto = photo === undefined ? (p?.imageUrl ?? null) : photo;
  const shownPriceValue = shownOnePrice(item.price, p?.basePrice);
  const shownPrice = price ?? (shownPriceValue == null ? "" : String(shownPriceValue));
  const hadDifferentMenuPrice = item.price != null && item.price !== (p?.basePrice ?? null);
  const activeVariants = (productDetail.data?.variants ?? []).filter((v) => v.isActive);
  const variantFrom = activeVariants.length > 0 ? Math.min(...activeVariants.map((v) => v.price)) : null;
  const shownGroup = groupId === undefined ? (item.sectionId ?? null) : groupId;
  const shownDiscount = discount ?? discountDraftOf(p);
  const isDeal = !!p?.isDeal;
  // Copying a deal creates a NEW deal (catalog.deals); copying a food
  // is unaffected, and changing this deal stays open either way.
  const dealsNotEntitled = useDealsNotEntitled();
  const shownComponents: DealComponentDraft[] =
    dealComponents ??
    (p?.dealComponents ?? []).map((c) => ({
      componentProductId: c.componentProductId,
      componentName: c.componentName ?? null,
      quantity: c.quantity,
    }));
  const shownSelling = dealSelling ?? item.productIsActive;
  // Component candidates come from the same all-foods read the builder
  // already caches; only fetched when this panel edits a deal.
  const allProducts = useQuery({
    queryKey: ["catalog", "products", "all"],
    queryFn: () => catalogApi.listAllProducts(),
    enabled: isDeal,
  });
  const shownWays = ways ?? {
    dineIn: item.dineIn,
    takeaway: item.takeaway,
    delivery: item.delivery,
    whatsAppOrdering: item.whatsAppOrdering,
  };

  const save = async () => {
    if (productDetail.isError || !p) {
      setError("This food's details could not be loaded, so saving would lose your changes. Tap Try again below first.");
      return;
    }
    const validated = validateProductFields({
      name: shownName,
      description: description ?? p.description ?? "",
      priceText: shownPrice,
      priceLabel: isDeal ? "deal price" : "price",
      imageUrl: shownPhoto,
      discount: shownDiscount,
      isDeal,
      dealComponents: shownComponents,
      dealSelfProductId: item.productId,
    });
    const nextErrors: Record<string, string> = {
      ...(validated.errors.name ? { name: validated.errors.name } : {}),
      ...(validated.errors.description ? { description: validated.errors.description } : {}),
      ...(validated.errors.price ? { price: validated.errors.price } : {}),
      ...(validated.errors.discount ? { discount: validated.errors.discount } : {}),
      ...(validated.errors.dealComponents ? { dealComponents: validated.errors.dealComponents } : {}),
      ...(validated.errors.imageUrl ? { imageUrl: validated.errors.imageUrl } : {}),
    };
    const placementProblem = lengthProblem(placementDescription ?? item.description ?? "", CATALOG_LIMITS.placementDescription, "The wording on this menu");
    if (placementProblem) nextErrors.placementDescription = placementProblem;
    const noteProblem = lengthProblem(kitchenNote ?? p.prepNotes ?? "", CATALOG_LIMITS.prepNotes, "The kitchen note");
    if (noteProblem) nextErrors.kitchenNote = noteProblem;
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      setError("Please fix the marked fields below, then save again.");
      if (nextErrors.placementDescription || nextErrors.kitchenNote) setMoreOpen(true);
      const firstId = nextErrors.name ? `name-${item.id}`
        : nextErrors.description ? `desc-${item.id}`
        : nextErrors.price ? `price-${item.id}`
        : nextErrors.dealComponents ? `edit-${item.id}-deal-search`
        : nextErrors.discount ? `edit-${item.id}-discount-value` : null;
      if (firstId) document.getElementById(firstId)?.focus();
      return;
    }
    if (photoUploading) {
      setError("Your photo is still sending. Wait a moment, then tap Save food — saving now would keep the old photo.");
      return;
    }
    if (validated.priceValue === 0 && activeVariants.length === 0) {
      confirmZero(`${shownName.trim()} will be free for customers. Is that right?`, () =>
        void doSave(validated.priceValue, validated.discountValue),
      );
      return;
    }
    await doSave(validated.priceValue, validated.discountValue);
  };

  const doSave = async (typedPrice: number | null, discountValue: number | null) => {
    if (!p) return;
    setError(null);
    setBusy(true);
    const groupChanged = shownGroup !== (item.sectionId ?? null);
    const plan = onePricePlan({ menuPrice: item.price, foodPrice: p.basePrice, typedPrice });
    const result = await run(
      async () => {
        await catalogApi.updateProduct(
          item.productId,
          productWriteBody(p, {
            name: shownName.trim(),
            description: (description ?? p.description ?? "").trim() || null,
            imageUrl: shownPhoto,
            basePrice: plan.foodPrice,
            prepNotes: (kitchenNote ?? p.prepNotes ?? "").trim() || null,
            ...discountWriteFields(shownDiscount, discountValue),
            isDeal,
            dealComponents: isDeal
              ? shownComponents.map((c) => ({ componentProductId: c.componentProductId, quantity: c.quantity }))
              : [],
          }),
          );
        if (isDeal && shownSelling !== item.productIsActive) {
          if (shownSelling) await catalogApi.activateProduct(item.productId);
          else await catalogApi.deactivateProduct(item.productId);
        }
        await catalogApi.updateItem(
          menuId,
          item.id,
          itemBody(item, {
            price: plan.menuPrice,
            description:
              placementDescription === null ? (item.description ?? null) : placementDescription.trim() || null,
            sectionId: shownGroup,
            displayOrder: groupChanged
              ? nextDisplayOrder(detail.items.filter((i) => (i.sectionId ?? null) === shownGroup && i.id !== item.id))
              : item.displayOrder,
            ...shownWays,
          }),
        );
      },
      `${shownName.trim()} saved.`,
      { publishAffectedProductIds: [item.productId] },
    );
    setBusy(false);
    if (result.ok) onDone();
    else setError(`That did not save fully. Everything you typed is still here — fix the problem above and tap ${isDeal ? "Save deal" : "Save food"} again.`);
  };

  return (
    <div className="mt-2.5 border-t border-line pt-2.5">
      <h3 className="mb-2 font-semibold">
        Change {item.productName} {isDeal ? <DealBadge product={p} /> : null}
      </h3>
      {error ? (
        <div className="mb-3">
          <ErrorState message={error} />
        </div>
      ) : null}
      {productDetail.isError ? (
        <div className="mb-3">
          <ErrorState
            message="This food's details could not be loaded. Saving is paused so your changes are not lost."
            onRetry={() => void productDetail.refetch()}
          />
        </div>
      ) : null}
      <div className="mb-2.5">
        <p className="mb-1 text-sm font-semibold">Photo <span className="font-normal text-muted">(optional)</span></p>
        <ImageUpload id={`photo-${item.id}`} purpose="menu-item" value={shownPhoto} onChange={(url) => setPhoto(url)} onUploadingChange={setPhotoUploading} collapsible />
      </div>
      <Field label={isDeal ? "Deal name" : "Food name"} htmlFor={`name-${item.id}`} error={fieldErrors.name}>
        <Input id={`name-${item.id}`} maxLength={CATALOG_LIMITS.productName} value={shownName} onChange={(e) => setName(e.target.value)} />
      </Field>
      <DescriptionField id={`desc-${item.id}`} value={description ?? p?.description ?? ""} onChange={setDescription} error={fieldErrors.description} />
      <div className="flex flex-wrap gap-x-4">
        <Field
          label={plainPriceLabel(p?.currency, isDeal)}
          htmlFor={`price-${item.id}`}
          helper={activeVariants.length > 0 ? "Customer pays the size price." : undefined}
          error={fieldErrors.price}
        >
          <Input id={`price-${item.id}`} type="number" inputMode="decimal" min={0} step="0.01" value={shownPrice} onChange={(e) => setPrice(e.target.value)} className="max-w-[180px]" />
        </Field>
        <Field label="Group" htmlFor={`group-${item.id}`} helper={shownGroup === null ? "Pick a group for this food." : undefined}>
          <Select id={`group-${item.id}`} value={shownGroup ?? ""} onChange={(e) => { if (e.target.value) setGroupId(e.target.value); }} className="max-w-[220px]">
            {shownGroup === null ? <option value="">No group yet — pick a group</option> : null}
            {sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {!s.isActive ? " (hidden)" : ""}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      {hadDifferentMenuPrice ? (
        <p className="mb-2.5 rounded-card border border-warning/50 bg-warning/10 px-3 py-2 text-sm" role="status">
          This menu had a different price ({money(item.price as number, item.currency ?? p?.currency)}), and
          that is the price shown above. When you save, this becomes the one price everywhere this{" "}
          {isDeal ? "deal" : "food"} is sold — other menus too. Only a branch can be different.
        </p>
      ) : null}
      {isDeal ? (
        <>
          <DealComponentsEditor
            idPrefix={`edit-${item.id}`}
            components={shownComponents}
            onChange={setDealComponents}
            products={allProducts.data ?? []}
            error={fieldErrors.dealComponents}
            dealPrice={(() => { const v = parseMoney(shownPrice, { allowEmpty: true }); return "error" in v ? null : v.value; })()}
            discount={shownDiscount}
            currency={p?.currency}
            disabled={!canManage}
            excludeProductId={item.productId}
          />
          <div className="mb-1">
            <Switch label="Selling this deal" checked={shownSelling} disabled={!canManage} onChange={setDealSelling} />
            <p className="text-sm text-muted">
              {shownSelling ? "Customers can order this deal." : "Turned off: customers will not see this deal until you turn it on."}
            </p>
          </div>
        </>
      ) : null}
      <DiscountFields
        idPrefix={`edit-${item.id}`}
        draft={shownDiscount}
        onChange={setDiscount}
        error={fieldErrors.discount}
        usualPrice={(() => { const v = parseMoney(shownPrice, { allowEmpty: true }); return "error" in v ? null : v.value; })()}
        currency={p?.currency}
        disabled={!canManage}
      />
      {fieldErrors.imageUrl ? <p role="alert" className="mb-3 text-sm font-medium text-danger">{fieldErrors.imageUrl}</p> : null}

      {/* Sizes/variants + add-ons live HERE, in the owner's Edit panel —
          not behind a link in More options (owner report 2026-12-14:
          functionality was absent from his journey). */}
      {isDeal ? null : productDetail.data ? (
        <div className="mt-3">
          <VariantsEditor
            productId={item.productId}
            variants={productDetail.data.variants}
            currency={p?.currency}
            canManage={canManage}
            onChanged={async (ok) => {
              // Serialize with any in-flight builder change: run() refuses
              // while busy, and a refused publish would silently leave
              // this saved change off the live menu. Retry until it lands.
              for (let attempt = 0; attempt < 40; attempt += 1) {
                const result = await run(async () => undefined, ok, { publishAffectedProductIds: [item.productId] });
                if (result.ok) break;
                await new Promise((r) => setTimeout(r, 250));
              }
              await productDetail.refetch();
            }}
          />
          <ModifierGroupsEditor
            productId={item.productId}
            groups={productDetail.data.modifierGroups}
            currency={p?.currency}
            canManage={canManage}
            onChanged={async (ok) => {
              // Serialize with any in-flight builder change: run() refuses
              // while busy, and a refused publish would silently leave
              // this saved change off the live menu. Retry until it lands.
              for (let attempt = 0; attempt < 40; attempt += 1) {
                const result = await run(async () => undefined, ok, { publishAffectedProductIds: [item.productId] });
                if (result.ok) break;
                await new Promise((r) => setTimeout(r, 250));
              }
              await productDetail.refetch();
            }}
          />
        </div>
      ) : productDetail.isLoading ? (
        <p className="mt-4 text-sm text-muted">Loading sizes and add-ons…</p>
      ) : null}

      <button
        type="button"
        aria-expanded={moreOpen}
        className="mb-2 flex min-h-touch items-center gap-1 font-semibold text-brand"
        onClick={() => setMoreOpen((v) => !v)}
      >
        More options <ChevronDown className={`h-4 w-4 transition-transform ${moreOpen ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {moreOpen ? (
        <div className="mb-3">
          {item.description || placementDescription ? (
            <Field label="Wording on this menu only" htmlFor={`placement-desc-${item.id}`} optional helper="Shown on this menu instead of the description." error={fieldErrors.placementDescription}>
              <Textarea maxLength={CATALOG_LIMITS.placementDescription} id={`placement-desc-${item.id}`} value={placementDescription ?? item.description ?? ""} onChange={(e) => setPlacementDescription(e.target.value)} />
            </Field>
          ) : null}
          {variantFrom != null ? (
            <p className="mb-3 text-sm text-muted">Sizes from {money(variantFrom, p?.currency)}. Customer pays the size price.</p>
          ) : null}
          <Field label="Note for the kitchen" htmlFor={`note-${item.id}`} optional helper="Staff only." error={fieldErrors.kitchenNote}>
            <Input maxLength={CATALOG_LIMITS.prepNotes} id={`note-${item.id}`} value={kitchenNote ?? p?.prepNotes ?? ""} onChange={(e) => setKitchenNote(e.target.value)} />
          </Field>
          <p className="mb-1 mt-2 text-sm font-semibold">Customers can order this food:</p>
          <div className="grid grid-cols-2 gap-x-3">
          <Switch checked={shownWays.dineIn} onChange={(v) => setWays({ ...shownWays, dineIn: v })} label="At a table (dine-in)" />
          <Switch checked={shownWays.takeaway} onChange={(v) => setWays({ ...shownWays, takeaway: v })} label="Takeaway" />
          <Switch checked={shownWays.delivery} onChange={(v) => setWays({ ...shownWays, delivery: v })} label="Home delivery" />
          <Switch checked={shownWays.whatsAppOrdering} onChange={(v) => setWays({ ...shownWays, whatsAppOrdering: v })} label="On WhatsApp" />
          </div>

        </div>
      ) : null}

      {branches.length > 1 ? (
        <BranchOverrides item={item} detail={detail} menuId={menuId} branches={branches} run={run} hasSizes={activeVariants.length > 0} sizes={activeVariants} basePrice={p?.basePrice ?? null} />
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          size="compact"
          disabled={busy || photoUploading || productDetail.isLoading || productDetail.isError}
          onClick={() => void save()}
        >
          {busy ? "Saving…" : photoUploading ? "Photo sending…" : isDeal ? "Save deal" : "Save food"}
        </Button>
        {photoUploading ? <span className="text-sm text-muted">Wait for the photo to finish sending, then save.</span> : null}
        {zeroDialog}
        <Button size="compact" variant="ghost" onClick={onDone}>
          Go back
        </Button>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line pt-3 sm:gap-2" data-item-actions>
        {!(isDeal && dealsNotEntitled) ? (
        <Button
          size="compact"
          variant="outline"
          className="whitespace-nowrap"
          aria-label={isDeal ? "Copy this deal" : "Copy this food"}
          onClick={() =>
            void run(
              async () => {
                // The backend copy already recreates this food's menu
                // placements (same menu/group/price). Adding it again is
                // refused as a duplicate — copy + activate is enough.
                if (!copiedProductId.current) {
                  const copy = await catalogApi.copyProduct(item.productId);
                  copiedProductId.current = copy.product.id;
                }
                await catalogApi.activateProduct(copiedProductId.current);
                copiedProductId.current = null;
              },
              `Copy of ${item.productName} added on this menu — tap Edit on the copy to change its name and price.`,
              { publishAffectedProductIds: [item.productId] },
            )
          }
        >
          <Copy className="h-4 w-4 shrink-0" aria-hidden /> <span className="sm:hidden">Copy</span><span className="hidden sm:inline">{isDeal ? "Copy this deal" : "Copy this food"}</span>
        </Button>
        ) : null}
        <Button
          size="compact"
          variant="outline"
          className="whitespace-nowrap"
          aria-label={item.productIsActive ? "Stop selling everywhere" : "Start selling again"}
          onClick={() =>
            void run(
              () =>
                item.productIsActive
                  ? catalogApi.deactivateProduct(item.productId)
                  : catalogApi.activateProduct(item.productId),
              item.productIsActive
                ? `${item.productName} stopped selling everywhere.`
                : `${item.productName} is selling again.`,
              { publishAffectedProductIds: [item.productId], noLiveClaim: item.productIsActive, availability: item.productIsActive },
            )
          }
        >
          <span className="sm:hidden">{item.productIsActive ? "Stop selling" : "Start selling"}</span><span className="hidden sm:inline">{item.productIsActive ? "Stop selling everywhere" : "Start selling again"}</span>
        </Button>
        <Button size="compact" variant="ghost" className="whitespace-nowrap" aria-label="Take off this menu" onClick={() => setRemoveConfirm(true)}>
          <span className="sm:hidden">Take off</span><span className="hidden sm:inline">Take off this menu</span>
        </Button>
        {canManage ? (
          <Button size="compact" variant="ghost" className="whitespace-nowrap text-danger" aria-label={`Delete ${item.productName}`} onClick={() => setDeleteOpen(true)}>
            <span className="sm:hidden">Delete</span><span className="hidden sm:inline">{isDeal ? "Delete this deal" : "Delete this food"}</span>
          </Button>
        ) : null}
        <DeleteProductDialog
          product={deleteOpen ? { id: item.productId, name: item.productName, isActive: item.productIsActive, isDeal } : null}
          onClose={() => setDeleteOpen(false)}
          onDone={(result) => {
            onProductMessage(result);
            if (result.kind === "deleted") onDone();
          }}
        />
        <ConfirmDialog
          open={removeConfirm}
          title={`Take ${item.productName} off this menu?`}
          body="Customers will stop seeing it on this menu. The food is kept."
          confirmLabel="Yes, take it off"
          destructive
          onClose={() => setRemoveConfirm(false)}
          onConfirm={() => {
            setRemoveConfirm(false);
            void run(() => catalogApi.removeItem(menuId, item.id), `${item.productName} taken off this menu.`, {
              noLiveClaim: true,
            }).then((r) => {
              if (r.ok) onDone();
            });
          }}
        />
      </div>
    </div>
  );
}

/**
 * Per-branch price / sold-out for one food. Only shown when the shop has
 * more than one branch, so single-branch owners never see this complexity.
 */
function BranchOverrides({
  item,
  detail,
  menuId,
  branches,
  run,
  hasSizes,
  sizes,
  basePrice,
}: {
  item: MenuItemDto;
  detail: MenuDetail;
  menuId: string;
  branches: BranchSummaryDto[];
  run: RunFn;
  hasSizes: boolean;
  sizes: VariantDto[];
  basePrice?: number | null;
}) {
  const legPrice = builderPriceLeg(item, basePrice);
  const overrides = useQuery({
    queryKey: ["catalog", "branch-overrides", menuId, item.id],
    queryFn: () => catalogApi.listBranchOverrides(menuId, item.id),
  });
  const [drafts, setDrafts] = useState<Record<string, { price: string; isAvailable: boolean }>>({});
  const [error, setError] = useState<string | null>(null);
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();
  const overridesReady = !overrides.isLoading && !overrides.isError;
  const menuShowsAt = (branchId: string) => detail.branchIds.length === 0 || detail.branchIds.includes(branchId);

  const draftFor = (branchId: string) => {
    if (drafts[branchId]) return drafts[branchId];
    const existing = (overrides.data ?? []).find((o) => o.branchId === branchId);
    return {
      price: existing?.price == null ? "" : String(existing.price),
      isAvailable: existing?.isAvailable ?? true,
    };
  };

  const saveBranch = (branch: BranchSummaryDto) => {
    const draft = draftFor(branch.id);
    const parsed = parseMoney(draft.price, { allowEmpty: true, label: `price at ${branch.name}` });
    if ("error" in parsed) {
      setError(parsed.error);
      return;
    }
    if (parsed.value === 0) {
      confirmZero(`${item.productName} will be free at ${branch.name}. Is that right?`, () => saveBranchValue(branch));
      return;
    }
    saveBranchValue(branch);
  };
  const saveBranchValue = (branch: BranchSummaryDto) => {
    const draft = draftFor(branch.id);
    const shaped = buildOverridePayload(draft.price, draft.isAvailable);
    if ("error" in shaped) {
      setError(shaped.error);
      return;
    }
    setError(null);
    const existing = (overrides.data ?? []).find((o) => o.branchId === branch.id);
    void run(
      async () => {
        if (isRedundantOverride(shaped.payload)) {
          if (existing) await catalogApi.clearBranchOverride(menuId, item.id, branch.id, existing.concurrencyStamp);
        } else {
          await catalogApi.setBranchOverride(menuId, item.id, branch.id, {
            ...shaped.payload,
            ...(existing?.concurrencyStamp ? { concurrencyStamp: existing.concurrencyStamp } : {}),
          });
        }
      },
      `${item.productName} at ${branch.name} saved.`,
      { availability: !draft.isAvailable },
    );
  };

  const differentCount = (overrides.data ?? []).filter((o) => overrideDiffers(o)).length;
  return (
    <details className="mt-2 rounded-control bg-brand-soft/50 p-3">
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 font-semibold">
        Different price at a branch
        {differentCount > 0 ? (
          <Badge tone="info">
            {differentCount} branch{differentCount === 1 ? "" : "es"} different
          </Badge>
        ) : null}
      </summary>
      <p className="mb-3 mt-2 text-sm text-muted">
        Only open this if one branch charges a different price, or does not sell this food. Leave a
        branch price empty to use the one price above. Clearing it returns that branch to the one
        price.
        {detail.branchIds.length > 0
          ? " Branches this menu does not show at are not listed."
          : ""}
        {hasSizes
          ? " This food has sizes: customer pays the size price. Set a different price for a size at a branch below; sold-here can differ too."
          : ""}
      </p>
      {error ? (
        <div className="mb-3">
          <ErrorState message={error} />
        </div>
      ) : null}
      {overrides.isLoading ? <p className="text-sm text-muted">Loading branch prices…</p> : null}
      {overrides.isError ? (
        <div className="mb-3">
          <ErrorState
            message="Branch prices could not be loaded. Nothing here can be changed until they load."
            onRetry={() => void overrides.refetch()}
          />
        </div>
      ) : null}
      {zeroDialog}
      <ul className="space-y-3">
        {branches.filter((branch) => menuShowsAt(branch.id)).map((branch) => {
          const draft = draftFor(branch.id);
          const existing = (overrides.data ?? []).find((o) => o.branchId === branch.id);
          return (
            <li key={branch.id} className="rounded-control border border-line bg-surface p-3">
              <fieldset disabled={!overridesReady} className="contents">
              <p className="mb-2 font-medium">
                {branch.name}
                {overrideDiffers(existing) ? <Badge tone="info" className="ms-2">Different here</Badge> : null}
              </p>
              <div className="flex flex-wrap items-end gap-3">
                <Field label={`Price at ${branch.name} (${currencyLabel(item.currency)})`} htmlFor={`branch-price-${branch.id}`} optional>
                  <Input
                    disabled={hasSizes || !overridesReady}
                    id={`branch-price-${branch.id}`}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    value={draft.price}
                    placeholder={legPrice == null ? "One price above" : `One price (${money(legPrice, item.currency)})`}
                    onChange={(e) =>
                      setDrafts((d) => ({ ...d, [branch.id]: { ...draftFor(branch.id), price: e.target.value } }))
                    }
                    className="max-w-[190px]"
                  />
                </Field>
                <div className="min-w-[210px] flex-1">
                  <Switch
                    checked={draft.isAvailable}
                    onChange={(v) => setDrafts((d) => ({ ...d, [branch.id]: { ...draftFor(branch.id), isAvailable: v } }))}
                    label={draft.isAvailable ? `Sold at ${branch.name}` : `Not sold at ${branch.name}`}
                  />
                </div>
                <Button disabled={!overridesReady} onClick={() => saveBranch(branch)}>
                  Save for {branch.name}
                </Button>
                {existing && overrideDiffers(existing) ? (
                  <Button
                    variant="ghost"
                    disabled={!overridesReady}
                    aria-label={`Use the one price for ${item.productName} at ${branch.name}`}
                    onClick={() =>
                      void run(
                        () => catalogApi.clearBranchOverride(menuId, item.id, branch.id, existing.concurrencyStamp),
                        item.isAvailable
                          ? `${item.productName} at ${branch.name} is back to the one price and sold like everywhere else.`
                          : `${item.productName} at ${branch.name} is back to the one price. It is sold out on the menu, so it is not sold at any branch until it is turned back on there.`,
                      ).then((r) => {
                        if (r.ok)
                          setDrafts((d) => ({ ...d, [branch.id]: { price: "", isAvailable: true } }));
                      })
                    }
                  >
                    Use one price here
                  </Button>
                ) : null}
              </div>
              {hasSizes ? (
                <div className="mt-3">
                  <BranchSizePriceRows
                    productName={item.productName}
                    sizes={sizes}
                    branches={[branch]}
                    currency={item.currency}
                    canManage
                    ready={overridesReady}
                    act={(fn, ok) =>
                      run(fn, ok, { publishAffectedProductIds: [item.productId] })
                    }
                  />
                </div>
              ) : null}
              </fieldset>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

function MenuTools({
  detail,
  menus,
  menuId,
  run,
  onSelectMenu,
  onArchiveMenu,
}: {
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
              className="max-w-[280px]"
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
            className="mt-2 max-w-[420px]"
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
              className="max-w-[280px]"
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
            <Button size="compact" variant="outline">Bring in a list from a file</Button>
          </Link>
          <ExportMenuButton
            menuId={menuId}
            onDone={(message) => { setExportMsg(message); setExportErr(null); }}
            onError={(message) => { setExportErr(message); setExportMsg(null); }}
          />
          <Link to="/app/menu/products">
            <Button size="compact" variant="outline">All foods</Button>
          </Link>
          <MenuScreenLinks menuId={menuId} label="Other menu screens (in menu tools)" />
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
 * One branch's view of the shared menu. Everything matches the shared menu
 * unless this branch differs: a food not sold here, or a different price
 * here. Only differing foods are marked. Group on/off here is not a
 * separate backend feature — it writes a sold/not-sold override for every
 * food in the group through the existing bulk endpoint.
 */
function BranchView({
  detail,
  menuId,
  branch,
  sections,
  productById,
  variantFromByProduct,
  variantErrorProducts,
  canManage,
  run,
}: {
  detail: MenuDetail;
  menuId: string;
  branch: BranchSummaryDto;
  sections: MenuSectionDto[];
  productById: Map<string, ProductDto>;
  variantFromByProduct: Map<string, number>;
  variantErrorProducts: Set<string>;
  canManage: boolean;
  run: RunFn;
}) {
  // One menu-wide call for every branch difference (was one call per food).
  const overridesQuery = useQuery({
    queryKey: ["catalog", "menu-branch-overrides", menuId],
    queryFn: () => catalogApi.listMenuBranchOverrides(menuId),
  });
  const loading = overridesQuery.isLoading;
  const overridesError = overridesQuery.isError;
  const overridesReady = !loading && !overridesError;
  const [groupRemaining, setGroupRemaining] = useState<{ section: MenuSectionDto; sold: boolean; batches: string[][] } | null>(null);
  const overrideOf = (itemId: string) =>
    (overridesQuery.data ?? []).find((o) => o.menuItemId === itemId && o.branchId === branch.id);
  const itemsBySection = useMemo(() => groupItemsBySection(detail.items), [detail.items]);
  const itemsOf = (sectionId: string | null) => itemsBySection.get(sectionId) ?? EMPTY_ITEMS;

  const setOverride = (item: MenuItemDto, price: number | null, isAvailable: boolean, ok: string) => {
    const existing = overrideOf(item.id);
    void run(
      async () => {
        if (isRedundantOverride({ price, isAvailable })) {
          if (existing) await catalogApi.clearBranchOverride(menuId, item.id, branch.id, existing.concurrencyStamp);
        } else {
          await catalogApi.setBranchOverride(menuId, item.id, branch.id, {
            price,
            isAvailable,
            ...(existing?.concurrencyStamp ? { concurrencyStamp: existing.concurrencyStamp } : {}),
          });
        }
      },
      ok,
      { availability: !isAvailable },
    );
  };

  const setGroupSoldHere = (section: MenuSectionDto, sold: boolean, resumeBatches?: string[][]) => {
    const groupItems = itemsOf(section.id);
    if (groupItems.length === 0 && !resumeBatches) return;
    void run(
      async () => {
        if (sold) {
          const targets = resumeBatches
            ? groupItems.filter((i) => resumeBatches.flat().includes(i.id))
            : groupItems.filter((i) => {
                const o = overrideOf(i.id);
                return !!o && !o.isAvailable;
              });
          try {
            await runBulkBatches(chunk(targets.map((i) => i.id)), async (ids) => {
              for (const id of ids) {
                const item = groupItems.find((i) => i.id === id);
                const override = overrideOf(id);
                if (!item || !override || override.isAvailable) continue;
                if (override.price == null)
                  await catalogApi.clearBranchOverride(menuId, item.id, branch.id, override.concurrencyStamp);
                else
                  await catalogApi.setBranchOverride(menuId, item.id, branch.id, {
                    price: override.price,
                    isAvailable: true,
                    ...(override.concurrencyStamp ? { concurrencyStamp: override.concurrencyStamp } : {}),
                  });
              }
            });
          } catch (e) {
            if (isBulkPartialError<string[]>(e)) {
              setGroupRemaining({ section, sold, batches: e.remainingBatches });
              return `Only part of ${section.name} was put back on sale at ${branch.name} before it stopped (${problemMessage(e.cause)}). Tap “Finish the rest” to do only the foods that are left.`;
            }
            throw e;
          }
          setGroupRemaining(null);
          return `Everything in ${section.name} is sold at ${branch.name}.`;
        }
        const ids = resumeBatches
          ? resumeBatches.flat()
          : groupItems.filter((i) => overrideOf(i.id)?.isAvailable !== false).map((i) => i.id);
        const batches = resumeBatches ?? chunk(ids);
        try {
          const results = await runBulkBatches(batches, (batch) =>
            catalogApi.bulkAvailability({
              menuId,
              menuItemIds: batch,
              target: 5, // BulkAvailabilityTarget.BranchOverride
              isAvailable: false,
              branchId: branch.id,
            }),
          );
          setGroupRemaining(null);
          const changed = results.reduce((n, r) => n + r.changed, 0);
          return `${section.name} is not sold at ${branch.name} (${changed} food${changed === 1 ? "" : "s"} changed).`;
        } catch (e) {
          if (isBulkPartialError<string[]>(e)) {
            setGroupRemaining({ section, sold, batches: e.remainingBatches });
            return `Only part of ${section.name} was marked not sold at ${branch.name} before it stopped (${problemMessage(e.cause)}). Tap “Finish the rest” to do only the foods that are left.`;
          }
          throw e;
        }
      },
      sold ? `Everything in ${section.name} is sold at ${branch.name}.` : `${section.name} is not sold at ${branch.name}.`,
      {
        availability: !sold,
        changeCount: resumeBatches
          ? resumeBatches.reduce((n, b) => n + b.length, 0)
          : groupItems.filter((i) =>
              sold ? overrideOf(i.id)?.isAvailable === false : overrideOf(i.id)?.isAvailable !== false,
            ).length,
      },
    );
  };

  const renderRow = (item: MenuItemDto, sectionActive = true) => {
    const override = overrideOf(item.id);
    const soldHere = override?.isAvailable ?? true;
    const different = overrideDiffers(override);
    // A branch override cannot resurrect a food that is off on the shared
    // menu, stopped everywhere, or in a hidden group — say so instead of
    // claiming "Sold here".
    const sharedOff = !item.productIsActive
      ? "Not selling anywhere"
      : !sectionActive
        ? "Group hidden from customers"
        : !item.isAvailable
          ? "Not selling at any branch"
          : null;
    return (
      <BranchItemRow
        key={item.id}
        item={item}
        product={productById.get(item.productId)}
        branch={branch}
        soldHere={soldHere}
        sharedOff={sharedOff}
        variantFrom={variantFromByProduct.get(item.productId)}
        variantError={variantErrorProducts.has(item.productId)}
        overridesReady={overridesReady}
        branchPrice={override?.price ?? null}
        different={different}
        canManage={canManage}
        onToggleSold={() =>
          setOverride(
            item,
            override?.price ?? null,
            !soldHere,
            !soldHere
              ? `${item.productName} is sold at ${branch.name} again.`
              : `${item.productName} is not sold at ${branch.name}. Other branches still sell it.`,
          )
        }
        onSavePrice={(value) =>
          setOverride(item, value, soldHere, `${item.productName} at ${branch.name} is now ${money(value, item.currency)}.`)
        }
        onResetPrice={() =>
          setOverride(item, null, soldHere, `${item.productName} at ${branch.name} is back to the one price.`)
        }
      />
    );
  };

  return (
    <div>
      <h2 className="mb-1 text-base font-semibold">{branch.name} only</h2>
      <p className="mb-4 text-muted">
        This is the menu as {branch.name} sells it. Change something here only if this branch is different —
        other branches keep the one price and keep selling.
      </p>
      {!canManage ? (
        <p className="mb-2 rounded-card border border-line bg-surface px-3 py-2 text-sm text-muted">
          You can look here. Changing needs menu permission.
        </p>
      ) : null}
      {loading ? <p className="mb-4 text-muted">Loading {branch.name} prices…</p> : null}
      {overridesError ? (
        <div className="mb-4">
          <ErrorState
            message={`${branch.name} prices could not be loaded. Nothing can be changed until they load.`}
            onRetry={() => void overridesQuery.refetch()}
          />
        </div>
      ) : null}
      {groupRemaining ? (
        <div className="mb-4 rounded-control border border-warning/50 bg-warning/10 p-3">
          <p className="mb-2 text-sm font-medium">Part of that group change did not finish.</p>
          <Button
            variant="outline"
            disabled={!overridesReady}
            onClick={() => setGroupSoldHere(groupRemaining.section, groupRemaining.sold, groupRemaining.batches)}
          >
            Finish the rest
          </Button>
        </div>
      ) : null}
      {sections.map((section) => (
        <section key={section.id} className="mb-6" aria-label={`${section.name} at ${branch.name}`}>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold">{section.name}</h3>
            {canManage && itemsOf(section.id).length > 0 ? (
              <>
                <Button size="sm" variant="ghost" disabled={!overridesReady} onClick={() => setGroupSoldHere(section, true)}>
                  Sell all here
                </Button>
                <Button size="sm" variant="ghost" disabled={!overridesReady} onClick={() => setGroupSoldHere(section, false)}>
                  Sell none here
                </Button>
              </>
            ) : null}
          </div>
          <ul className="space-y-2">{itemsOf(section.id).map((item) => renderRow(item, section.isActive))}</ul>
          {itemsOf(section.id).length === 0 ? <p className="text-sm text-muted">Nothing in this group yet.</p> : null}
        </section>
      ))}
      {itemsOf(null).length > 0 ? (
        <section className="mb-6" aria-label={`Other foods at ${branch.name}`}>
          <h3 className="mb-2 text-base font-semibold">Other foods</h3>
          <ul className="space-y-2">{itemsOf(null).map((item) => renderRow(item))}</ul>
        </section>
      ) : null}
    </div>
  );
}

function BranchItemRow({
  item,
  product,
  branch,
  soldHere,
  sharedOff,
  variantFrom,
  variantError,
  overridesReady,
  branchPrice,
  different,
  canManage,
  onToggleSold,
  onSavePrice,
  onResetPrice,
}: {
  item: MenuItemDto;
  product?: ProductDto;
  branch: BranchSummaryDto;
  soldHere: boolean;
  sharedOff: string | null;
  variantFrom?: number;
  variantError?: boolean;
  overridesReady?: boolean;
  branchPrice: number | null;
  different: boolean;
  canManage: boolean;
  onToggleSold: () => void;
  onSavePrice: (value: number) => void;
  onResetPrice: () => void;
}) {
  const [priceEditing, setPriceEditing] = useState(false);
  const [priceText, setPriceText] = useState("");
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();
  const ready = overridesReady !== false;
  const itemCurrency = item.currency ?? product?.currency;
  const legPrice = builderPriceLeg(item, product?.basePrice);
  const effectivePrice = branchPrice ?? legPrice;
  const sized = builderHasVariants(item, variantFrom);
  const sizedFrom = variantFrom ?? item.variantFromPrice ?? null;
  return (
    <li className={`rounded-card border border-line bg-surface px-3 py-3 ${soldHere && !sharedOff ? "" : "opacity-75"}`}>
      <div className="flex flex-wrap items-center gap-2">
        {product?.imageUrl ? (
          <img src={resolveMediaUrl(product.imageUrl) ?? undefined} alt="" className="h-12 w-12 shrink-0 rounded-control object-cover" loading="lazy" decoding="async" width={48} height={48}  referrerPolicy="no-referrer"/>
        ) : (
          <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-control bg-brand-soft text-base font-bold text-brand-deep">
            {item.productName.trim().charAt(0).toUpperCase() || "?"}
          </span>
        )}
        <span className="min-w-0 flex-1 basis-32 break-words">
          <span className="font-medium">{item.productName}</span>{" "}
          <DealBadge product={product} />{" "}
          {different ? <Badge tone="info">Different at this branch</Badge> : null}
          <DealComponentsLine product={product} />
          <span className="block text-sm text-muted">
            {sized
              ? `Sizes${sizedFrom != null ? ` from ${money(sizedFrom, itemCurrency)}` : ""} — customer pays the size price`
              : `Price: ${legPrice != null ? money(legPrice, itemCurrency) : "no price"}${branchPrice != null ? ` · at this branch: ${money(branchPrice, itemCurrency)}` : ""}`}
            {sharedOff ? <span className="block font-medium text-warning">{sharedOff} — change that on the shared menu.</span> : null}
          </span>
        </span>
        {sized ? (
          branchPrice != null && canManage ? (
            <span className="flex flex-wrap items-center gap-1 text-sm text-muted">
              A branch price ({money(branchPrice, itemCurrency)}) is saved but does not change size prices.
              <Button size="sm" variant="ghost" disabled={!ready} onClick={onResetPrice}>
                Remove it
              </Button>
            </span>
          ) : null
        ) : priceEditing && canManage ? (
          <span className="flex flex-wrap items-center gap-1">
            <Input
              aria-label={`Different price for ${item.productName} at ${branch.name}, in rupees`}
              type="number"
              inputMode="decimal"
              min={0}
              value={priceText}
              onChange={(e) => setPriceText(e.target.value)}
              className="max-w-[110px]"
              autoFocus
            />
            <Button
              size="sm"
              disabled={priceText.trim() === "" || "error" in parseMoney(priceText, { label: "branch price" })}
              onClick={() => {
                const parsed = parseMoney(priceText, { label: "branch price" });
                if ("error" in parsed || parsed.value == null) return;
                if (parsed.value === 0) {
                  confirmZero(`${item.productName} will be free at ${branch.name}. Is that right?`, () => {
                    setPriceEditing(false);
                    onSavePrice(0);
                  });
                  return;
                }
                setPriceEditing(false);
                onSavePrice(parsed.value);
              }}
            >
              Save price here
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setPriceEditing(false)}>
              Go back
            </Button>
          </span>
        ) : canManage ? (
          <span className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              disabled={!ready}
              aria-label={`Set a different price for ${item.productName} at ${branch.name}`}
              title="Tap to set a different price at this branch"
              className="min-h-touch rounded-control px-2 font-semibold text-brand-deep underline decoration-dotted"
              onClick={() => {
                setPriceText(effectivePrice == null ? "" : String(effectivePrice));
                setPriceEditing(true);
              }}
            >
              {effectivePrice != null ? money(effectivePrice, itemCurrency) : "Add price"}
            </button>
            {branchPrice != null ? (
              <Button size="sm" variant="ghost" disabled={!ready} onClick={onResetPrice}>
                Use one price
              </Button>
            ) : null}
          </span>
        ) : (
          <span className="font-semibold">{effectivePrice != null ? money(effectivePrice, itemCurrency) : "No price"}</span>
        )}
        {canManage ? (
          <AvailabilitySwitch
            checked={soldHere && !sharedOff}
            subject={`${item.productName} at ${branch.name}`}
            onLabel="Sold here"
            offLabel={sharedOff ?? "Not sold here"}
            disabled={sharedOff !== null || !ready}
            onToggle={onToggleSold}
          />
        ) : (
          <Badge tone={soldHere && !sharedOff ? "success" : "warning"}>{sharedOff ?? (soldHere ? "Sold here" : "Not sold here")}</Badge>
        )}
      </div>
      {!ready ? <p className="mt-1 text-sm text-muted">Loading {branch.name} prices…</p> : null}
      {variantError && sized && sizedFrom == null ? (
        <p className="mt-1 text-sm text-warning">Size prices could not be loaded, so no price is shown.</p>
      ) : null}
      {zeroDialog}
    </li>
  );
}
