import { useEffect, useMemo, useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link } from "react-router-dom";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, CheckCircle2, ChevronDown, ChevronRight, Copy, Pencil, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Badge, SkeletonPage, Switch } from "@/components/ui/misc";
import { ErrorState, Field, PageHeader, SuccessNote, ConfirmDialog, problemMessage } from "@/components/shared";
import { currencyLabel, money } from "@/lib/format";
import { usePermissions } from "@/lib/auth/useSession";
import { storeApi, type BranchSummaryDto } from "@/features/store-admin/api";
import { ImageUpload } from "@/features/media/ImageUpload";
import { PlanMenuNote, useMenuPlanBlocked } from "./PlanMenuNote";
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
} from "./api";
import {
  buildOverridePayload,
  buildReorderPayload,
  builderDisplayPrice,
  builderHasVariants,
  builderPriceLeg,
  CATALOG_LIMITS,
  discountDraftOf,
  discountWriteFields,
  NO_DISCOUNT,
  validateProductFields,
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
  priceLegLabel,
  primaryPublishedMenuId,
  publishBarState,
  publishFailureMessage,
  remainingSuggestions,
  sortByDisplayOrder,
  type BulkPriceBatch,
} from "./menuLogic";
import { resolveMediaUrl } from "@/lib/mediaUrl";
import { AvailabilitySwitch, invalidateCatalogAndStorefront, PublishBar, SeeAsCustomerLink, useUnsavedGuard, useZeroPriceConfirm } from "./catalogUi";
import { ModifierGroupsEditor, VariantsEditor } from "./VariantsExtrasEditor";
import { DeleteProductDialog, DescriptionField, DiscountBadge, DiscountFields, type DeleteProductResult } from "./productForm";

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
        <PageHeader title="Your menu" />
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
        subtitle={
          detail.data?.menu.isPublished
            ? "This menu is live. Changes go live for customers straight away."
            : "Customers cannot see this menu yet. Changes stay here until you tap “Put live now”."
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
                  <Button size="sm" disabled={busy} onClick={() => void run(async () => undefined, "Your menu is live.", { explicitPublish: true })}>
                    Put live now
                  </Button>
                ) : null}
              </span>
            )
          ) : undefined
        }
      />
      <PlanMenuNote />
      <div className="mb-4"><SeeAsCustomerLink /></div>
      {menuList.length > 1 ? (
        <div className="mb-4 max-w-xs">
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
              <Button
                size="sm"
                disabled={busy}
                onClick={() => void run(async () => undefined, "Your menu is live.", { explicitPublish: true })}
              >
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
                onPublish={() =>
                  void run(async () => undefined, "Your menu is live.", { explicitPublish: true })
                }
              />
            ) : null;
          })()
        : null}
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
        body="Customers will stop seeing this menu. Nothing is deleted — you can put it live again any time with “Put live now”. Making changes here will not put it back live by itself."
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
        body="This menu will be closed for good — there is no way to reopen it, and it cannot be changed afterwards. Customers will not see it any more. Your other menus keep working."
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
  const [addFoodGroup, setAddFoodGroup] = useState<string | null | undefined>(undefined); // undefined = closed
  const [addGroupOpen, setAddGroupOpen] = useState(false);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [branchEditOpen, setBranchEditOpen] = useState(false);
  const [branchViewId, setBranchViewId] = useState<string | null>(null); // null = shared menu
  const [search, setSearch] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const toggleCollapsed = (key: string) => setCollapsed((c) => ({ ...c, [key]: !c[key] }));
  const [bulkOpen, setBulkOpen] = useState(false);
  const [selectedItems, setSelectedItems] = useState<string[]>([]);
  const [bulkPrice, setBulkPrice] = useState("");
  const [bulkScope, setBulkScope] = useState<"usual" | "menu">("usual");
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
  const variantQueries = useQueries({
    queries: variantOnlyIds.map((productId) => ({
      queryKey: ["catalog", "product-detail", productId],
      queryFn: () => catalogApi.getProductDetail(productId),
    })),
  });
  const variantFromByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const i of detail.items)
      if (i.variantFromPrice != null) map.set(i.productId, i.variantFromPrice);
    variantQueries.forEach((q, idx) => {
      const active = (q.data?.variants ?? []).filter((v) => v.isActive);
      const productId = variantOnlyIds[idx];
      if (productId && active.length > 0) map.set(productId, Math.min(...active.map((v) => v.price)));
    });
    return map;
  }, [variantQueries, variantOnlyIds, detail.items]);

  const variantErrorProducts = useMemo(() => {
    const set = new Set<string>();
    variantQueries.forEach((q, idx) => {
      const productId = variantOnlyIds[idx];
      if (q.isError && productId) set.add(productId);
    });
    return set;
  }, [variantQueries, variantOnlyIds]);
  const sectionsSorted = useMemo(() => sortByDisplayOrder(detail.sections), [detail.sections]);
  const itemsOf = (sectionId: string | null) =>
    sortByDisplayOrder(detail.items.filter((i) => (i.sectionId ?? null) === sectionId));
  const searching = search.trim() !== "";
  const visibleItemsOf = (sectionId: string | null) =>
    itemsOf(sectionId).filter((i) => !searching || i.productName.toLowerCase().includes(search.trim().toLowerCase()));
  const isEmptyMenu = detail.sections.length === 0 && detail.items.length === 0;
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
        note += ` ${job.shadowedCount} ticked food${job.shadowedCount === 1 ? " has" : "s have"} its own price on this menu, so what customers pay here did not change for ${job.shadowedCount === 1 ? "it" : "them"}.`;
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
        <p className="mb-4 rounded-xl border border-line bg-surface p-4" role="status">
          <span className="font-semibold">This menu is closed.</span>{" "}
          <span className="text-muted">
            It cannot be changed or put live again, and customers do not see it. Pick another menu above to keep
            working.
          </span>
        </p>
      ) : null}
      {!archived && !detail.menu.isPublished ? (
        <p className="mb-4 rounded-xl border border-warning/50 bg-warning/10 p-4" role="status">
          <span className="font-semibold">This menu is not live yet.</span>{" "}
          <span className="text-muted">
            Customers cannot see it. You can change everything here safely — nothing goes live until you tap
            “Put live now” at the top.
          </span>
        </p>
      ) : null}
      {detail.menu.servingWarning ? (
        <p className="mb-4 rounded-xl border border-warning/50 bg-warning/10 p-4" role="alert">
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
        <p className="mb-4 rounded-xl border border-line bg-surface p-4" role="status">
          <span className="font-semibold">This is not your main menu.</span>{" "}
          <span className="text-muted">
            Customers are shown one menu: your main menu first. This menu only shows where the main menu does not
            apply (for example, at a branch the main menu is not shown at) — publishing it does not replace the
            main menu.
          </span>
        </p>
      ) : null}
      {branchesError ? (
        <p className="mb-4 rounded-xl border border-warning/50 bg-warning/10 p-4" role="alert">
          <span className="font-semibold">Branch prices cannot be shown.</span> Your sign-in cannot list branches
          (that needs branch permission), so branch choices and different branch prices are hidden here. The shared
          menu below still works — ask the owner if a branch price needs changing.
        </p>
      ) : null}
      {/* Which branch is this menu for? Always stated, never implied. */}
      <div className="mb-4 rounded-xl border border-line bg-surface p-4">
        <p className="text-base">
          {branchesError ? (
            <>
              <span className="font-semibold">This menu is for:</span> {branchLabel}
              <span className="text-muted"> (branch names could not be loaded)</span>
            </>
          ) : branches.length > 1 && detail.branchIds.length === 0 ? (
            <>
              <span className="font-semibold">Shared menu</span>
              <span className="text-muted">
                {" "}
                — all branches sell from this menu and these prices. A branch only differs where you set a
                different price or mark a food not sold there.
              </span>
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
              className={`min-h-touch rounded-full border px-4 py-2 font-medium ${branchViewId === null ? "border-brand bg-brand text-white" : "border-line bg-surface"}`}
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
                  className={`min-h-touch rounded-full border px-4 py-2 font-medium ${branchViewId === b.id ? "border-brand bg-brand text-white" : "border-line bg-surface"}`}
                >
                  {b.name} only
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

      {branchViewId === null && !canManage && !archived && !accessLoading && !planBlocked ? (
        <p className="mb-5 rounded-xl border border-line bg-surface p-4 text-muted">
          You can look at the menu here. Changing foods, prices or branches needs menu permission — ask the owner
          if something needs changing.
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
        <div className="mb-5 flex flex-wrap gap-3">
          <Button size="lg" className="min-h-touchxl flex-1 sm:flex-none" onClick={() => setAddFoodGroup(sectionsSorted.find((sec) => sec.isActive)?.id ?? null)}>
            <Plus className="h-5 w-5" aria-hidden /> Add food
          </Button>
          <Button size="lg" variant="outline" className="min-h-touchxl flex-1 sm:flex-none" onClick={() => setAddGroupOpen((v) => !v)}>
            <Plus className="h-5 w-5" aria-hidden /> Add group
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
        <div className="relative mb-4">
          <Search className="absolute start-3 top-3 h-5 w-5 text-muted" aria-hidden />
          <Input
            aria-label="Find a food"
            placeholder="Find a food…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="min-h-touchlg ps-10 text-base"
          />
        </div>
      ) : null}

      {branchViewId === null && isEmptyMenu && canManage ? (
        <div className="mb-6 rounded-xl border border-line bg-surface p-5 text-center">
          <h2 className="mb-2 text-xl font-semibold">Start your menu</h2>
          <p className="mb-4 text-muted">Tap the groups you sell. You can change them any time.</p>
          <div className="mb-5 flex flex-wrap justify-center gap-2">
            {remainingSuggestions([]).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => void createGroup(g)}
                className="min-h-touch rounded-full border border-line bg-brand-soft/60 px-4 py-2 font-medium text-brand-deep"
              >
                + {g}
              </button>
            ))}
          </div>
          <p className="mb-3 text-muted">Or go straight to your first food:</p>
          <Button size="lg" onClick={() => setAddFoodGroup(null)}>
            <Plus className="h-5 w-5" aria-hidden /> Add your first food
          </Button>
        </div>
      ) : null}

      {branchViewId === null ? sectionsSorted.map((section) => {
        const items = visibleItemsOf(section.id);
        if (searching && items.length === 0) return null;
        const isCollapsed = !searching && !!collapsed[section.id];
        const soldOutCount = itemsOf(section.id).filter((i) => !i.isAvailable).length;
        return (
          <section key={section.id} className="mb-4 rounded-2xl border border-line bg-surface p-3 sm:p-4" aria-label={section.name}>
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
              onAddFood={() => setAddFoodGroup(section.id)}
            />
            {isCollapsed ? null : (
            <>
            <ul className="space-y-2">
              {items.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  product={productById.get(item.productId)}
                  variantFrom={variantFromByProduct.get(item.productId)}
                  variantError={variantErrorProducts.has(item.productId)}
                  onRetryVariant={() => void variantQueries.forEach((q) => q.isError && void q.refetch())}
                  canManage={canManage}
                  bulkOpen={bulkOpen}
                  bulkChecked={selectedItems.includes(item.id)}
                  onBulkToggle={(checked) =>
                    setSelectedItems((s) => (checked ? [...s, item.id] : s.filter((x) => x !== item.id)))
                  }
                  onMove={(dir) => moveItem(item, dir)}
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
              <p className="text-base text-muted">
                Nothing in this group yet.
                {canManage ? (
                  <>
                    {" "}
                    <button
                      type="button"
                      className="font-semibold text-brand underline"
                      onClick={() => setAddFoodGroup(section.id)}
                    >
                      Add a food to {section.name}
                    </button>
                  </>
                ) : null}
              </p>
            ) : null}
            </>
            )}
          </section>
        );
      }) : null}

      {branchViewId === null && visibleItemsOf(null).length > 0 ? (
        <section className="mb-4 rounded-2xl border border-line bg-surface p-3 sm:p-4" aria-label="Other foods">
          <button
            type="button"
            aria-expanded={searching || !collapsed["__other"]}
            onClick={() => toggleCollapsed("__other")}
            className="mb-2 flex min-h-touchlg w-full items-center gap-2 text-start"
          >
            {searching || !collapsed["__other"] ? (
              <ChevronDown className="h-5 w-5 shrink-0" aria-hidden />
            ) : (
              <ChevronRight className="h-5 w-5 shrink-0" aria-hidden />
            )}
            <span className="text-lg font-bold">Other foods</span>
            <span className="text-sm text-muted">
              {visibleItemsOf(null).length} food{visibleItemsOf(null).length === 1 ? "" : "s"}
            </span>
          </button>
          {searching || !collapsed["__other"] ? (
          <ul className="space-y-2">
            {visibleItemsOf(null).map((item) => (
              <ItemRow
                key={item.id}
                item={item}
                product={productById.get(item.productId)}
                variantFrom={variantFromByProduct.get(item.productId)}
                variantError={variantErrorProducts.has(item.productId)}
                onRetryVariant={() => void variantQueries.forEach((q) => q.isError && void q.refetch())}
                canManage={canManage}
                bulkOpen={bulkOpen}
                bulkChecked={selectedItems.includes(item.id)}
                onBulkToggle={(checked) =>
                  setSelectedItems((s) => (checked ? [...s, item.id] : s.filter((x) => x !== item.id)))
                }
                onMove={(dir) => moveItem(item, dir)}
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
      {branchViewId === null && searching && detail.items.every((i) => !i.productName.toLowerCase().includes(search.trim().toLowerCase())) ? (
        <p className="mb-6 text-muted">No food with that name.</p>
      ) : null}

      {branchViewId === null && canManage ? (
        <details
          className="mb-6 rounded-xl border border-line bg-surface p-4"
          onToggle={(e) => setBulkOpen((e.target as HTMLDetailsElement).open)}
        >
          <summary className="flex min-h-touchlg cursor-pointer items-center text-base font-semibold">Change many foods at once</summary>
          <p className="mb-3 mt-2 text-sm text-muted">
            Tick foods above, then choose. Ticked: {selectedItems.length}
          </p>
          {bulkError ? (
            <div className="mb-3">
              <ErrorState message={bulkError} />
            </div>
          ) : null}
          {bulkRemaining ? (
            <div className="mb-3 rounded-lg border border-warning/50 bg-warning/10 p-3">
              <p className="mb-2 text-sm font-medium">
                Part of the last change did not finish. Finishing it does only the foods that are left — nothing
                already changed will be changed again.
              </p>
              <Button variant="outline" disabled={busy} onClick={() => startBulkJob(bulkRemaining)}>
                Finish the rest
              </Button>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button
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
            <div className="mb-2 flex flex-wrap gap-2" role="group" aria-label="Which price to change">
              <button
                type="button"
                aria-pressed={bulkScope === "usual"}
                onClick={() => setBulkScope("usual")}
                className={`min-h-touch rounded-full border px-4 py-2 font-medium ${bulkScope === "usual" ? "border-brand bg-brand text-white" : "border-line bg-surface"}`}
              >
                Usual price (every menu)
              </button>
              <button
                type="button"
                aria-pressed={bulkScope === "menu"}
                onClick={() => setBulkScope("menu")}
                className={`min-h-touch rounded-full border px-4 py-2 font-medium ${bulkScope === "menu" ? "border-brand bg-brand text-white" : "border-line bg-surface"}`}
              >
                Price on this menu only
              </button>
            </div>
            <p className="mb-2 text-sm text-muted">
              {bulkScope === "usual"
                ? "Changes each food's usual price, so every menu showing it changes too. A food with its own price on a menu keeps that menu price."
                : "Changes only what customers pay on this menu. Foods without their own menu price get one, so their usual price stays as it is."}{" "}
              Sizes keep their own prices either way.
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
                    bulkScope,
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
                    scope: bulkScope,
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
}) {
  const moveGroup = (dir: -1 | 1) => {
    const payload = buildReorderPayload(detail, { kind: "section", sectionId: section.id, dir });
    if (!payload) return;
    void run(() => catalogApi.reorderMenu(menuId, payload), "Group order changed.");
  };
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(section.name);
  if (renaming) {
    return (
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Input aria-label="Group name" value={name} maxLength={CATALOG_LIMITS.sectionName} onChange={(e) => setName(e.target.value)} className="min-h-touchlg max-w-[260px] text-base" autoFocus />
        <Button
          className="min-h-touchlg"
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
        <Button variant="ghost" className="min-h-touchlg" onClick={() => setRenaming(false)}>
          Go back
        </Button>
      </div>
    );
  }
  return (
    <div className="mb-2">
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-label={`${collapsed ? "Show" : "Hide"} foods in ${section.name}`}
          onClick={onToggleCollapsed}
          className="flex min-h-touchlg min-w-0 flex-1 items-center gap-2 rounded-xl text-start"
        >
          {collapsed ? (
            <ChevronRight className="h-5 w-5 shrink-0" aria-hidden />
          ) : (
            <ChevronDown className="h-5 w-5 shrink-0" aria-hidden />
          )}
          <span className="min-w-0">
            <span className="block truncate text-lg font-bold">{section.name}</span>
            <span className="block text-sm text-muted">
              {foodCount} food{foodCount === 1 ? "" : "s"}
              {soldOutCount > 0 ? ` · ${soldOutCount} sold out` : ""}
              {!section.isActive ? " · hidden from customers" : ""}
            </span>
          </span>
        </button>
        {!section.isActive ? <Badge tone="neutral">Hidden</Badge> : null}
        {canManage && onAddFood ? (
          <Button variant="outline" className="min-h-touchlg shrink-0" aria-label={`Add a food to ${section.name}`} onClick={onAddFood}>
            <Plus className="h-5 w-5" aria-hidden /> <span className="hidden sm:inline">Add food</span>
          </Button>
        ) : null}
      </div>
      {canManage ? (
        <div className="mt-1 flex flex-wrap gap-1">
          <Button variant="ghost" className="min-h-touchlg" aria-label={`Rename group ${section.name}`} onClick={() => { setName(section.name); setRenaming(true); }}>
            <Pencil className="h-4 w-4" aria-hidden /> Rename
          </Button>
          <Button
            variant="ghost"
            className="min-h-touchlg"
            onClick={() =>
              void run(
                () => catalogApi.toggleSection(menuId, section.id, !section.isActive),
                section.isActive ? `Group “${section.name}” is hidden from customers.` : `Group “${section.name}” is showing again.`,
              )
            }
          >
            {section.isActive ? "Hide group" : "Show group"}
          </Button>
          <Button variant="ghost" className="min-h-touchlg min-w-touchlg" aria-label={`Move group ${section.name} up`} onClick={() => moveGroup(-1)}>
            <ArrowUp className="h-5 w-5" aria-hidden />
          </Button>
          <Button variant="ghost" className="min-h-touchlg min-w-touchlg" aria-label={`Move group ${section.name} down`} onClick={() => moveGroup(1)}>
            <ArrowDown className="h-5 w-5" aria-hidden />
          </Button>
        </div>
      ) : null}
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
  // This edits the price ON THIS MENU only. Empty means "use the usual
  // price" — it never silently creates or clears a different price leg.
  const savePrice = () => {
    const parsed = parseMoney(priceText, { allowEmpty: true, label: "price on this menu" });
    if ("error" in parsed) {
      setPriceError(parsed.error);
      return;
    }
    const value = parsed.value;
    if (value === 0) {
      confirmZero(`${item.productName} will be free for customers on this menu. Is that right?`, () => savePriceValue(0));
      return;
    }
    savePriceValue(value);
  };
  const savePriceValue = (value: number | null) => {
    setPriceError(null);
    if (value === (item.price ?? null)) {
      setPriceEditing(false);
      return;
    }
    const oldLeg = builderPriceLeg(item, product?.basePrice);
    const newLeg = value ?? product?.basePrice ?? null;
    patchItemOptimistic(item.id, {
      price: value,
      resolvedPrice: newLeg,
      // Keep the display/from label in step by the leg's delta.
      ...(item.displayPrice != null && oldLeg != null && newLeg != null
        ? { displayPrice: Math.round((item.displayPrice + (newLeg - oldLeg)) * 100) / 100 }
        : {}),
    });
    void run(
      () => catalogApi.updateItem(menuId, item.id, itemBody(item, { price: value })),
      value == null
        ? `${item.productName} now uses its usual price${product?.basePrice != null ? ` (${money(product.basePrice, product.currency)})` : ""} on this menu.`
        : `Price of ${item.productName} on this menu saved.`,
    ).then((r) => {
      if (r.ok) setPriceEditing(false);
    });
  };
  return (
    <li className={`rounded-2xl border border-line bg-surface px-3 py-3 ${finished ? "opacity-75" : ""}`}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {bulkOpen && canManage ? (
          <label className="flex min-h-touchlg min-w-touchlg cursor-pointer items-center justify-center">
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
          <img src={resolveMediaUrl(product.imageUrl) ?? undefined} alt="" className="h-14 w-14 shrink-0 rounded-xl object-cover" loading="lazy" decoding="async" width={56} height={56}  referrerPolicy="no-referrer"/>
        ) : (
          <span aria-hidden className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-xl font-bold text-brand-deep">
            {item.productName.trim().charAt(0).toUpperCase() || "?"}
          </span>
        )}
        <span className="min-w-0 flex-1 basis-36 break-words">
          <span className="text-base font-semibold">{item.productName}</span>{" "}
          {finished ? <Badge tone="warning">Sold out</Badge> : null}
          {!item.productIsActive ? <Badge tone="danger">Not selling anywhere</Badge> : null}{" "}
          <DiscountBadge product={product} />
          {item.description ? (
            <span className="line-clamp-2 break-words text-sm font-normal text-muted">Menu wording: {item.description}</span>
          ) : product?.description ? (
            <span className="line-clamp-2 break-words text-sm font-normal text-muted">{product.description}</span>
          ) : null}
        </span>
        {priceEditing && canManage ? (
          <span className="flex items-center gap-1">
            <Input
              aria-label={`Price for ${item.productName} on this menu, in rupees. Leave empty to use the usual price.`}
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              placeholder={product?.basePrice != null ? `Usual ${product.basePrice}` : "Menu price"}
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
            aria-label={`Change price of ${item.productName} on this menu`}
            title="Tap to change the price on this menu"
            className="min-h-touchlg rounded-xl px-2 text-start text-base font-bold text-brand-deep underline decoration-dotted"
            onClick={() => {
              setPriceError(null);
              setPriceText(item.price == null ? "" : String(item.price));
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
                ? "size prices"
                : legPrice != null
                  ? `${priceLegLabel(item.price, item.price == null ? legPrice : product?.basePrice)}${isFromPrice ? " · incl. required extras" : ""}`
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
            <Button variant="ghost" className="min-h-touchlg min-w-touchlg" aria-label={`Move ${item.productName} up`} onClick={() => onMove(-1)}>
              <ArrowUp className="h-5 w-5" aria-hidden />
            </Button>
            <Button variant="ghost" className="min-h-touchlg min-w-touchlg" aria-label={`Move ${item.productName} down`} onClick={() => onMove(1)}>
              <ArrowDown className="h-5 w-5" aria-hidden />
            </Button>
            <Button variant="outline" className="min-h-touchlg" aria-expanded={editing} onClick={onEditToggle}>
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
    <div className="mb-5 rounded-xl border border-line bg-surface p-4">
      <h3 className="mb-2 font-semibold">Add a group</h3>
      <p className="mb-3 text-sm text-muted">A group is a heading on your menu, like Burgers or Drinks.</p>
      {suggestions.length > 0 ? (
        <div className="mb-3 flex flex-wrap gap-2">
          {suggestions.map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => onCreate(g)}
              className="min-h-touch rounded-full border border-line bg-brand-soft/60 px-4 py-2 font-medium text-brand-deep"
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
        <Button disabled={!name.trim()} onClick={() => onCreate(name)}>
          <Plus className="h-5 w-5" aria-hidden /> Add group
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Go back
        </Button>
      </div>
    </div>
  );
}

function AddFoodPanel({
  menuId,
  detail,
  sections,
  presetGroupId,
  existingProducts,
  run,
  onDirtyChange,
  onClose,
}: {
  menuId: string;
  detail: MenuDetail;
  sections: MenuSectionDto[];
  presetGroupId: string | null;
  existingProducts: ProductDto[];
  run: RunFn;
  onDirtyChange?: (dirty: boolean) => void;
  onClose: () => void;
}) {
  const [photo, setPhoto] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [groupId, setGroupId] = useState<string | null>(presetGroupId);
  const [newGroup, setNewGroup] = useState<string | null>(null); // null = not creating
  const [moreOpen, setMoreOpen] = useState(false);
  const [description, setDescription] = useState("");
  const [kitchenNote, setKitchenNote] = useState("");
  const [discount, setDiscount] = useState<DiscountDraft>({ ...NO_DISCOUNT });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [existingSearch, setExistingSearch] = useState("");
  const [photoUploading, setPhotoUploading] = useState(false);
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();
  const dirty = !!(name.trim() || price.trim() || description.trim() || kitchenNote.trim() || photo || discount.enabled || (newGroup ?? "").trim());
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
  // Remember what a failed multi-step save already created, so a retry
  // finishes the job instead of minting a duplicate group/food.
  const createdSectionId = useRef<string | null>(null);
  const createdProductId = useRef<string | null>(null);

  const nextOrderFor = (sectionId: string | null) =>
    nextDisplayOrder(detail.items.filter((i) => (i.sectionId ?? null) === sectionId));

  const save = async () => {
    const validated = validateProductFields({
      name,
      description,
      priceText: price,
      priceLabel: "price",
      imageUrl: photo,
      discount,
    });
    const nextErrors: Record<string, string> = {
      ...(validated.errors.name ? { name: validated.errors.name } : {}),
      ...(validated.errors.description ? { description: validated.errors.description } : {}),
      ...(validated.errors.price
        ? { price: `${validated.errors.price} Or leave it empty for now — but the menu cannot go live until this food has a price or sizes.` }
        : {}),
      ...(validated.errors.discount ? { discount: validated.errors.discount } : {}),
      ...(validated.errors.imageUrl ? { imageUrl: validated.errors.imageUrl } : {}),
    };
    const noteProblem = lengthProblem(kitchenNote, CATALOG_LIMITS.prepNotes, "The kitchen note");
    if (noteProblem) nextErrors.kitchenNote = noteProblem;
    if (newGroup !== null && !newGroup.trim()) nextErrors.group = "Write the new group's name, or pick a group above.";
    else if (newGroup !== null) {
      const groupProblem = lengthProblem(newGroup, CATALOG_LIMITS.sectionName, "The group name");
      if (groupProblem) nextErrors.group = groupProblem;
    }
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      setError("Please fix the marked fields below, then save again.");
      if (nextErrors.kitchenNote || nextErrors.group) setMoreOpen(true);
      const firstId = nextErrors.name ? "addFoodName"
        : nextErrors.description ? "addFoodDesc"
        : nextErrors.price ? "addFoodPrice"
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
      confirmZero(`${name.trim()} will be free for customers. Is that right?`, () => void doSave(priceValue, validated.discountValue));
      return;
    }
    await doSave(priceValue, validated.discountValue);
  };

  const doSave = async (priceValue: number | null, discountValue: number | null) => {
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
      if (!createdProductId.current) {
        const product = await catalogApi.createProduct(
          productWriteBody(null, {
            name: name.trim(),
            description: description.trim() || null,
            imageUrl: photo,
            basePrice: priceValue,
            prepNotes: kitchenNote.trim() || null,
            ...discountWriteFields(discount, discountValue),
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
          }),
        );
      }
      await catalogApi.addItem(menuId, {
        productId: createdProductId.current,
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
    }, `${name.trim()} added to your menu.`);
    setBusy(false);
    // Keep the panel (and everything typed) open when the save failed.
    if (result.ok) onClose();
    else setError("That did not save fully. Your words are still here — fix the problem above and tap Save food again; nothing will be duplicated.");
  };

  const chipClass = (active: boolean) =>
    `min-h-touch rounded-full border px-4 py-2 font-medium ${active ? "border-brand bg-brand text-white" : "border-line bg-surface text-ink"}`;

  return (
    <div className="mb-5 rounded-xl border-2 border-brand/40 bg-surface p-4">
      <h3 className="mb-3 text-lg font-semibold">Add a food</h3>
      {error ? (
        <div className="mb-3">
          <ErrorState message={error} />
        </div>
      ) : null}
      <div className="mb-4">
        <p className="mb-1 text-sm font-medium">
          Photo <span className="font-normal text-muted">(foods with photos sell more)</span>
        </p>
        <ImageUpload id="addFoodPhoto" purpose="menu-item" value={photo} onChange={(url) => setPhoto(url)} onUploadingChange={setPhotoUploading} />
      </div>
      <Field label="Food name" htmlFor="addFoodName" error={fieldErrors.name}>
        <Input id="addFoodName" maxLength={CATALOG_LIMITS.productName} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Chicken Burger" autoFocus />
      </Field>
      <DescriptionField id="addFoodDesc" value={description} onChange={setDescription} error={fieldErrors.description} />
      <Field label="Price (Rs)" htmlFor="addFoodPrice" error={fieldErrors.price}>
        <Input id="addFoodPrice" type="number" inputMode="decimal" min={0} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="e.g. 450" className="max-w-[200px]" />
      </Field>
      <DiscountFields
        idPrefix="addFood"
        draft={discount}
        onChange={setDiscount}
        error={fieldErrors.discount}
        usualPrice={(() => { const v = parseMoney(price, { allowEmpty: true }); return "error" in v ? null : v.value; })()}
      />
      {fieldErrors.imageUrl ? <p role="alert" className="mb-3 text-sm font-medium text-danger">{fieldErrors.imageUrl}</p> : null}
      {fieldErrors.group ? <p role="alert" className="mb-3 text-sm font-medium text-danger">{fieldErrors.group}</p> : null}
      <div className="mb-4">
        <p className="mb-2 text-sm font-medium">Group</p>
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
            aria-pressed={newGroup === null && groupId === null}
            className={chipClass(newGroup === null && groupId === null)}
            onClick={() => {
              setGroupId(null);
              setNewGroup(null);
            }}
          >
            No group
          </button>
          <button
            type="button"
            aria-pressed={newGroup !== null}
            className={chipClass(newGroup !== null)}
            onClick={() => setNewGroup("")}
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
            placeholder="New group name, e.g. Breakfast"
            className="mt-2 max-w-[300px]"
            autoFocus
          />
        ) : null}
      </div>

      {newGroup === null && groupId !== null && sections.find((sec) => sec.id === groupId)?.isActive === false ? (
        <p className="mb-3 text-sm font-medium text-warning" role="status">
          This group is hidden from customers, so the food will not show until you show the group again.
        </p>
      ) : null}
      <button
        type="button"
        aria-expanded={moreOpen}
        className="mb-3 flex min-h-touch items-center gap-1 font-semibold text-brand"
        onClick={() => setMoreOpen((v) => !v)}
      >
        More options <ChevronDown className={`h-4 w-4 transition-transform ${moreOpen ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {moreOpen ? (
        <div className="mb-4">
          <Field label="Note for the kitchen" htmlFor="addFoodNote" optional helper="Only your staff see this." error={fieldErrors.kitchenNote}>
            <Input maxLength={CATALOG_LIMITS.prepNotes} id="addFoodNote" value={kitchenNote} onChange={(e) => setKitchenNote(e.target.value)} placeholder="e.g. Always well done" />
          </Field>
          <p className="text-sm text-muted">Sizes and extras (like “Extra cheese +Rs 50”) can be added after saving — tap Edit on the food.</p>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button size="lg" disabled={busy || photoUploading} onClick={() => void save()}>
          {busy ? "Saving…" : photoUploading ? "Photo sending…" : "Save food"}
        </Button>
        {photoUploading ? <span className="text-sm text-muted">Wait for the photo to finish sending, then save.</span> : null}
        {zeroDialog}
        <Button size="lg" variant="ghost" onClick={onClose}>
          Go back
        </Button>
      </div>

      {existingProducts.length > 0 ? (
        <details className="mt-5 border-t border-line pt-3">
          <summary className="flex min-h-touchlg cursor-pointer items-center text-base font-semibold">Already added a food before? Put it on this menu</summary>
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
                  <li key={prod.id} className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
                    <span>
                      {prod.name}{" "}
                      <span className="text-sm text-muted">{prod.basePrice != null ? money(prod.basePrice, prod.currency) : ""}</span>
                      {!prod.isActive ? <Badge tone="danger" className="ms-2">Not selling anywhere</Badge> : null}{" "}
                      <DiscountBadge product={prod} />
                      {prod.description ? <span className="line-clamp-2 break-words text-sm text-muted">{prod.description}</span> : null}
                    </span>
                    <Button
                      size="sm"
                      onClick={() =>
                        void run(
                          () =>
                            catalogApi.addItem(menuId, {
                              productId: prod.id,
                              sectionId: newGroup === null ? groupId : null,
                              price: null,
                              description: null,
                              displayOrder: nextOrderFor(newGroup === null ? groupId : null),
                              isAvailable: true,
                              dineIn: true,
                              takeaway: true,
                              whatsAppOrdering: true,
                              delivery: true,
                            }),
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
                        })
                      }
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
  // Two price legs, kept separate: the usual price (every menu) and an
  // optional price on this menu only (empty = use the usual price).
  const [menuPrice, setMenuPrice] = useState<string | null>(null);
  const [usualPrice, setUsualPrice] = useState<string | null>(null);
  const [placementDescription, setPlacementDescription] = useState<string | null>(null);
  const [removeConfirm, setRemoveConfirm] = useState(false);
  const copiedProductId = useRef<string | null>(null);
  const [groupId, setGroupId] = useState<string | null | undefined>(undefined);
  const [description, setDescription] = useState<string | null>(null);
  const [kitchenNote, setKitchenNote] = useState<string | null>(null);
  const [ways, setWays] = useState<{ dineIn: boolean; takeaway: boolean; delivery: boolean; whatsAppOrdering: boolean } | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [discount, setDiscount] = useState<DiscountDraft | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [photoUploading, setPhotoUploading] = useState(false);
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();
  const dirty =
    name !== null || photo !== undefined || menuPrice !== null || usualPrice !== null ||
    placementDescription !== null || groupId !== undefined || description !== null || kitchenNote !== null || ways !== null ||
    discount !== null;
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  const shownName = name ?? p?.name ?? item.productName;
  const shownPhoto = photo === undefined ? (p?.imageUrl ?? null) : photo;
  const shownMenuPrice = menuPrice ?? (item.price == null ? "" : String(item.price));
  const shownUsualPrice = usualPrice ?? (p?.basePrice == null ? "" : String(p.basePrice));
  const activeVariants = (productDetail.data?.variants ?? []).filter((v) => v.isActive);
  const variantFrom = activeVariants.length > 0 ? Math.min(...activeVariants.map((v) => v.price)) : null;
  const shownGroup = groupId === undefined ? (item.sectionId ?? null) : groupId;
  const shownDiscount = discount ?? discountDraftOf(p);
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
      priceText: shownUsualPrice,
      imageUrl: shownPhoto,
      discount: shownDiscount,
    });
    const parsedMenu = parseMoney(shownMenuPrice, { allowEmpty: true, label: "price on this menu" });
    const nextErrors: Record<string, string> = {
      ...(validated.errors.name ? { name: validated.errors.name } : {}),
      ...(validated.errors.description ? { description: validated.errors.description } : {}),
      ...(validated.errors.price ? { usualPrice: validated.errors.price } : {}),
      ...("error" in parsedMenu ? { menuPrice: parsedMenu.error } : {}),
      ...(validated.errors.discount ? { discount: validated.errors.discount } : {}),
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
        : nextErrors.usualPrice ? `usual-price-${item.id}`
        : nextErrors.menuPrice ? `price-${item.id}`
        : nextErrors.discount ? `edit-${item.id}-discount-value` : null;
      if (firstId) document.getElementById(firstId)?.focus();
      return;
    }
    if ("error" in parsedMenu) return;
    if (photoUploading) {
      setError("Your photo is still sending. Wait a moment, then tap Save food — saving now would keep the old photo.");
      return;
    }
    if (
      (parsedMenu.value === 0 || (parsedMenu.value == null && validated.priceValue === 0)) &&
      activeVariants.length === 0
    ) {
      confirmZero(`${shownName.trim()} will be free for customers. Is that right?`, () =>
        void doSave(parsedMenu.value, validated.priceValue, validated.discountValue),
      );
      return;
    }
    await doSave(parsedMenu.value, validated.priceValue, validated.discountValue);
  };

  const doSave = async (menuPriceValue: number | null, usualPriceValue: number | null, discountValue: number | null) => {
    if (!p) return;
    setError(null);
    setBusy(true);
    const groupChanged = shownGroup !== (item.sectionId ?? null);
    const result = await run(
      async () => {
        await catalogApi.updateProduct(
          item.productId,
          productWriteBody(p, {
            name: shownName.trim(),
            description: (description ?? p.description ?? "").trim() || null,
            imageUrl: shownPhoto,
            basePrice: usualPriceValue,
            prepNotes: (kitchenNote ?? p.prepNotes ?? "").trim() || null,
            ...discountWriteFields(shownDiscount, discountValue),
          }),
          );
        await catalogApi.updateItem(
          menuId,
          item.id,
          itemBody(item, {
            price: menuPriceValue,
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
    else setError("That did not save fully. Everything you typed is still here — fix the problem above and tap Save food again.");
  };

  return (
    <div className="mt-3 border-t border-line pt-3">
      <h3 className="mb-3 font-semibold">Change {item.productName}</h3>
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
      <div className="mb-4">
        <p className="mb-1 text-sm font-medium">Photo</p>
        <ImageUpload id={`photo-${item.id}`} purpose="menu-item" value={shownPhoto} onChange={(url) => setPhoto(url)} onUploadingChange={setPhotoUploading} />
      </div>
      <Field label="Food name" htmlFor={`name-${item.id}`} error={fieldErrors.name}>
        <Input id={`name-${item.id}`} maxLength={CATALOG_LIMITS.productName} value={shownName} onChange={(e) => setName(e.target.value)} />
      </Field>
      <DescriptionField id={`desc-${item.id}`} value={description ?? p?.description ?? ""} onChange={setDescription} error={fieldErrors.description} />
      <div className="flex flex-wrap gap-4">
        <Field label={`Usual price (${currencyLabel(p?.currency)})`} htmlFor={`usual-price-${item.id}`} helper="Used on every menu, unless a menu has its own price." error={fieldErrors.usualPrice}>
          <Input id={`usual-price-${item.id}`} type="number" inputMode="decimal" min={0} step="0.01" value={shownUsualPrice} onChange={(e) => setUsualPrice(e.target.value)} className="max-w-[180px]" />
        </Field>
        <Field label={`Price on this menu only (${currencyLabel(item.currency ?? p?.currency)})`} htmlFor={`price-${item.id}`} optional helper="Leave empty to use the usual price here." error={fieldErrors.menuPrice}>
          <Input id={`price-${item.id}`} type="number" inputMode="decimal" min={0} step="0.01" value={shownMenuPrice} onChange={(e) => setMenuPrice(e.target.value)} placeholder={shownUsualPrice ? `Usual ${shownUsualPrice}` : ""} className="max-w-[180px]" />
        </Field>
        <Field label="Group" htmlFor={`group-${item.id}`}>
          <Select id={`group-${item.id}`} value={shownGroup ?? ""} onChange={(e) => setGroupId(e.target.value || null)} className="max-w-[220px]">
            <option value="">No group</option>
            {sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {!s.isActive ? " (hidden)" : ""}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <DiscountFields
        idPrefix={`edit-${item.id}`}
        draft={shownDiscount}
        onChange={setDiscount}
        error={fieldErrors.discount}
        usualPrice={(() => { const v = parseMoney(shownMenuPrice || shownUsualPrice, { allowEmpty: true }); return "error" in v ? null : v.value; })()}
        currency={p?.currency}
        disabled={!canManage}
      />
      {fieldErrors.imageUrl ? <p role="alert" className="mb-3 text-sm font-medium text-danger">{fieldErrors.imageUrl}</p> : null}

      {/* Sizes/variants + add-ons live HERE, in the owner's Edit panel —
          not behind a link in More options (owner report 2026-12-14:
          functionality was absent from his journey). */}
      {productDetail.data ? (
        <div className="mt-4">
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
            <Field label="Wording on this menu only" htmlFor={`placement-desc-${item.id}`} optional helper="Customers see this wording on this menu instead of the description. Keep it short — 50 characters at most. Clear it to use the usual wording." error={fieldErrors.placementDescription}>
              <Textarea maxLength={CATALOG_LIMITS.placementDescription} id={`placement-desc-${item.id}`} value={placementDescription ?? item.description ?? ""} onChange={(e) => setPlacementDescription(e.target.value)} />
            </Field>
          ) : null}
          {variantFrom != null ? (
            <p className="mb-3 text-sm text-muted">This food has sizes from {money(variantFrom, p?.currency)} — customers pay the size price they pick.</p>
          ) : null}
          <Field label="Note for the kitchen" htmlFor={`note-${item.id}`} optional helper="Only your staff see this." error={fieldErrors.kitchenNote}>
            <Input maxLength={CATALOG_LIMITS.prepNotes} id={`note-${item.id}`} value={kitchenNote ?? p?.prepNotes ?? ""} onChange={(e) => setKitchenNote(e.target.value)} />
          </Field>
          <p className="mb-1 mt-3 font-medium">Customers can order this food:</p>
          <Switch checked={shownWays.dineIn} onChange={(v) => setWays({ ...shownWays, dineIn: v })} label="At a table (dine-in)" />
          <Switch checked={shownWays.takeaway} onChange={(v) => setWays({ ...shownWays, takeaway: v })} label="Takeaway" />
          <Switch checked={shownWays.delivery} onChange={(v) => setWays({ ...shownWays, delivery: v })} label="Home delivery" />
          <Switch checked={shownWays.whatsAppOrdering} onChange={(v) => setWays({ ...shownWays, whatsAppOrdering: v })} label="On WhatsApp" />

        </div>
      ) : null}

      {branches.length > 1 ? (
        <BranchOverrides item={item} detail={detail} menuId={menuId} branches={branches} run={run} hasSizes={activeVariants.length > 0} basePrice={p?.basePrice ?? null} />
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          size="lg"
          disabled={busy || photoUploading || productDetail.isLoading || productDetail.isError}
          onClick={() => void save()}
        >
          {busy ? "Saving…" : photoUploading ? "Photo sending…" : "Save food"}
        </Button>
        {photoUploading ? <span className="text-sm text-muted">Wait for the photo to finish sending, then save.</span> : null}
        {zeroDialog}
        <Button size="lg" variant="ghost" onClick={onDone}>
          Go back
        </Button>
      </div>
      <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
        <Button
          size="sm"
          variant="outline"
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
          <Copy className="h-4 w-4" aria-hidden /> Copy this food
        </Button>
        <Button
          size="sm"
          variant="outline"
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
          {item.productIsActive ? "Stop selling everywhere" : "Start selling again"}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setRemoveConfirm(true)}>
          Take off this menu
        </Button>
        {canManage ? (
          <Button size="sm" variant="ghost" className="text-danger" aria-label={`Delete ${item.productName}`} onClick={() => setDeleteOpen(true)}>
            Delete this food
          </Button>
        ) : null}
        <DeleteProductDialog
          product={deleteOpen ? { id: item.productId, name: item.productName, isActive: item.productIsActive } : null}
          onClose={() => setDeleteOpen(false)}
          onDone={(result) => {
            onProductMessage(result);
            if (result.kind === "deleted") onDone();
          }}
        />
        <ConfirmDialog
          open={removeConfirm}
          title={`Take ${item.productName} off this menu?`}
          body="Customers will stop seeing it on this menu once the menu is live with this change — a live menu updates straight away. The food itself is kept, so you can put it back later."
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
  basePrice,
}: {
  item: MenuItemDto;
  detail: MenuDetail;
  menuId: string;
  branches: BranchSummaryDto[];
  run: RunFn;
  hasSizes: boolean;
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

  return (
    <div className="mt-2 rounded-lg bg-brand-soft/50 p-3">
      <h4 className="font-semibold">Different price or sold out at a branch?</h4>
      <p className="mb-3 text-sm text-muted">
        The price above is for {menuBranchLabel(detail.branchIds, branches)}. Leave a branch empty to use that same
        price there. Only fill a branch in if it is different.
        {detail.branchIds.length > 0
          ? " Branches this menu does not show at are not listed — their prices cannot be set here."
          : ""}
        {hasSizes
          ? " This food has sizes: customers pay the size price they pick, the same at every branch, so a branch price would not change what they pay — only sold-out can differ here."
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
            message="Branch prices could not be loaded, so they are not shown as the shared price. Nothing here can be changed until they load."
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
            <li key={branch.id} className="rounded-lg border border-line bg-surface p-3">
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
                    placeholder={legPrice == null ? "Same as above" : `Same (${money(legPrice, item.currency)})`}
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
                    label={draft.isAvailable ? `Selling at ${branch.name}` : `Not selling at ${branch.name}`}
                  />
                </div>
                <Button className="min-h-touchlg" disabled={!overridesReady} onClick={() => saveBranch(branch)}>
                  Save for {branch.name}
                </Button>
                {existing && overrideDiffers(existing) ? (
                  <Button
                    variant="ghost"
                    className="min-h-touchlg"
                    disabled={!overridesReady}
                    aria-label={`Remove the branch difference for ${item.productName} at ${branch.name}`}
                    onClick={() =>
                      void run(
                        () => catalogApi.clearBranchOverride(menuId, item.id, branch.id, existing.concurrencyStamp),
                        item.isAvailable
                          ? `${item.productName} at ${branch.name} is back to the shared price and selling like everywhere else.`
                          : `${item.productName} at ${branch.name} is back to the shared price. It is sold out on the shared menu, so it is not selling at any branch until it is turned back on there.`,
                      ).then((r) => {
                        if (r.ok)
                          setDrafts((d) => ({ ...d, [branch.id]: { price: "", isAvailable: true } }));
                      })
                    }
                  >
                    Remove branch difference
                  </Button>
                ) : null}
              </div>
              </fieldset>
            </li>
          );
        })}
      </ul>
    </div>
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
  return (
    <details className="rounded-xl border border-line bg-surface p-4">
      <summary className="flex min-h-touchlg cursor-pointer items-center text-base font-semibold">More menu tools</summary>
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
            <Button variant="outline">Bring in a list from a file</Button>
          </Link>
          <Link to="/app/menu/products">
            <Button variant="outline">All foods</Button>
          </Link>
          {detail.menu.isDefault ? (
            <p className="text-sm text-muted">Your main menu cannot be closed.</p>
          ) : (
            <Button variant="ghost" onClick={onArchiveMenu}>
              Close this menu for good
            </Button>
          )}
        </div>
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
  const overrideQueries = useQueries({
    queries: detail.items.map((item) => ({
      queryKey: ["catalog", "branch-overrides", menuId, item.id],
      queryFn: () => catalogApi.listBranchOverrides(menuId, item.id),
    })),
  });
  const loading = overrideQueries.some((q) => q.isLoading);
  const overridesError = overrideQueries.some((q) => q.isError);
  const overridesReady = !loading && !overridesError;
  const [groupRemaining, setGroupRemaining] = useState<{ section: MenuSectionDto; sold: boolean; batches: string[][] } | null>(null);
  const overrideOf = (itemId: string) => {
    const idx = detail.items.findIndex((i) => i.id === itemId);
    return (overrideQueries[idx]?.data ?? []).find((o) => o.branchId === branch.id);
  };
  const itemsOf = (sectionId: string | null) =>
    sortByDisplayOrder(detail.items.filter((i) => (i.sectionId ?? null) === sectionId));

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
          setOverride(item, null, soldHere, `${item.productName} at ${branch.name} is back to the shared price.`)
        }
      />
    );
  };

  return (
    <div>
      <h2 className="mb-1 text-lg font-semibold">{branch.name} only</h2>
      <p className="mb-4 text-muted">
        This is the shared menu as {branch.name} sells it. Change something here only if this branch is different —
        other branches keep the shared price and keep selling.
      </p>
      {!canManage ? (
        <p className="mb-4 rounded-xl border border-line bg-surface p-4 text-muted">
          You can look at this branch's menu here. Changing prices or what is sold needs menu permission.
        </p>
      ) : null}
      {loading ? <p className="mb-4 text-muted">Loading {branch.name} prices…</p> : null}
      {overridesError ? (
        <div className="mb-4">
          <ErrorState
            message={`${branch.name} prices could not be loaded, so foods are not shown as shared/selling here. Nothing can be changed until they load.`}
            onRetry={() => void overrideQueries.forEach((q) => q.isError && void q.refetch())}
          />
        </div>
      ) : null}
      {groupRemaining ? (
        <div className="mb-4 rounded-lg border border-warning/50 bg-warning/10 p-3">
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
            <h3 className="text-lg font-semibold">{section.name}</h3>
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
          <h3 className="mb-2 text-lg font-semibold">Other foods</h3>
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
    <li className={`rounded-2xl border border-line bg-surface px-3 py-3 ${soldHere && !sharedOff ? "" : "opacity-75"}`}>
      <div className="flex flex-wrap items-center gap-2">
        {product?.imageUrl ? (
          <img src={resolveMediaUrl(product.imageUrl) ?? undefined} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" loading="lazy" decoding="async" width={48} height={48}  referrerPolicy="no-referrer"/>
        ) : (
          <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-lg font-bold text-brand-deep">
            {item.productName.trim().charAt(0).toUpperCase() || "?"}
          </span>
        )}
        <span className="min-w-0 flex-1 basis-32 break-words">
          <span className="font-medium">{item.productName}</span>{" "}
          {different ? <Badge tone="info">Different at this branch</Badge> : null}
          <span className="block text-sm text-muted">
            {sized
              ? `Sizes${sizedFrom != null ? ` from ${money(sizedFrom, itemCurrency)}` : ""} — size prices are the same at every branch`
              : `Shared price: ${legPrice != null ? money(legPrice, itemCurrency) : "no price"}${branchPrice != null ? ` · here: ${money(branchPrice, itemCurrency)}` : ""}`}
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
              className="min-h-touch rounded-lg px-2 font-semibold text-brand-deep underline decoration-dotted"
              onClick={() => {
                setPriceText(effectivePrice == null ? "" : String(effectivePrice));
                setPriceEditing(true);
              }}
            >
              {effectivePrice != null ? money(effectivePrice, itemCurrency) : "Add price"}
            </button>
            {branchPrice != null ? (
              <Button size="sm" variant="ghost" disabled={!ready} onClick={onResetPrice}>
                Use shared price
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
