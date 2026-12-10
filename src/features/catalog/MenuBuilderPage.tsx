import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, CheckCircle2, ChevronDown, Copy, Pencil, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Badge, SkeletonPage, Switch } from "@/components/ui/misc";
import { ErrorState, Field, PageHeader, SuccessNote, ConfirmDialog, problemMessage } from "@/components/shared";
import { pkr } from "@/lib/format";
import { usePermissions } from "@/lib/auth/useSession";
import { storeApi, type BranchDto } from "@/features/store-admin/api";
import { ImageUpload } from "@/features/media/ImageUpload";
import { catalogApi, type MenuDetail, type MenuItemDto, type MenuSectionDto, type ProductDto } from "./api";
import {
  buildOverridePayload,
  isRedundantOverride,
  menuBranchLabel,
  nextDisplayOrder,
  planMove,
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
  const canManage = can("catalog.manage");
  const menus = useQuery({ queryKey: ["catalog", "menus"], queryFn: catalogApi.listMenus });
  const defaultMenu = useQuery({ queryKey: ["catalog", "menus", "default"], queryFn: catalogApi.getDefaultMenu });
  const branches = useQuery({ queryKey: ["store", "branches"], queryFn: storeApi.listBranches });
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

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["catalog"] });
  };

  /** Run a change, then put it live for customers immediately. */
  const run = async (fn: () => Promise<unknown>, ok: string, opts?: { publish?: boolean; onError?: () => void }) => {
    setErr(null);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      opts?.onError?.();
      setErr(problemMessage(e));
      await refresh();
      return;
    }
    if (opts?.publish !== false && menuId) {
      try {
        await catalogApi.publishMenu(menuId);
        setMsg(`${ok} Customers see it now.`);
      } catch {
        setMsg(`${ok} Saved, but it is not live for customers yet — tap “Put live now” below.`);
      }
    } else {
      setMsg(ok);
    }
    await refresh();
  };

  if (menus.isLoading || defaultMenu.isLoading) return <SkeletonPage />;

  const menuList = menus.data?.items ?? [];
  return (
    <div>
      <PageHeader
        title="Your menu"
        subtitle="This is what customers see. Changes go live straight away — there is nothing to publish."
        action={
          detail.data ? (
            detail.data.menu.isPublished && !detail.data.menu.hasUnpublishedChanges ? (
              <Badge tone="success">
                <CheckCircle2 className="h-4 w-4" aria-hidden /> Live for customers
              </Badge>
            ) : (
              <span className="flex items-center gap-2">
                <Badge tone="warning">Not live yet</Badge>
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
          canManage={canManage}
          branches={branches.data?.items ?? []}
          accessLoading={accessLoading}
          run={run}
          onSelectMenu={setSelectedId}
          onArchiveMenu={() => setArchiveConfirm(true)}
        />
      ) : null}
      <ConfirmDialog
        open={archiveConfirm}
        title="Close this menu for good?"
        body="Customers will not see this menu any more. Your other menus keep working."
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

type RunFn = (
  fn: () => Promise<unknown>,
  ok: string,
  opts?: { publish?: boolean; onError?: () => void },
) => Promise<void>;

function Builder({
  detail,
  menuId,
  canManage,
  branches,
  accessLoading,
  run,
  onSelectMenu,
  onArchiveMenu,
}: {
  detail: MenuDetail;
  menuId: string;
  canManage: boolean;
  branches: BranchDto[];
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
  const products = useQuery({
    queryKey: ["catalog", "products", "", 1],
    queryFn: () => catalogApi.listProducts("", 1),
  });
  const productById = useMemo(() => {
    const map = new Map<string, ProductDto>();
    for (const p of products.data?.items ?? []) map.set(p.id, p);
    return map;
  }, [products.data]);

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
      {/* Which branch is this menu for? Always stated, never implied. */}
      <div className="mb-4 rounded-xl border border-line bg-surface p-4">
        <p className="text-base">
          {branches.length > 1 && detail.branchIds.length === 0 ? (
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

      {branchViewId === null && !canManage && !accessLoading ? (
        <p className="mb-5 rounded-xl border border-line bg-surface p-4 text-muted">
          You can look at the menu here. Changing foods, prices or branches needs menu permission — ask the owner
          if something needs changing.
        </p>
      ) : null}
      {branchViewId !== null && branches.length > 1 ? (
        <BranchView
          detail={detail}
          menuId={menuId}
          branch={branches.find((b) => b.id === branchViewId) as BranchDto}
          sections={sectionsSorted}
          productById={productById}
          canManage={canManage}
          run={run}
        />
      ) : null}
      {branchViewId === null && canManage ? (
        <div className="mb-5 flex flex-wrap gap-3">
          <Button size="lg" onClick={() => setAddFoodGroup(sectionsSorted[0]?.id ?? null)}>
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
          existingProducts={(products.data?.items ?? []).filter(
            (p) => !detail.items.some((i) => i.productId === p.id),
          )}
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
            <GroupHeader section={section} menuId={menuId} canManage={canManage} run={run} />
            <ul className="space-y-2">
              {items.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  product={productById.get(item.productId)}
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
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              disabled={selectedItems.length === 0}
              onClick={() =>
                void run(
                  () =>
                    catalogApi.bulkAvailability({
                      menuId,
                      menuItemIds: selectedItems,
                      target: 0,
                      isAvailable: false,
                      branchId: null,
                    }),
                  "Ticked foods are finished for today.",
                ).then(() => setSelectedItems([]))
              }
            >
              Mark finished today
            </Button>
            <Button
              variant="outline"
              disabled={selectedItems.length === 0}
              onClick={() =>
                void run(
                  () =>
                    catalogApi.bulkAvailability({
                      menuId,
                      menuItemIds: selectedItems,
                      target: 0,
                      isAvailable: true,
                      branchId: null,
                    }),
                  "Ticked foods are selling again.",
                ).then(() => setSelectedItems([]))
              }
            >
              Mark selling
            </Button>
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
              disabled={selectedItems.length === 0 || bulkPrice === ""}
              onClick={() =>
                void run(
                  () =>
                    catalogApi.bulkPrices({
                      menuId,
                      menuItemIds: selectedItems,
                      target: 0,
                      mode: 0,
                      value: Number(bulkPrice),
                      branchId: null,
                    }),
                  "Prices changed.",
                ).then(() => setSelectedItems([]))
              }
            >
              Change prices by this amount
            </Button>
          </div>
        </details>
      ) : null}

      {branchViewId === null && canManage ? (
        <MenuTools
          detail={detail}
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
  menuId,
  canManage,
  run,
}: {
  section: MenuSectionDto;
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
          <Input aria-label="Group name" value={name} onChange={(e) => setName(e.target.value)} className="max-w-[240px]" autoFocus />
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
  const savePrice = () => {
    const value = priceText.trim() === "" ? null : Number(priceText);
    if (value !== null && (!Number.isFinite(value) || value < 0)) return;
    setPriceEditing(false);
    if (value === (item.price ?? null)) return;
    patchItemOptimistic(item.id, { price: value, resolvedPrice: value ?? product?.basePrice ?? null });
    void run(
      () => catalogApi.updateItem(menuId, item.id, itemBody(item, { price: value })),
      `Price of ${item.productName} saved.`,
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
        <span className="min-w-[130px] flex-1">
          <span className="font-medium">{item.productName}</span>{" "}
          {finished ? <Badge tone="warning">Finished today</Badge> : null}
          {!item.productIsActive ? <Badge tone="danger">Not selling anywhere</Badge> : null}
        </span>
        {priceEditing && canManage ? (
          <span className="flex items-center gap-1">
            <Input
              aria-label={`Price for ${item.productName} in rupees`}
              type="number"
              inputMode="decimal"
              min={0}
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
          </span>
        ) : canManage ? (
          <button
            type="button"
            aria-label={`Change price of ${item.productName}`}
            title="Tap to change the price"
            className="min-h-touch rounded-lg px-2 font-semibold text-brand-deep underline decoration-dotted"
            onClick={() => {
              setPriceText(item.resolvedPrice == null ? "" : String(item.resolvedPrice));
              setPriceEditing(true);
            }}
          >
            {item.resolvedPrice != null ? pkr(item.resolvedPrice) : "Add price"}
          </button>
        ) : (
          <span className="font-semibold">{item.resolvedPrice != null ? pkr(item.resolvedPrice) : "No price"}</span>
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

  const nextOrderFor = (sectionId: string | null) =>
    nextDisplayOrder(detail.items.filter((i) => (i.sectionId ?? null) === sectionId));

  const save = async () => {
    if (!name.trim()) {
      setError("Please write the food's name.");
      return;
    }
    const priceValue = price.trim() === "" ? null : Number(price);
    if (priceValue !== null && (!Number.isFinite(priceValue) || priceValue < 0)) {
      setError("Write the price as a number, like 450 — or leave it empty for now.");
      return;
    }
    if (newGroup !== null && !newGroup.trim()) {
      setError("Write the new group's name, or pick a group above.");
      return;
    }
    setError(null);
    setBusy(true);
    await run(async () => {
      let sectionId = groupId;
      if (newGroup !== null) {
        const created = await catalogApi.createSection(menuId, {
          name: newGroup.trim(),
          nameUrdu: null,
          displayOrder: nextDisplayOrder(detail.sections),
        });
        sectionId = created.id;
      }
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
      await catalogApi.addItem(menuId, {
        productId: product.id,
        sectionId,
        price: null,
        description: null,
        descriptionUrdu: null,
        displayOrder: sectionId === groupId && newGroup === null ? nextOrderFor(sectionId) : 0,
        isAvailable: true,
        dineIn: true,
        takeaway: true,
        whatsAppOrdering: true,
        delivery: true,
      });
    }, `${name.trim()} added to your menu.`);
    setBusy(false);
    onClose();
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
        <Input id="addFoodName" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Chicken Burger" autoFocus />
      </Field>
      <Field label="Price (Rs)" htmlFor="addFoodPrice">
        <Input id="addFoodPrice" type="number" inputMode="decimal" min={0} value={price} onChange={(e) => setPrice(e.target.value)} placeholder="e.g. 450" className="max-w-[200px]" />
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
            value={newGroup}
            onChange={(e) => setNewGroup(e.target.value)}
            placeholder="New group name, e.g. Breakfast"
            className="mt-2 max-w-[300px]"
            autoFocus
          />
        ) : null}
      </div>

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
            <Textarea id="addFoodDesc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Crispy chicken, cheese and our special sauce" />
          </Field>
          <Field label="Note for the kitchen" htmlFor="addFoodNote" optional helper="Only your staff see this.">
            <Input id="addFoodNote" value={kitchenNote} onChange={(e) => setKitchenNote(e.target.value)} placeholder="e.g. Always well done" />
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
          <ul className="mt-2 space-y-2">
            {existingProducts.slice(0, 20).map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
                <span>
                  {p.name} <span className="text-sm text-muted">{p.basePrice != null ? pkr(p.basePrice) : ""}</span>
                </span>
                <Button
                  size="sm"
                  onClick={() =>
                    void run(
                      () =>
                        catalogApi.addItem(menuId, {
                          productId: p.id,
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
                      `${p.name} added to your menu.`,
                    ).then(onClose)
                  }
                >
                  <Plus className="h-4 w-4" aria-hidden /> Add
                </Button>
              </li>
            ))}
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
  branches: BranchDto[];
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
  const [price, setPrice] = useState<string | null>(null);
  const [groupId, setGroupId] = useState<string | null | undefined>(undefined);
  const [description, setDescription] = useState<string | null>(null);
  const [kitchenNote, setKitchenNote] = useState<string | null>(null);
  const [ways, setWays] = useState<{ dineIn: boolean; takeaway: boolean; delivery: boolean; whatsAppOrdering: boolean } | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const shownName = name ?? p?.name ?? item.productName;
  const shownPhoto = photo === undefined ? (p?.imageUrl ?? null) : photo;
  const shownPrice = price ?? (item.resolvedPrice == null ? "" : String(item.resolvedPrice));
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
    const priceValue = shownPrice.trim() === "" ? null : Number(shownPrice);
    if (priceValue !== null && (!Number.isFinite(priceValue) || priceValue < 0)) {
      setError("Write the price as a number, like 450 — or leave it empty.");
      return;
    }
    setError(null);
    setBusy(true);
    const groupChanged = shownGroup !== (item.sectionId ?? null);
    await run(async () => {
      if (p) {
        await catalogApi.updateProduct(item.productId, {
          name: shownName.trim(),
          nameUrdu: p.nameUrdu ?? null,
          description: (description ?? p.description ?? "").trim() || null,
          descriptionUrdu: p.descriptionUrdu ?? null,
          imageUrl: shownPhoto,
          basePrice: p.basePrice ?? null,
          currency: "PKR",
          prepNotes: (kitchenNote ?? p.prepNotes ?? "").trim() || null,
        });
      }
      await catalogApi.updateItem(
        menuId,
        item.id,
        itemBody(item, {
          price: priceValue,
          sectionId: shownGroup,
          displayOrder: groupChanged
            ? nextDisplayOrder(detail.items.filter((i) => (i.sectionId ?? null) === shownGroup && i.id !== item.id))
            : item.displayOrder,
          ...shownWays,
        }),
      );
    }, `${shownName.trim()} saved.`);
    setBusy(false);
    onDone();
  };

  return (
    <div className="mt-3 border-t border-line pt-3">
      <h3 className="mb-3 font-semibold">Change {item.productName}</h3>
      {error ? (
        <div className="mb-3">
          <ErrorState message={error} />
        </div>
      ) : null}
      <div className="mb-4">
        <p className="mb-1 text-sm font-medium">Photo</p>
        <ImageUpload id={`photo-${item.id}`} purpose="menu-item" value={shownPhoto} onChange={(url) => setPhoto(url)} />
      </div>
      <Field label="Food name" htmlFor={`name-${item.id}`}>
        <Input id={`name-${item.id}`} value={shownName} onChange={(e) => setName(e.target.value)} />
      </Field>
      <div className="flex flex-wrap gap-4">
        <Field label="Price (Rs)" htmlFor={`price-${item.id}`}>
          <Input id={`price-${item.id}`} type="number" inputMode="decimal" min={0} value={shownPrice} onChange={(e) => setPrice(e.target.value)} className="max-w-[180px]" />
        </Field>
        <Field label="Group" htmlFor={`group-${item.id}`}>
          <Select id={`group-${item.id}`} value={shownGroup ?? ""} onChange={(e) => setGroupId(e.target.value || null)} className="max-w-[220px]">
            <option value="">No group</option>
            {sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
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
              id={`desc-${item.id}`}
              value={description ?? p?.description ?? ""}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
          <Field label="Note for the kitchen" htmlFor={`note-${item.id}`} optional helper="Only your staff see this.">
            <Input id={`note-${item.id}`} value={kitchenNote ?? p?.prepNotes ?? ""} onChange={(e) => setKitchenNote(e.target.value)} />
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
        <BranchOverrides item={item} detail={detail} menuId={menuId} branches={branches} run={run} />
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        <Button size="lg" disabled={busy || productDetail.isLoading} onClick={() => void save()}>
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
            void run(async () => {
              const copy = await catalogApi.copyProduct(item.productId);
              await catalogApi.activateProduct(copy.product.id).catch(() => undefined);
              await catalogApi.addItem(menuId, {
                productId: copy.product.id,
                sectionId: item.sectionId ?? null,
                price: item.price ?? null,
                description: null,
                descriptionUrdu: null,
                displayOrder: nextDisplayOrder(
                  detail.items.filter((i) => (i.sectionId ?? null) === (item.sectionId ?? null)),
                ),
                isAvailable: true,
                dineIn: item.dineIn,
                takeaway: item.takeaway,
                whatsAppOrdering: item.whatsAppOrdering,
                delivery: item.delivery,
              });
            }, `Copy of ${item.productName} added below it — tap Edit to change its name and price.`)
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
            )
          }
        >
          {item.productIsActive ? "Stop selling everywhere" : "Start selling again"}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() =>
            void run(() => catalogApi.removeItem(menuId, item.id), `${item.productName} taken off this menu.`).then(onDone)
          }
        >
          Take off this menu
        </Button>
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
}: {
  item: MenuItemDto;
  detail: MenuDetail;
  menuId: string;
  branches: BranchDto[];
  run: RunFn;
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

  const saveBranch = (branch: BranchDto) => {
    const draft = draftFor(branch.id);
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
      </p>
      {error ? (
        <div className="mb-3">
          <ErrorState message={error} />
        </div>
      ) : null}
      {overrides.isLoading ? <p className="text-sm text-muted">Loading branch prices…</p> : null}
      <ul className="space-y-3">
        {branches.map((branch) => {
          const draft = draftFor(branch.id);
          const existing = (overrides.data ?? []).find((o) => o.branchId === branch.id);
          return (
            <li key={branch.id} className="rounded-lg border border-line bg-surface p-3">
              <p className="mb-2 font-medium">
                {branch.name}
                {existing ? <Badge tone="info" className="ms-2">Different here</Badge> : null}
                {!menuShowsAt(branch.id) ? (
                  <span className="ms-2 text-sm font-normal text-muted">(this menu does not show at this branch)</span>
                ) : null}
              </p>
              <div className="flex flex-wrap items-end gap-3">
                <Field label={`Price at ${branch.name} (Rs)`} htmlFor={`branch-price-${branch.id}`} optional>
                  <Input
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
  menuId,
  run,
  onSelectMenu,
  onArchiveMenu,
}: {
  detail: MenuDetail;
  menuId: string;
  run: RunFn;
  onSelectMenu: (id: string | null) => void;
  onArchiveMenu: () => void;
}) {
  const [menuName, setMenuName] = useState<string | null>(null);
  const [newMenuName, setNewMenuName] = useState("");
  return (
    <details className="rounded-xl border border-line bg-surface p-4">
      <summary className="min-h-touch cursor-pointer font-semibold">More menu tools</summary>
      <div className="mt-3 space-y-5">
        <div>
          <p className="mb-2 font-medium">Menu name</p>
          <div className="flex flex-wrap gap-2">
            <Input
              aria-label="Menu name"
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
                      description: detail.menu.description ?? null,
                      displayOrder: detail.menu.displayOrder,
                    }),
                  "Menu name saved.",
                )
              }
            >
              Save name
            </Button>
          </div>
        </div>
        <div>
          <p className="mb-2 font-medium">Another menu (for example, a breakfast menu)</p>
          <div className="flex flex-wrap gap-2">
            <Input
              aria-label="New menu name"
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
                      displayOrder: 0,
                    });
                    setNewMenuName("");
                    onSelectMenu(created.id);
                  },
                  "New menu started. Add groups and foods to it.",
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
                  "Menu copied. You are now looking at the copy.",
                  { publish: false },
                )
              }
            >
              <Copy className="h-4 w-4" aria-hidden /> Copy this menu
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/app/menu/import">
            <Button variant="outline">Bring in a list from a file</Button>
          </Link>
          <Link to="/app/menu/products">
            <Button variant="outline">All foods</Button>
          </Link>
          <Button variant="ghost" onClick={onArchiveMenu}>
            Close this menu for good
          </Button>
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
    descriptionUrdu: null,
    displayOrder: merged.displayOrder,
    isAvailable: merged.isAvailable,
    dineIn: merged.dineIn,
    takeaway: merged.takeaway,
    whatsAppOrdering: merged.whatsAppOrdering,
    delivery: merged.delivery,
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
  canManage,
  run,
}: {
  detail: MenuDetail;
  menuId: string;
  branch: BranchDto;
  sections: MenuSectionDto[];
  productById: Map<string, ProductDto>;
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
    const ids = itemsOf(section.id).map((i) => i.id);
    if (ids.length === 0) return;
    void run(async () => {
      for (let i = 0; i < ids.length; i += 200) {
        await catalogApi.bulkAvailability({
          menuId,
          menuItemIds: ids.slice(i, i + 200),
          target: 5, // BulkAvailabilityTarget.BranchOverride
          isAvailable: sold,
          branchId: branch.id,
        });
      }
    }, sold ? `Everything in ${section.name} is sold at ${branch.name}.` : `${section.name} is not sold at ${branch.name}.`);
  };

  const renderRow = (item: MenuItemDto) => {
    const override = overrideOf(item.id);
    const soldHere = override?.isAvailable ?? true;
    const differentPrice = override?.price != null;
    const different = differentPrice || !soldHere;
    return (
      <BranchItemRow
        key={item.id}
        item={item}
        product={productById.get(item.productId)}
        branch={branch}
        soldHere={soldHere}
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
          <ul className="space-y-2">{itemsOf(section.id).map(renderRow)}</ul>
          {itemsOf(section.id).length === 0 ? <p className="text-sm text-muted">Nothing in this group yet.</p> : null}
        </section>
      ))}
      {itemsOf(null).length > 0 ? (
        <section className="mb-6" aria-label={`Other foods at ${branch.name}`}>
          <h3 className="mb-2 text-lg font-semibold">Other foods</h3>
          <ul className="space-y-2">{itemsOf(null).map(renderRow)}</ul>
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
  branchPrice,
  different,
  canManage,
  onToggleSold,
  onSavePrice,
  onResetPrice,
}: {
  item: MenuItemDto;
  product?: ProductDto;
  branch: BranchDto;
  soldHere: boolean;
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
    <li className={`rounded-lg border border-line bg-surface px-3 py-2 ${soldHere ? "" : "opacity-60"}`}>
      <div className="flex flex-wrap items-center gap-2">
        {product?.imageUrl ? (
          <img src={product.imageUrl} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" loading="lazy" width={48} height={48} />
        ) : (
          <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-lg font-bold text-brand-deep">
            {item.productName.trim().charAt(0).toUpperCase() || "?"}
          </span>
        )}
        <span className="min-w-[130px] flex-1">
          <span className="font-medium">{item.productName}</span>{" "}
          {different ? <Badge tone="info">Different at this branch</Badge> : null}
          <span className="block text-sm text-muted">
            Shared price: {item.resolvedPrice != null ? pkr(item.resolvedPrice) : "no price"}
            {branchPrice != null ? ` · here: ${pkr(branchPrice)}` : ""}
          </span>
        </span>
        {priceEditing && canManage ? (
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
              disabled={priceText.trim() === "" || !(Number(priceText) >= 0)}
              onClick={() => {
                setPriceEditing(false);
                onSavePrice(Number(priceText));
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
            aria-checked={soldHere}
            aria-label={`${item.productName} at ${branch.name}: ${soldHere ? "sold here" : "not sold here"}. Tap to change.`}
            onClick={onToggleSold}
            className="flex min-h-touch items-center gap-2 rounded-lg px-1"
          >
            <span className="text-sm font-medium">{soldHere ? "Sold here" : "Not sold here"}</span>
            <span aria-hidden className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${soldHere ? "bg-brand" : "bg-strong/50"}`}>
              <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${soldHere ? "end-0.5" : "start-0.5"}`} />
            </span>
          </button>
        ) : (
          <Badge tone={soldHere ? "success" : "warning"}>{soldHere ? "Sold here" : "Not sold here"}</Badge>
        )}
      </div>
    </li>
  );
}
