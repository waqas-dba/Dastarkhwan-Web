import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, CheckCircle2, ChevronDown, Copy, Pencil, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Badge, SkeletonPage, Switch } from "@/components/ui/misc";
import { ErrorState, Field, PageHeader, SuccessNote, ConfirmDialog, problemMessage } from "@/components/shared";
import { pkr } from "@/lib/format";
import { usePermissions } from "@/lib/auth/useSession";
import { storeApi, type BranchSummaryDto } from "@/features/store-admin/api";
import { ImageUpload } from "@/features/media/ImageUpload";
import { PlanMenuNote, useMenuPlanBlocked } from "./PlanMenuNote";
import {
  catalogApi,
  publishAffectedMenus,
  type MenuDetail,
  type MenuDto,
  type MenuItemDto,
  type MenuSectionDto,
  type ProductDto,
} from "./api";
import {
  buildOverridePayload,
  CATALOG_LIMITS,
  chunk,
  isArchivedMenu,
  isRedundantOverride,
  lengthProblem,
  menuBranchLabel,
  nextDisplayOrder,
  overrideDiffers,
  parseMoney,
  planBulkPrice,
  planMove,
  priceLegLabel,
  primaryPublishedMenuId,
  publishFailureMessage,
  remainingSuggestions,
  sortByDisplayOrder,
} from "./menuLogic";

/**
 * "Your menu" — one screen, plain words.
 *
 * Groups hold foods. Two big actions: + Add food, + Add group. Everything
 * else (sizes, extras, branch prices, copying, bulk changes) sits behind
 * plainly labelled secondary actions. There is no Save/Publish step for the
 * owner: every change is published to customers straight away, because the
 * backend only serves the published snapshot.
 */
export default function MenuBuilderPage() {
  const queryClient = useQueryClient();
  const { can, isLoading: accessLoading } = usePermissions();
  // D-146F: without the plan's online-menu feature every catalog write is
  // refused server-side, so write actions pause up front (reads stay).
  const planBlocked = useMenuPlanBlocked();
  const canManage = can("catalog.manage") && !planBlocked;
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

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["catalog"] });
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
    setErr(null);
    setMsg(null);
    let extra: unknown;
    try {
      extra = await fn();
    } catch (e) {
      opts?.onError?.();
      setErr(problemMessage(e));
      await refresh();
      return { ok: false, published: false };
    }
    const okText = typeof extra === "string" && extra ? extra : ok;
    if (opts?.publish === false || !menuId) {
      setMsg(okText);
      await refresh();
      return { ok: true, published: false };
    }
    const wasPublished = detail.data?.menu.isPublished ?? false;
    let publishWarnings: string[] = [];
    try {
      const publishedMenu = await catalogApi.publishMenu(menuId);
      publishWarnings = publishedMenu.warnings ?? [];
    } catch (e) {
      setErr(`${okText} ${publishFailureMessage(e, wasPublished)}`);
      await refresh();
      return { ok: true, published: false };
    }
    let note = opts?.noLiveClaim ? okText : `${okText} Customers see it now.`;
    if (opts?.publishAffected) {
      const outcome = await publishAffectedMenus({ excludeMenuId: menuId });
      if (outcome.published.length > 0) note += ` Also updated live: ${outcome.published.join(", ")}.`;
      for (const f of outcome.failed) {
        note += ` “${f.name}” could not go live: ${publishFailureMessage(f.error, f.wasPublished)}`;
      }
      for (const warning of outcome.warnings)
        if (!publishWarnings.includes(warning)) publishWarnings.push(warning);
    }
    // D-146B: publish warnings (e.g. a food priced at 0 going live free)
    // must reach the owner, not vanish.
    for (const warning of publishWarnings) note += ` Please check: ${warning}`;
    setMsg(note);
    await refresh();
    return { ok: true, published: true };
  };

  if (menus.isLoading || defaultMenu.isLoading) return <SkeletonPage />;

  const menuList = menus.data ?? [];
  const selectedMenu = menuList.find((m) => m.id === menuId);
  const archived = isArchivedMenu(detail.data?.menu.status ?? selectedMenu?.status);
  const isPrimaryMenu = !!menuId && primaryPublishedMenuId(menuList) === menuId;
  return (
    <div>
      <PageHeader
        title="Your menu"
        subtitle="This is what customers see. Changes go live straight away — there is nothing to publish."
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
                  <Button size="sm" variant="outline" onClick={() => setUnpublishConfirm(true)}>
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
                  <Button size="sm" onClick={() => void run(async () => undefined, "Your menu is live.")}>
                    Put live now
                  </Button>
                ) : null}
              </span>
            )
          ) : undefined
        }
      />
      <PlanMenuNote />
      {menuList.length > 1 ? (
        <div className="mb-4 max-w-xs">
          <label htmlFor="menuPick" className="mb-1 block text-sm font-medium">
            Which menu are you changing?
          </label>
          <Select id="menuPick" value={menuId ?? ""} onChange={(e) => setSelectedId(e.target.value)}>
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
          onSelectMenu={setSelectedId}
          onArchiveMenu={() => setArchiveConfirm(true)}
        />
      ) : null}
      <ConfirmDialog
        open={unpublishConfirm}
        title="Take this menu offline?"
        body="Customers will stop seeing this menu. Nothing is deleted — you can put it live again any time with “Put live now”. Making a change here will also put it back live."
        confirmLabel="Yes, take it offline"
        onClose={() => setUnpublishConfirm(false)}
        onConfirm={() => {
          setUnpublishConfirm(false);
          if (menuId)
            void run(
              async () => {
                await catalogApi.unpublishMenu(menuId);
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
                await catalogApi.archiveMenu(menuId);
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
    onError?: () => void;
    /** Product-level edit: also republish other live menus it touched. */
    publishAffected?: boolean;
    /** The change is saved/published but must not claim customers see it
     *  (e.g. a copied or hidden food that is not selling yet). */
    noLiveClaim?: boolean;
  },
) => Promise<RunResult>;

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
  onSelectMenu,
  onArchiveMenu,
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
  onSelectMenu: (id: string | null) => void;
  onArchiveMenu: () => void;
}) {
  const queryClient = useQueryClient();
  const [addFoodGroup, setAddFoodGroup] = useState<string | null | undefined>(undefined); // undefined = closed
  const [addGroupOpen, setAddGroupOpen] = useState(false);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [branchEditOpen, setBranchEditOpen] = useState(false);
  const [branchViewId, setBranchViewId] = useState<string | null>(null); // null = shared menu
  const [search, setSearch] = useState("");
  const [bulkOpen, setBulkOpen] = useState(false);
  const [selectedItems, setSelectedItems] = useState<string[]>([]);
  const [bulkPrice, setBulkPrice] = useState("");
  const [bulkScope, setBulkScope] = useState<"usual" | "menu">("usual");
  const [bulkError, setBulkError] = useState<string | null>(null);
  const products = useQuery({
    queryKey: ["catalog", "products", "all"],
    queryFn: () => catalogApi.listAllProducts(),
  });
  const productById = useMemo(() => {
    const map = new Map<string, ProductDto>();
    for (const p of products.data ?? []) map.set(p.id, p);
    return map;
  }, [products.data]);
  // Foods priced only by their sizes have no resolved price; fetch those
  // products' details so the row can say "from Rs X" instead of "Add price".
  const variantOnlyIds = useMemo(
    () => [...new Set(detail.items.filter((i) => i.resolvedPrice == null).map((i) => i.productId))],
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
    variantQueries.forEach((q, idx) => {
      const active = (q.data?.variants ?? []).filter((v) => v.isActive);
      const productId = variantOnlyIds[idx];
      if (productId && active.length > 0) map.set(productId, Math.min(...active.map((v) => v.price)));
    });
    return map;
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
    const plan = planMove(itemsOf(item.sectionId ?? null), item.id, dir);
    if (!plan) return;
    // Move on screen first; renumbering the whole group also heals menus
    // where every food was saved with the same order number.
    for (const u of plan.updates) patchItemOptimistic(u.id, { displayOrder: u.displayOrder });
    const byId = new Map(detail.items.map((i) => [i.id, i]));
    void run(
      async () => {
        for (const u of plan.updates) {
          const target = byId.get(u.id);
          if (target) await catalogApi.updateItem(menuId, u.id, itemBody(target, { displayOrder: u.displayOrder }));
        }
      },
      "Order changed.",
    );
  };

  const toggleSelling = (item: MenuItemDto) => {
    patchItemOptimistic(item.id, { isAvailable: !item.isAvailable });
    void run(
      () => catalogApi.updateItem(menuId, item.id, itemBody(item, { isAvailable: !item.isAvailable })),
      item.isAvailable ? `${item.productName} is finished for today.` : `${item.productName} is selling again.`,
    );
  };

  const createGroup = (name: string) =>
    run(
      () =>
        catalogApi.createSection(menuId, {
          name: name.trim(),
          nameUrdu: null,
          displayOrder: nextDisplayOrder(detail.sections),
        }),
      `Group “${name.trim()}” added. Now add foods to it.`,
    );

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
                      checked={detail.branchIds.includes(b.id)}
                      onChange={(e) => {
                        const next = e.target.checked
                          ? [...detail.branchIds, b.id]
                          : detail.branchIds.filter((x) => x !== b.id);
                        void run(() => catalogApi.setMenuBranches(menuId, next), "Branches saved.");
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
          canManage={canManage}
          run={run}
        />
      ) : null}
      {branchViewId === null && canManage ? (
        <div className="mb-5 flex flex-wrap gap-3">
          <Button size="lg" onClick={() => setAddFoodGroup(sectionsSorted.find((sec) => sec.isActive)?.id ?? null)}>
            <Plus className="h-5 w-5" aria-hidden /> Add food
          </Button>
          <Button size="lg" variant="outline" onClick={() => setAddGroupOpen((v) => !v)}>
            <Plus className="h-5 w-5" aria-hidden /> Add group
          </Button>
        </div>
      ) : null}

      {branchViewId === null && canManage && addGroupOpen ? (
        <AddGroupPanel
          existingNames={sectionsSorted.map((s) => s.name)}
          onCreate={(name) => {
            setAddGroupOpen(false);
            void createGroup(name);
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
          onClose={() => setAddFoodGroup(undefined)}
        />
      ) : null}

      {branchViewId === null && detail.items.length > 20 ? (
        <div className="relative mb-4">
          <Search className="absolute start-3 top-3 h-5 w-5 text-muted" aria-hidden />
          <Input
            aria-label="Find a food"
            placeholder="Find a food…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="ps-10"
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
        return (
          <section key={section.id} className="mb-6" aria-label={section.name}>
            <GroupHeader section={section} sections={sectionsSorted} menuId={menuId} canManage={canManage} run={run} />
            <ul className="space-y-2">
              {items.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  product={productById.get(item.productId)}
                  variantFrom={variantFromByProduct.get(item.productId)}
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
                        onDone={() => setEditingItemId(null)}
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
                      onClick={() => setAddFoodGroup(section.id)}
                    >
                      Add a food to {section.name}
                    </button>
                  </>
                ) : null}
              </p>
            ) : null}
          </section>
        );
      }) : null}

      {branchViewId === null && visibleItemsOf(null).length > 0 ? (
        <section className="mb-6" aria-label="Other foods">
          <h2 className="mb-2 text-lg font-semibold">Other foods</h2>
          <ul className="space-y-2">
            {visibleItemsOf(null).map((item) => (
              <ItemRow
                key={item.id}
                item={item}
                product={productById.get(item.productId)}
                variantFrom={variantFromByProduct.get(item.productId)}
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
                      onDone={() => setEditingItemId(null)}
                    />
                  ) : null
                }
                run={run}
                menuId={menuId}
                patchItemOptimistic={patchItemOptimistic}
              />
            ))}
          </ul>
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
          <summary className="min-h-touch cursor-pointer font-semibold">Change many foods at once</summary>
          <p className="mb-3 mt-2 text-sm text-muted">
            Tick foods above, then choose. Ticked: {selectedItems.length}
          </p>
          {bulkError ? (
            <div className="mb-3">
              <ErrorState message={bulkError} />
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              disabled={selectedItems.length === 0}
              onClick={() =>
                void run(async () => {
                  let changed = 0;
                  for (const ids of chunk(selectedItems)) {
                    const r = await catalogApi.bulkAvailability({
                      menuId,
                      menuItemIds: ids,
                      target: 0,
                      isAvailable: false,
                      branchId: null,
                    });
                    changed += r.changed;
                  }
                  return `${changed} ticked food${changed === 1 ? " is" : "s are"} finished for today.`;
                }, "Ticked foods are finished for today.").then((r) => {
                  if (r.ok) setSelectedItems([]);
                })
              }
            >
              Mark finished today
            </Button>
            <Button
              variant="outline"
              disabled={selectedItems.length === 0}
              onClick={() =>
                void run(async () => {
                  let changed = 0;
                  for (const ids of chunk(selectedItems)) {
                    const r = await catalogApi.bulkAvailability({
                      menuId,
                      menuItemIds: ids,
                      target: 0,
                      isAvailable: true,
                      branchId: null,
                    });
                    changed += r.changed;
                  }
                  return `${changed} ticked food${changed === 1 ? " is" : "s are"} selling again.`;
                }, "Ticked foods are selling again.").then((r) => {
                  if (r.ok) setSelectedItems([]);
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
                aria-label="Add or take away rupees"
                type="number"
                inputMode="decimal"
                placeholder="+/- Rs"
                value={bulkPrice}
                onChange={(e) => setBulkPrice(e.target.value)}
                className="max-w-[140px]"
              />
              <Button
                variant="outline"
                disabled={selectedItems.length === 0 || bulkPrice.trim() === ""}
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
                  void run(
                    async () => {
                      let changed = 0;
                      let otherMenus = 0;
                      for (const batch of plan.batches) {
                        const r = await catalogApi.bulkPrices({ menuId, branchId: null, ...batch });
                        changed += r.changed;
                        otherMenus += (r.changes ?? []).reduce((n, c) => n + (c.otherMenusBumped ?? 0), 0);
                      }
                      let note = `Prices changed for ${changed} food${changed === 1 ? "" : "s"} by ${delta > 0 ? "+" : ""}${pkr(delta)}.`;
                      if (bulkScope === "usual" && otherMenus > 0) note += ` Other menus showing these foods were updated too.`;
                      if (plan.shadowedCount > 0) {
                        note += ` ${plan.shadowedCount} ticked food${plan.shadowedCount === 1 ? " has" : "s have"} its own price on this menu, so what customers pay here did not change for ${plan.shadowedCount === 1 ? "it" : "them"}.`;
                      }
                      if (plan.skipped.length > 0) {
                        note += ` Not changed: ${plan.skipped.map((x) => `${x.name} (${x.reason})`).join("; ")}.`;
                      }
                      return note;
                    },
                    "Prices changed.",
                    { publishAffected: bulkScope === "usual" },
                  ).then((r) => {
                    if (r.ok) {
                      setSelectedItems([]);
                      setBulkPrice("");
                    }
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
  sections,
  menuId,
  canManage,
  run,
}: {
  section: MenuSectionDto;
  sections: MenuSectionDto[];
  menuId: string;
  canManage: boolean;
  run: RunFn;
}) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(section.name);
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2">
      {renaming ? (
        <>
          <Input aria-label="Group name" value={name} maxLength={CATALOG_LIMITS.sectionName} onChange={(e) => setName(e.target.value)} className="max-w-[240px]" autoFocus />
          <Button
            size="sm"
            disabled={!name.trim()}
            onClick={() => {
              setRenaming(false);
              void run(
                () =>
                  catalogApi.updateSection(menuId, section.id, {
                    name: name.trim(),
                    nameUrdu: section.nameUrdu ?? null,
                    displayOrder: section.displayOrder,
                    concurrencyStamp: section.concurrencyStamp ?? null,
                  }),
                "Group name saved.",
              );
            }}
          >
            Save name
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setRenaming(false)}>
            Go back
          </Button>
        </>
      ) : (
        <>
          <h2 className="text-lg font-semibold">{section.name}</h2>
          {!section.isActive ? <Badge tone="neutral">Hidden from customers</Badge> : null}
          {canManage ? (
            <>
              <Button size="sm" variant="ghost" aria-label={`Rename group ${section.name}`} onClick={() => { setName(section.name); setRenaming(true); }}>
                <Pencil className="h-4 w-4" aria-hidden /> Rename
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  void run(
                    () => catalogApi.toggleSection(menuId, section.id, !section.isActive),
                    section.isActive ? `Group “${section.name}” is hidden from customers.` : `Group “${section.name}” is showing again.`,
                  )
                }
              >
                {section.isActive ? "Hide group" : "Show group"}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Move group ${section.name} up`}
                onClick={() => {
                  const plan = planMove(sections, section.id, -1);
                  if (!plan) return;
                  const byId = new Map(sections.map((x) => [x.id, x]));
                  void run(async () => {
                    for (const u of plan.updates) {
                      const target = byId.get(u.id);
                      if (target)
                        await catalogApi.updateSection(menuId, u.id, {
                          name: target.name,
                          nameUrdu: target.nameUrdu ?? null,
                          displayOrder: u.displayOrder,
                          concurrencyStamp: target.concurrencyStamp ?? null,
                        });
                    }
                  }, "Group order changed.");
                }}
              >
                <ArrowUp className="h-4 w-4" aria-hidden />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Move group ${section.name} down`}
                onClick={() => {
                  const plan = planMove(sections, section.id, 1);
                  if (!plan) return;
                  const byId = new Map(sections.map((x) => [x.id, x]));
                  void run(async () => {
                    for (const u of plan.updates) {
                      const target = byId.get(u.id);
                      if (target)
                        await catalogApi.updateSection(menuId, u.id, {
                          name: target.name,
                          nameUrdu: target.nameUrdu ?? null,
                          displayOrder: u.displayOrder,
                          concurrencyStamp: target.concurrencyStamp ?? null,
                        });
                    }
                  }, "Group order changed.");
                }}
              >
                <ArrowDown className="h-4 w-4" aria-hidden />
              </Button>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}

function ItemRow({
  item,
  product,
  variantFrom,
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
  // This edits the price ON THIS MENU only. Empty means "use the usual
  // price" — it never silently creates or clears a different price leg.
  const savePrice = () => {
    const parsed = parseMoney(priceText, { allowEmpty: true, label: "price on this menu" });
    if ("error" in parsed) {
      setPriceError(parsed.error);
      return;
    }
    const value = parsed.value;
    if (value === 0 && !window.confirm(`${item.productName} will be free for customers on this menu. Is that right?`)) return;
    setPriceError(null);
    setPriceEditing(false);
    if (value === (item.price ?? null)) return;
    patchItemOptimistic(item.id, { price: value, resolvedPrice: value ?? product?.basePrice ?? null });
    void run(
      () => catalogApi.updateItem(menuId, item.id, itemBody(item, { price: value })),
      value == null
        ? `${item.productName} now uses its usual price${product?.basePrice != null ? ` (${pkr(product.basePrice)})` : ""} on this menu.`
        : `Price of ${item.productName} on this menu saved.`,
    );
  };
  return (
    <li className={`rounded-lg border border-line bg-surface px-3 py-2 ${finished ? "opacity-60" : ""}`}>
      <div className="flex flex-wrap items-center gap-2">
        {bulkOpen && canManage ? (
          <input
            type="checkbox"
            aria-label={`Tick ${item.productName} for changing many at once`}
            checked={bulkChecked}
            onChange={(e) => onBulkToggle(e.target.checked)}
            className="h-5 w-5"
          />
        ) : null}
        {product?.imageUrl ? (
          <img src={product.imageUrl} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" loading="lazy" width={48} height={48} />
        ) : (
          <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-lg font-bold text-brand-deep">
            {item.productName.trim().charAt(0).toUpperCase() || "?"}
          </span>
        )}
        <span className="min-w-0 flex-1 basis-32 break-words">
          <span className="font-medium">{item.productName}</span>{" "}
          {finished ? <Badge tone="warning">Finished today</Badge> : null}
          {!item.productIsActive ? <Badge tone="danger">Not selling anywhere</Badge> : null}
          {item.description ? (
            <span className="block text-sm font-normal text-muted">Menu wording: {item.description}</span>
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
            className="min-h-touch rounded-lg px-2 text-start font-semibold text-brand-deep underline decoration-dotted"
            onClick={() => {
              setPriceError(null);
              setPriceText(item.price == null ? "" : String(item.price));
              setPriceEditing(true);
            }}
          >
            {item.resolvedPrice != null
              ? pkr(item.resolvedPrice)
              : variantFrom != null
                ? `from ${pkr(variantFrom)}`
                : "Add price"}
            <span className="block text-xs font-normal text-muted">
              {item.resolvedPrice != null
                ? priceLegLabel(item.price, product?.basePrice)
                : variantFrom != null
                  ? "size prices"
                  : "no price yet"}
            </span>
          </button>
        ) : (
          <span className="font-semibold">
            {item.resolvedPrice != null ? pkr(item.resolvedPrice) : variantFrom != null ? `from ${pkr(variantFrom)}` : "No price"}
          </span>
        )}
        {canManage ? (
          <>
            <button
              type="button"
              role="switch"
              aria-checked={item.isAvailable}
              aria-label={`${item.productName}: ${item.isAvailable ? "selling" : "finished today"}. Tap to change.`}
              onClick={onToggleSelling}
              className="flex min-h-touch items-center gap-2 rounded-lg px-1"
            >
              <span className="text-sm font-medium">{item.isAvailable ? "Selling" : "Finished today"}</span>
              <span aria-hidden className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${item.isAvailable ? "bg-brand" : "bg-strong/50"}`}>
                <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${item.isAvailable ? "end-0.5" : "start-0.5"}`} />
              </span>
            </button>
            <Button size="sm" variant="ghost" aria-label={`Move ${item.productName} up`} onClick={() => onMove(-1)}>
              <ArrowUp className="h-4 w-4" aria-hidden />
            </Button>
            <Button size="sm" variant="ghost" aria-label={`Move ${item.productName} down`} onClick={() => onMove(1)}>
              <ArrowDown className="h-4 w-4" aria-hidden />
            </Button>
            <Button size="sm" variant="outline" aria-expanded={editing} onClick={onEditToggle}>
              <Pencil className="h-4 w-4" aria-hidden /> Edit
            </Button>
          </>
        ) : null}
      </div>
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
  onClose,
}: {
  menuId: string;
  detail: MenuDetail;
  sections: MenuSectionDto[];
  presetGroupId: string | null;
  existingProducts: ProductDto[];
  run: RunFn;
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
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [existingSearch, setExistingSearch] = useState("");
  // Remember what a failed multi-step save already created, so a retry
  // finishes the job instead of minting a duplicate group/food.
  const createdSectionId = useRef<string | null>(null);
  const createdProductId = useRef<string | null>(null);

  const nextOrderFor = (sectionId: string | null) =>
    nextDisplayOrder(detail.items.filter((i) => (i.sectionId ?? null) === sectionId));

  const save = async () => {
    if (!name.trim()) {
      setError("Please write the food's name.");
      return;
    }
    const nameProblem = lengthProblem(name, CATALOG_LIMITS.productName, "The food name");
    if (nameProblem) {
      setError(nameProblem);
      return;
    }
    const parsedPrice = parseMoney(price, { allowEmpty: true });
    if ("error" in parsedPrice) {
      setError(`${parsedPrice.error} Or leave it empty for now — but the menu cannot go live until this food has a price or sizes.`);
      return;
    }
    const priceValue = parsedPrice.value;
    if (newGroup !== null && !newGroup.trim()) {
      setError("Write the new group's name, or pick a group above.");
      return;
    }
    if (newGroup !== null) {
      const groupProblem = lengthProblem(newGroup, CATALOG_LIMITS.sectionName, "The group name");
      if (groupProblem) {
        setError(groupProblem);
        return;
      }
    }
    const descProblem = lengthProblem(description, CATALOG_LIMITS.description, "The description");
    const noteProblem = lengthProblem(kitchenNote, CATALOG_LIMITS.prepNotes, "The kitchen note");
    if (descProblem || noteProblem) {
      setError(descProblem ?? noteProblem);
      return;
    }
    if (priceValue === 0 && !window.confirm(`${name.trim()} will be free for customers. Is that right?`)) return;
    setError(null);
    setBusy(true);
    const result = await run(async () => {
      let sectionId = groupId;
      if (newGroup !== null) {
        if (!createdSectionId.current) {
          const created = await catalogApi.createSection(menuId, {
            name: newGroup.trim(),
            nameUrdu: null,
            displayOrder: nextDisplayOrder(detail.sections),
          });
          createdSectionId.current = created.id;
        }
        sectionId = createdSectionId.current;
      }
      if (!createdProductId.current) {
        const product = await catalogApi.createProduct({
          name: name.trim(),
          nameUrdu: null,
          description: description.trim() || null,
          descriptionUrdu: null,
          imageUrl: photo,
          basePrice: priceValue,
          currency: "PKR",
          prepNotes: kitchenNote.trim() || null,
        });
        createdProductId.current = product.id;
      } else {
        // Retry after a partial save: apply any corrections typed since.
        const existing = await catalogApi.getProductDetail(createdProductId.current);
        await catalogApi.updateProduct(createdProductId.current, {
          name: name.trim(),
          nameUrdu: existing.product.nameUrdu ?? null,
          description: description.trim() || null,
          descriptionUrdu: existing.product.descriptionUrdu ?? null,
          imageUrl: photo,
          basePrice: priceValue,
          currency: "PKR",
          prepNotes: kitchenNote.trim() || null,
          concurrencyStamp: existing.product.concurrencyStamp ?? null,
        });
      }
      await catalogApi.addItem(menuId, {
        productId: createdProductId.current,
        sectionId,
        price: null,
        description: null,
        descriptionUrdu: null,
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
        <ImageUpload id="addFoodPhoto" purpose="menu-item" value={photo} onChange={(url) => setPhoto(url)} />
      </div>
      <Field label="Food name" htmlFor="addFoodName">
        <Input id="addFoodName" maxLength={CATALOG_LIMITS.productName} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Chicken Burger" autoFocus />
      </Field>
      <Field label="Price (Rs)" htmlFor="addFoodPrice">
        <Input id="addFoodPrice" type="number" inputMode="decimal" min={0} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="e.g. 450" className="max-w-[200px]" />
      </Field>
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
          <Field label="About this food" htmlFor="addFoodDesc" optional>
            <Textarea maxLength={CATALOG_LIMITS.description} id="addFoodDesc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Crispy chicken, cheese and our special sauce" />
          </Field>
          <Field label="Note for the kitchen" htmlFor="addFoodNote" optional helper="Only your staff see this.">
            <Input maxLength={CATALOG_LIMITS.prepNotes} id="addFoodNote" value={kitchenNote} onChange={(e) => setKitchenNote(e.target.value)} placeholder="e.g. Always well done" />
          </Field>
          <p className="text-sm text-muted">Sizes and extras (like “Extra cheese +Rs 50”) can be added after saving — tap Edit on the food.</p>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button size="lg" disabled={busy} onClick={() => void save()}>
          {busy ? "Saving…" : "Save food"}
        </Button>
        <Button size="lg" variant="ghost" onClick={onClose}>
          Go back
        </Button>
      </div>

      {existingProducts.length > 0 ? (
        <details className="mt-5 border-t border-line pt-3">
          <summary className="min-h-touch cursor-pointer font-semibold">Already added a food before? Put it on this menu</summary>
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
                      <span className="text-sm text-muted">{prod.basePrice != null ? pkr(prod.basePrice) : ""}</span>
                      {!prod.isActive ? <Badge tone="danger" className="ms-2">Not selling anywhere</Badge> : null}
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
                              descriptionUrdu: null,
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
  onDone,
}: {
  item: MenuItemDto;
  detail: MenuDetail;
  menuId: string;
  sections: MenuSectionDto[];
  branches: BranchSummaryDto[];
  run: RunFn;
  onDone: () => void;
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
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const shownName = name ?? p?.name ?? item.productName;
  const shownPhoto = photo === undefined ? (p?.imageUrl ?? null) : photo;
  const shownMenuPrice = menuPrice ?? (item.price == null ? "" : String(item.price));
  const shownUsualPrice = usualPrice ?? (p?.basePrice == null ? "" : String(p.basePrice));
  const activeVariants = (productDetail.data?.variants ?? []).filter((v) => v.isActive);
  const variantFrom = activeVariants.length > 0 ? Math.min(...activeVariants.map((v) => v.price)) : null;
  const shownGroup = groupId === undefined ? (item.sectionId ?? null) : groupId;
  const shownWays = ways ?? {
    dineIn: item.dineIn,
    takeaway: item.takeaway,
    delivery: item.delivery,
    whatsAppOrdering: item.whatsAppOrdering,
  };

  const save = async () => {
    if (!shownName.trim()) {
      setError("Please write the food's name.");
      return;
    }
    if (productDetail.isError || !p) {
      setError("This food's details could not be loaded, so saving would lose your changes. Tap Try again below first.");
      return;
    }
    const parsedMenu = parseMoney(shownMenuPrice, { allowEmpty: true, label: "price on this menu" });
    if ("error" in parsedMenu) { setError(parsedMenu.error); return; }
    const parsedUsual = parseMoney(shownUsualPrice, { allowEmpty: true, label: "usual price" });
    if ("error" in parsedUsual) { setError(parsedUsual.error); return; }
    const nameProblem = lengthProblem(shownName, CATALOG_LIMITS.productName, "The food name");
    if (nameProblem) { setError(nameProblem); return; }
    const descProblem =
      lengthProblem(description ?? p.description ?? "", CATALOG_LIMITS.description, "The description") ??
      lengthProblem(placementDescription ?? item.description ?? "", CATALOG_LIMITS.placementDescription, "The wording on this menu") ??
      lengthProblem(kitchenNote ?? p.prepNotes ?? "", CATALOG_LIMITS.prepNotes, "The kitchen note");
    if (descProblem) { setError(descProblem); return; }
    if (
      (parsedMenu.value === 0 || (parsedMenu.value == null && parsedUsual.value === 0)) &&
      activeVariants.length === 0 &&
      !window.confirm(`${shownName.trim()} will be free for customers. Is that right?`)
    ) return;
    setError(null);
    setBusy(true);
    const groupChanged = shownGroup !== (item.sectionId ?? null);
    const result = await run(
      async () => {
        await catalogApi.updateProduct(item.productId, {
          name: shownName.trim(),
          nameUrdu: p.nameUrdu ?? null,
          description: (description ?? p.description ?? "").trim() || null,
          descriptionUrdu: p.descriptionUrdu ?? null,
          imageUrl: shownPhoto,
          basePrice: parsedUsual.value,
          currency: "PKR",
          prepNotes: (kitchenNote ?? p.prepNotes ?? "").trim() || null,
          concurrencyStamp: p.concurrencyStamp ?? null,
        });
        await catalogApi.updateItem(
          menuId,
          item.id,
          itemBody(item, {
            price: parsedMenu.value,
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
      { publishAffected: true },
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
        <ImageUpload id={`photo-${item.id}`} purpose="menu-item" value={shownPhoto} onChange={(url) => setPhoto(url)} />
      </div>
      <Field label="Food name" htmlFor={`name-${item.id}`}>
        <Input id={`name-${item.id}`} maxLength={CATALOG_LIMITS.productName} value={shownName} onChange={(e) => setName(e.target.value)} />
      </Field>
      <div className="flex flex-wrap gap-4">
        <Field label="Usual price (Rs)" htmlFor={`usual-price-${item.id}`} helper="Used on every menu, unless a menu has its own price.">
          <Input id={`usual-price-${item.id}`} type="number" inputMode="decimal" min={0} step="0.01" value={shownUsualPrice} onChange={(e) => setUsualPrice(e.target.value)} className="max-w-[180px]" />
        </Field>
        <Field label="Price on this menu only (Rs)" htmlFor={`price-${item.id}`} optional helper="Leave empty to use the usual price here.">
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
          <Field label="About this food" htmlFor={`desc-${item.id}`} optional>
            <Textarea
              maxLength={CATALOG_LIMITS.description}
              id={`desc-${item.id}`}
              value={description ?? p?.description ?? ""}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
          {item.description || placementDescription ? (
            <Field label="Wording on this menu only" htmlFor={`placement-desc-${item.id}`} optional helper="Customers see this wording on this menu instead of “About this food”. Clear it to use the usual wording.">
              <Textarea maxLength={CATALOG_LIMITS.placementDescription} id={`placement-desc-${item.id}`} value={placementDescription ?? item.description ?? ""} onChange={(e) => setPlacementDescription(e.target.value)} />
            </Field>
          ) : null}
          {variantFrom != null ? (
            <p className="mb-3 text-sm text-muted">This food has sizes from {pkr(variantFrom)} — customers pay the size price they pick.</p>
          ) : null}
          <Field label="Note for the kitchen" htmlFor={`note-${item.id}`} optional helper="Only your staff see this.">
            <Input maxLength={CATALOG_LIMITS.prepNotes} id={`note-${item.id}`} value={kitchenNote ?? p?.prepNotes ?? ""} onChange={(e) => setKitchenNote(e.target.value)} />
          </Field>
          <p className="mb-1 mt-3 font-medium">Customers can order this food:</p>
          <Switch checked={shownWays.dineIn} onChange={(v) => setWays({ ...shownWays, dineIn: v })} label="At a table (dine-in)" />
          <Switch checked={shownWays.takeaway} onChange={(v) => setWays({ ...shownWays, takeaway: v })} label="Takeaway" />
          <Switch checked={shownWays.delivery} onChange={(v) => setWays({ ...shownWays, delivery: v })} label="Home delivery" />
          <Switch checked={shownWays.whatsAppOrdering} onChange={(v) => setWays({ ...shownWays, whatsAppOrdering: v })} label="On WhatsApp" />
          <p className="mt-3 text-sm text-muted">
            Sizes and extras (like “Extra cheese +Rs 50”):{" "}
            <Link to={`/app/menu/products/${item.productId}`} className="font-semibold text-brand underline">
              set them up here
            </Link>
            .
          </p>
        </div>
      ) : null}

      {branches.length > 1 ? (
        <BranchOverrides item={item} detail={detail} menuId={menuId} branches={branches} run={run} hasSizes={activeVariants.length > 0} />
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        <Button size="lg" disabled={busy || productDetail.isLoading || productDetail.isError} onClick={() => void save()}>
          {busy ? "Saving…" : "Save food"}
        </Button>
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
              { publishAffected: true },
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
              { publishAffected: true, noLiveClaim: item.productIsActive },
            )
          }
        >
          {item.productIsActive ? "Stop selling everywhere" : "Start selling again"}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setRemoveConfirm(true)}>
          Take off this menu
        </Button>
        <ConfirmDialog
          open={removeConfirm}
          title={`Take ${item.productName} off this menu?`}
          body="Customers will stop seeing it on this menu straight away. The food itself is kept, so you can put it back later."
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
}: {
  item: MenuItemDto;
  detail: MenuDetail;
  menuId: string;
  branches: BranchSummaryDto[];
  run: RunFn;
  hasSizes: boolean;
}) {
  const overrides = useQuery({
    queryKey: ["catalog", "branch-overrides", menuId, item.id],
    queryFn: () => catalogApi.listBranchOverrides(menuId, item.id),
  });
  const [drafts, setDrafts] = useState<Record<string, { price: string; isAvailable: boolean }>>({});
  const [error, setError] = useState<string | null>(null);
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
    if (parsed.value === 0 && !window.confirm(`${item.productName} will be free at ${branch.name}. Is that right?`)) return;
    const shaped = buildOverridePayload(draft.price, draft.isAvailable);
    if ("error" in shaped) {
      setError(shaped.error);
      return;
    }
    setError(null);
    const existing = (overrides.data ?? []).find((o) => o.branchId === branch.id);
    void run(async () => {
      if (isRedundantOverride(shaped.payload)) {
        if (existing) await catalogApi.clearBranchOverride(menuId, item.id, branch.id);
      } else {
        await catalogApi.setBranchOverride(menuId, item.id, branch.id, shaped.payload);
      }
    }, `${item.productName} at ${branch.name} saved.`);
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
      <ul className="space-y-3">
        {branches.filter((branch) => menuShowsAt(branch.id)).map((branch) => {
          const draft = draftFor(branch.id);
          const existing = (overrides.data ?? []).find((o) => o.branchId === branch.id);
          return (
            <li key={branch.id} className="rounded-lg border border-line bg-surface p-3">
              <p className="mb-2 font-medium">
                {branch.name}
                {overrideDiffers(existing) ? <Badge tone="info" className="ms-2">Different here</Badge> : null}
              </p>
              <div className="flex flex-wrap items-end gap-3">
                <Field label={`Price at ${branch.name} (Rs)`} htmlFor={`branch-price-${branch.id}`} optional>
                  <Input
                    disabled={hasSizes}
                    id={`branch-price-${branch.id}`}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    value={draft.price}
                    placeholder={item.resolvedPrice == null ? "Same as above" : `Same (${pkr(item.resolvedPrice)})`}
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
                    label={draft.isAvailable ? `Selling at ${branch.name}` : `Finished today at ${branch.name}`}
                  />
                </div>
                <Button size="sm" onClick={() => saveBranch(branch)}>
                  Save for {branch.name}
                </Button>
              </div>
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
      <summary className="min-h-touch cursor-pointer font-semibold">More menu tools</summary>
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
                      nameUrdu: detail.menu.nameUrdu ?? null,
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
            maxLength={CATALOG_LIMITS.description}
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
                      nameUrdu: null,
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
          <Link to={`/app/menu/import?menuId=${menuId}`}>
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

function itemBody(item: MenuItemDto, patch: Partial<MenuItemDto>): Record<string, unknown> {
  const merged = { ...item, ...patch };
  return {
    sectionId: merged.sectionId ?? null,
    price: merged.price ?? null,
    description: merged.description ?? null,
    descriptionUrdu: merged.descriptionUrdu ?? null,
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
  canManage,
  run,
}: {
  detail: MenuDetail;
  menuId: string;
  branch: BranchSummaryDto;
  sections: MenuSectionDto[];
  productById: Map<string, ProductDto>;
  variantFromByProduct: Map<string, number>;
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
  const overrideOf = (itemId: string) => {
    const idx = detail.items.findIndex((i) => i.id === itemId);
    return (overrideQueries[idx]?.data ?? []).find((o) => o.branchId === branch.id);
  };
  const itemsOf = (sectionId: string | null) =>
    sortByDisplayOrder(detail.items.filter((i) => (i.sectionId ?? null) === sectionId));

  const setOverride = (item: MenuItemDto, price: number | null, isAvailable: boolean, ok: string) => {
    const existing = overrideOf(item.id);
    void run(async () => {
      if (isRedundantOverride({ price, isAvailable })) {
        if (existing) await catalogApi.clearBranchOverride(menuId, item.id, branch.id);
      } else {
        await catalogApi.setBranchOverride(menuId, item.id, branch.id, { price, isAvailable });
      }
    }, ok);
  };

  const setGroupSoldHere = (section: MenuSectionDto, sold: boolean) => {
    const groupItems = itemsOf(section.id);
    if (groupItems.length === 0) return;
    void run(async () => {
      if (sold) {
        // Only foods actually marked not-sold here need a write; clearing
        // a now-redundant override avoids "different here" noise rows.
        for (const item of groupItems) {
          const override = overrideOf(item.id);
          if (!override || override.isAvailable) continue;
          if (override.price == null) await catalogApi.clearBranchOverride(menuId, item.id, branch.id);
          else await catalogApi.setBranchOverride(menuId, item.id, branch.id, { price: override.price, isAvailable: true });
        }
        return `Everything in ${section.name} is sold at ${branch.name}.`;
      }
      const ids = groupItems.filter((i) => overrideOf(i.id)?.isAvailable !== false).map((i) => i.id);
      let changed = 0;
      for (const batch of chunk(ids)) {
        const r = await catalogApi.bulkAvailability({
          menuId,
          menuItemIds: batch,
          target: 5, // BulkAvailabilityTarget.BranchOverride
          isAvailable: false,
          branchId: branch.id,
        });
        changed += r.changed;
      }
      return `${section.name} is not sold at ${branch.name} (${changed} food${changed === 1 ? "" : "s"} changed).`;
    }, sold ? `Everything in ${section.name} is sold at ${branch.name}.` : `${section.name} is not sold at ${branch.name}.`);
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
          ? "Finished today at every branch"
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
          setOverride(item, value, soldHere, `${item.productName} at ${branch.name} is now ${pkr(value)}.`)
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
      {sections.map((section) => (
        <section key={section.id} className="mb-6" aria-label={`${section.name} at ${branch.name}`}>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-semibold">{section.name}</h3>
            {canManage && itemsOf(section.id).length > 0 ? (
              <>
                <Button size="sm" variant="ghost" onClick={() => setGroupSoldHere(section, true)}>
                  Sell all here
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setGroupSoldHere(section, false)}>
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
  branchPrice: number | null;
  different: boolean;
  canManage: boolean;
  onToggleSold: () => void;
  onSavePrice: (value: number) => void;
  onResetPrice: () => void;
}) {
  const [priceEditing, setPriceEditing] = useState(false);
  const [priceText, setPriceText] = useState("");
  const effectivePrice = branchPrice ?? item.resolvedPrice ?? null;
  return (
    <li className={`rounded-lg border border-line bg-surface px-3 py-2 ${soldHere && !sharedOff ? "" : "opacity-60"}`}>
      <div className="flex flex-wrap items-center gap-2">
        {product?.imageUrl ? (
          <img src={product.imageUrl} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" loading="lazy" width={48} height={48} />
        ) : (
          <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-lg font-bold text-brand-deep">
            {item.productName.trim().charAt(0).toUpperCase() || "?"}
          </span>
        )}
        <span className="min-w-0 flex-1 basis-32 break-words">
          <span className="font-medium">{item.productName}</span>{" "}
          {different ? <Badge tone="info">Different at this branch</Badge> : null}
          <span className="block text-sm text-muted">
            {variantFrom != null
              ? `Sizes from ${pkr(variantFrom)} — size prices are the same at every branch`
              : `Shared price: ${item.resolvedPrice != null ? pkr(item.resolvedPrice) : "no price"}${branchPrice != null ? ` · here: ${pkr(branchPrice)}` : ""}`}
            {sharedOff ? <span className="block font-medium text-warning">{sharedOff} — change that on the shared menu.</span> : null}
          </span>
        </span>
        {variantFrom != null ? (
          branchPrice != null && canManage ? (
            <span className="flex flex-wrap items-center gap-1 text-sm text-muted">
              A branch price ({pkr(branchPrice)}) is saved but does not change size prices.
              <Button size="sm" variant="ghost" onClick={onResetPrice}>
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
                if (parsed.value === 0 && !window.confirm(`${item.productName} will be free at ${branch.name}. Is that right?`)) return;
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
              aria-label={`Set a different price for ${item.productName} at ${branch.name}`}
              title="Tap to set a different price at this branch"
              className="min-h-touch rounded-lg px-2 font-semibold text-brand-deep underline decoration-dotted"
              onClick={() => {
                setPriceText(effectivePrice == null ? "" : String(effectivePrice));
                setPriceEditing(true);
              }}
            >
              {effectivePrice != null ? pkr(effectivePrice) : "Add price"}
            </button>
            {branchPrice != null ? (
              <Button size="sm" variant="ghost" onClick={onResetPrice}>
                Use shared price
              </Button>
            ) : null}
          </span>
        ) : (
          <span className="font-semibold">{effectivePrice != null ? pkr(effectivePrice) : "No price"}</span>
        )}
        {canManage ? (
          <button
            type="button"
            role="switch"
            disabled={sharedOff !== null}
            aria-checked={soldHere && !sharedOff}
            aria-label={`${item.productName} at ${branch.name}: ${sharedOff ?? (soldHere ? "sold here" : "not sold here")}. Tap to change.`}
            onClick={onToggleSold}
            className="flex min-h-touch items-center gap-2 rounded-lg px-1"
          >
            <span className="text-sm font-medium">{sharedOff ?? (soldHere ? "Sold here" : "Not sold here")}</span>
            <span aria-hidden className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${soldHere && !sharedOff ? "bg-brand" : "bg-strong/50"}`}>
              <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${soldHere && !sharedOff ? "end-0.5" : "start-0.5"}`} />
            </span>
          </button>
        ) : (
          <Badge tone={soldHere && !sharedOff ? "success" : "warning"}>{sharedOff ?? (soldHere ? "Sold here" : "Not sold here")}</Badge>
        )}
      </div>
    </li>
  );
}
