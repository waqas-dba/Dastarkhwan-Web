import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/messages/messages";
import { workflowMessages } from "@/lib/messages/workflows";
import { PERM } from "@/lib/permissions";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, ChevronDown, ChevronUp, Download, LayoutGrid, List, MapPin, Pencil, Plus, Search, Soup, Table2, Trash2, Upload } from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { SkeletonPage } from "@/components/ui/misc";
import { PageHeader, PreTabs, ErrorState, EmptyState, SuccessNote, ConfirmDialog, problemMessage, Pager, Alert, Field } from "@/components/shared";
import { Dialog } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/misc";
import { money } from "@/lib/format";
import { usePermissions } from "@/lib/auth/useSession";
import { catalogApi, productWriteBody, publishAffectedMenusForProduct, publishOutcomeNote, type MenuSectionDto, type ProductDto } from "./api";
import { buildReorderPayload, onePricePlan, sortByDisplayOrder } from "./menuLogic";
import { useTimers } from "@/lib/useTimers";
import { isArchivedMenu, primaryPublishedMenuId } from "./menuLogic";
import { useBranch } from "@/lib/branch/BranchContext";
import { isClosedBranchStatus } from "@/lib/branch/branchState";
import { PlanMenuNote, useDealsNotEntitled, useMenuPlanBlocked } from "./PlanMenuNote";
import { ContextPicker, invalidateCatalogAndStorefront, SeeAsCustomerLink, useZeroPriceConfirm } from "./catalogUi";
import { DealBadge, DealComponentsLine, DeleteProductDialog, DiscountBadge } from "./productForm";
import { extraChoiceNamesByProduct } from "./extraChoices";
import { BranchChangeFeedback, BranchPriceCell, BranchSellingCell, PriceBox, SellingCell, SizedPriceCell, isLargePriceJump, useBranchChange } from "./branchMenu";
import { mediaSrcSet, resolveMediaUrl } from "@/lib/mediaUrl";


/** "18 Feb" from an ISO yyyy-mm-dd seasonal date; plain fallback. */
function shortDate(iso?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
function seasonalLabel(sec: MenuSectionDto): string | null {
  const from = shortDate(sec.showFrom);
  const to = shortDate(sec.showTo);
  if (from && to) return `Show ${from} – ${to}`;
  if (from) return `Show from ${from}`;
  if (to) return `Show until ${to}`;
  return null;
}

export default function ProductsPage() {
  const t = useT(workflowMessages);
  const queryClient = useQueryClient();
  const { can, canTenant, canInBranch } = usePermissions();
  const navigate = useNavigate();
  // Backend catalog writes require catalog.manage; anything else
  // must not render actions the server would refuse.
  const planBlocked = useMenuPlanBlocked();
  // Writes pause without the plan's online-menu feature (D-146F); saving
  // a copy (export) is exempt server-side and stays available.
  const canManage = canTenant(PERM.catalogManage) && !planBlocked;
  // catalog.deals: adding/copying a deal pauses when the plan is known
  // to exclude deals; existing deals stay changeable.
  const dealsNotEntitled = useDealsNotEntitled();
  // Export is a read: the backend gates it on catalog.view at effective
  // scope (a branch-only grant passes), so view-only and branch staff
  // can save a copy too (manage alone does not pass that gate).
  const canExport = can(PERM.catalogView);
  // Search/filter/sort/page live in the URL (back-button safe, shareable);
  // the view choice is a device preference.
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get("search") ?? "");
  const [debouncedSearch, setDebouncedSearch] = useState(params.get("search") ?? "");
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const page = Math.max(1, Number(params.get("page") ?? 1) || 1);
  const statusFilter = params.get("status") ?? ""; // "" | "selling" | "off"
  const sort = params.get("sort") ?? "group";
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "page") next.delete("page");
    setParams(next, { replace: true });
  };
  const setPage = (next: number) => setParam("page", next > 1 ? String(next) : "");
  type ViewMode = "list" | "grid" | "table";
  const [view, setView] = useState<ViewMode>(() => {
    try {
      const raw = localStorage.getItem("dk.productsView.v2");
      return raw === "grid" || raw === "table" ? raw : "list";
    } catch {
      return "list";
    }
  });
  const chooseView = (next: ViewMode) => {
    setView(next);
    try {
      localStorage.setItem("dk.productsView.v2", next);
    } catch {
      /* preference only */
    }
  };
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [republishProductId, setRepublishProductId] = useState<string | null>(null);
  // Success note carried from Save & close in the food editor.
  const location = useLocation();
  const [msg, setMsg] = useState<string | null>(
    (location.state as { savedNote?: string } | null)?.savedNote ?? null,
  );
  const [err, setErr] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProductDto | null>(null);
  const products = useQuery({
    queryKey: ["catalog", "products", debouncedSearch, page, statusFilter, sort],
    queryFn: () =>
      catalogApi.listProducts(debouncedSearch, page, {
        isActive: statusFilter === "selling" ? true : statusFilter === "off" ? false : null,
        sort: sort === "group" ? undefined : sort,
      }),
    placeholderData: keepPreviousData,
  });
  const menus = useQuery({ queryKey: ["catalog", "menus", "all"], queryFn: catalogApi.listAllMenus });
  // Single-menu management (owner 2027-01-01, approved prototype):
  // ONE "Your menu" — no menu dropdown, no Menu tab, no menu name.
  // Under the layer the serving/default menu is opened automatically;
  // legacy extra menus stay in the database, their foods already list
  // here (shop-wide list), Add lands in the default menu and Put
  // live now publishes every menu with waiting changes. The only
  // selector is "Prices for": owner = All branches + every branch;
  // manager/staff = assigned branches only, never All, never an
  // unassigned branch; one assigned branch = plain chip, no choice.
  // Single-branch shop (whole-business access, one branch): no
  // selector and no Prices tab at all.
  const branchCtx = useBranch();
  const singleBranch = !branchCtx.isLoading && branchCtx.hasTenantWideAccess && branchCtx.branches.length === 1;
  const [lookingAtId, setLookingAtId] = useState<string | null>(params.get("branchId"));
  const multiBranch = branchCtx.branches.length > 1;
  const lookingAt = multiBranch
    ? (branchCtx.branches.find((b) => b.branchId === lookingAtId) ??
      (!branchCtx.hasTenantWideAccess ? branchCtx.branches[0] : undefined))
    : !branchCtx.hasTenantWideAccess && branchCtx.branches.length === 1
      ? branchCtx.branches[0]
      : undefined;
  const showPricesFor = multiBranch || (!!lookingAt && !branchCtx.hasTenantWideAccess);
  const pricesForChoice = multiBranch; // 2+ assigned/all = real dropdown; 1 assigned = chip
  const chooseBranch = (branchId: string) => {
    setLookingAtId(branchId || null);
    const next = new URLSearchParams(params);
    if (branchId) next.set("branchId", branchId);
    else next.delete("branchId");
    next.delete("menuId");
    setParams(next, { replace: true });
  };
  const branchChange = useBranchChange();
  const [addWarn, setAddWarn] = useState<string | null>(null);
  const menuList = menus.data ?? [];
  const effectiveMenuId =
    menuList.find((m) => m.isDefault && !isArchivedMenu(m.status))?.id ??
    menuList.find((m) => !isArchivedMenu(m.status))?.id ??
    menuList[0]?.id ??
    null;
  const waitingMenus = menuList.filter((m) => !isArchivedMenu(m.status) && m.hasUnpublishedChanges);
  // Truthful Live chip from the primary published menu (the one
  // customers are served first): clean = Live, published with
  // unpublished changes = Changes not live yet, none published =
  // Not live yet. Loading/error = no chip, never a guess.
  const primaryMenu = menuList.find((m) => m.id === primaryPublishedMenuId(menuList));
  const menuChip =
    menus.isLoading || menus.isError || !menus.data ? undefined : primaryMenu && !primaryMenu.hasUnpublishedChanges ? (
      <>
        <span aria-hidden className="h-2 w-2 rounded-full bg-success" />
        Live
      </>
    ) : primaryMenu ? (
      "Changes not live yet"
    ) : (
      "Not live yet"
    );
  // Extra-choices names under each food (reuse made visible). If this
  // read is refused, the count from the food list still shows.
  const modifierGroups = useQuery({
    queryKey: ["catalog", "modifier-groups"],
    queryFn: catalogApi.listModifierGroups,
    retry: false,
  });
  const extraNamesByProduct = extraChoiceNamesByProduct(modifierGroups.data ?? []);
  // Branch truth needs the selected menu's placements + every branch
  // exception on it (one call). Only in a branch view, 2+ branches.
  const menuDetail = useQuery({
    queryKey: ["catalog", "menu", effectiveMenuId],
    queryFn: () => catalogApi.getMenu(effectiveMenuId as string),
    enabled: !!effectiveMenuId,
  });
  const branchOverrides = useQuery({
    queryKey: ["catalog", "menu-branch-overrides", effectiveMenuId],
    queryFn: () => catalogApi.listMenuBranchOverrides(effectiveMenuId as string),
    enabled: !!lookingAt && !!effectiveMenuId,
  });
  const itemByProduct = new Map<string, NonNullable<typeof menuDetail.data>["items"][number]>();
  for (const item of menuDetail.data?.items ?? [])
    if (!itemByProduct.has(item.productId)) itemByProduct.set(item.productId, item);
  const overrideOf = (itemId: string) =>
    (branchOverrides.data ?? []).find((o) => o.menuItemId === itemId && o.branchId === lookingAt?.branchId);
  const menuShownHere =
    !menuDetail.data || menuDetail.data.branchIds.length === 0 ||
    (!!lookingAt && menuDetail.data.branchIds.includes(lookingAt.branchId));
  const canChangeBranch =
    !!lookingAt && canInBranch(PERM.catalogManage, lookingAt.branchId) && !planBlocked;
  const branchDimmed = (p: ProductDto) => {
    if (!lookingAt) return false;
    const item = itemByProduct.get(p.id);
    return !!item && overrideOf(item.id)?.isAvailable === false;
  };
  const branchStateFor = (p: ProductDto) => {
    if (!lookingAt || !effectiveMenuId) return null;
    const item = itemByProduct.get(p.id);
    if (menuDetail.isLoading || branchOverrides.isLoading)
      return { kind: "loading" as const };
    if (menuDetail.isError || branchOverrides.isError)
      return { kind: "error" as const };
    if (!item) return { kind: "not-on-menu" as const };
    return {
      kind: "ready" as const,
      props: {
        menuId: effectiveMenuId,
        item,
        product: p,
        branch: { id: lookingAt.branchId, name: lookingAt.name },
        override: overrideOf(item.id),
        canChange: canChangeBranch,
        ready: menuShownHere,
        change: branchChange,
      },
    };
  };
  /** Selling cell: branch truth in a branch view, shared truth in
   *  All branches / single branch. Cashier/no-permission = word only. */
  const sellingCellFor = (p: ProductDto) => {
    const branchState = branchStateFor(p);
    if (lookingAt && branchState?.kind === "ready")
      return <BranchSellingCell {...branchState.props} />;
    if (lookingAt && branchState?.kind === "loading")
      return <p className="text-sm text-muted" role="status">Loading {lookingAt.name}…</p>;
    if (lookingAt && branchState?.kind === "error")
      return (
        <p className="text-sm font-medium text-warning" role="alert">
          {lookingAt.name} could not be loaded.{" "}
          <button type="button" className="font-semibold underline" onClick={() => { void menuDetail.refetch(); void branchOverrides.refetch(); }}>
            Try again
          </button>
        </p>
      );
    return (
      <SellingCell
        checked={p.isActive}
        subject={p.name}
        canChange={canManage && !lookingAt}
        busy={branchChange.busy || busy}
        onToggle={() => toggleSharedSelling(p)}
      />
    );
  };
  /** Price cell: Price here in a branch view, shared Price in All
   *  branches; sized foods get the compact Sizes cell either way. */
  const priceCellFor = (p: ProductDto) => {
    const branchState = branchStateFor(p);
    if (lookingAt && branchState?.kind === "ready")
      return <BranchPriceCell {...branchState.props} />;
    const sized = !p.isDeal && (p.variantCount ?? 0) > 0;
    if (sized) {
      return (
        <SizedPriceCell
          fromPrice={p.variantFromPrice ?? null}
          currency={p.currency}
          sizeCount={p.variantCount}
          subject={p.name}
          to={lookingAt ? `/app/menu/branch-prices?branchId=${lookingAt.branchId}&menuId=${effectiveMenuId ?? ""}&q=${encodeURIComponent(p.name)}` : `/app/menu/products/${p.id}#sizes`}
          note={lookingAt && branchState?.kind === "not-on-menu" ? <span className="text-muted">Not showing yet</span> : undefined}
        />
      );
    }
    return (
      <PriceBox
        value={p.basePrice ?? null}
        currency={p.currency}
        label={lookingAt ? `Price for ${p.name}` : `Price for ${p.name} (all branches)`}
        canChange={canManage && !lookingAt}
        busy={branchChange.busy || busy}
        onCommit={(value) => commitSharedPrice(p, value)}
        note={
          lookingAt && branchState?.kind === "not-on-menu" ? (
            <span className="text-muted">Not showing yet</span>
          ) : lookingAt && branchState?.kind === "loading" ? (
            <span className="text-muted">Loading {lookingAt.name} price…</span>
          ) : lookingAt && branchState?.kind === "error" ? (
            <span className="text-warning">{lookingAt.name} price could not be loaded</span>
          ) : p.isDeal ? (
            <span className="text-muted">Deal price</span>
          ) : undefined
        }
      />
    );
  };

  // Grouped arrangement (owner 2027-01-01): foods under their group
  // headers in menu order; foods not on this menu last, named
  // plainly. Search/status filters hide empty groups; without a
  // filter, empty groups still show so Add food in group is there.
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const sections = sortByDisplayOrder(menuDetail.data?.sections ?? []);
  const allFoods = products.data?.items ?? [];
  const foodsBySection = new Map<string, ProductDto[]>();
  const notOnMenu: ProductDto[] = [];
  for (const p of allFoods) {
    const sectionId = itemByProduct.get(p.id)?.sectionId;
    if (sectionId && sections.some((sec) => sec.id === sectionId)) {
      const list = foodsBySection.get(sectionId) ?? [];
      list.push(p);
      foodsBySection.set(sectionId, list);
    } else {
      notOnMenu.push(p);
    }
  }
  if (sort === "group") {
    for (const list of foodsBySection.values())
      list.sort(
        (a, b) =>
          (itemByProduct.get(a.id)?.displayOrder ?? 0) - (itemByProduct.get(b.id)?.displayOrder ?? 0),
      );
  }
  const filtering = !!debouncedSearch || !!statusFilter;
  const groupsToShow = sections
    .map((sec) => ({ section: sec, foods: foodsBySection.get(sec.id) ?? [] }))
    .filter((g) => !filtering || g.foods.length > 0);
  const groupingKnown = !!menuDetail.data && !menuDetail.isError;

  // Order arrows (owner 2027-01-01): group + food up/down on the
  // arranged list. Contract: PUT reorder full permutation
  // (buildReorderPayload, same as MenuBuilder). Publish rule same
  // as MenuBuilder: an already-live menu republishes straight away;
  // a not-live menu stays draft until Put live now. Shared menu
  // structure, so tenant catalog.manage only (branch manager /
  // cashier see no arrows); disabled at ends and while searching,
  // filtering or sorted by name/price (order would be unclear).
  const schedule = useTimers();
  const moveEnabled = canManage && sort === "group" && !filtering;
  const selectedMenu = menuList.find((m) => m.id === effectiveMenuId);
  const refocusMove = (key: string, dir: -1 | 1) => {
    schedule(() => {
      const el =
        document.querySelector<HTMLElement>(`[data-move-btn="${key}:${dir}"]:not(:disabled)`) ??
        document.querySelector<HTMLElement>(`[data-move-btn="${key}:${-dir}"]:not(:disabled)`);
      el?.focus();
    }, 350);
  };
  const applyMove = (
    move: { kind: "section"; sectionId: string; dir: -1 | 1 } | { kind: "item"; itemId: string; dir: -1 | 1 },
    ok: string,
    focusKey: string,
  ) => {
    if (!effectiveMenuId || !menuDetail.data) return;
    const payload = buildReorderPayload(menuDetail.data, move);
    if (!payload) return;
    const menuId = effectiveMenuId;
    void branchChange
      .apply({
        write: async () => { await catalogApi.reorderMenu(menuId, payload); },
        ok,
        scope: selectedMenu?.isPublished
          ? { kind: "menu", menuId }
          : { kind: "none", note: "This menu is not live yet, so customers do not see this order — tap Put live now when you are ready." },
        undoWrite: async () => {
          const fresh = await catalogApi.getMenu(menuId);
          const back = buildReorderPayload(fresh, { ...move, dir: (move.dir * -1) as -1 | 1 });
          if (back) await catalogApi.reorderMenu(menuId, back);
        },
        undoOk: "Order is back how it was.",
      })
      .then(() => refocusMove(focusKey, move.dir));
  };
  const moveGroup = (sectionId: string, name: string, dir: -1 | 1) =>
    applyMove(
      { kind: "section", sectionId, dir },
      `Saved · ${name} group moved ${dir < 0 ? "up" : "down"}.`,
      `group:${sectionId}`,
    );
  const moveFood = (p: ProductDto, sectionName: string, dir: -1 | 1) => {
    const item = itemByProduct.get(p.id);
    if (!item) return;
    applyMove(
      { kind: "item", itemId: item.id, dir },
      `Saved · ${p.name} moved ${dir < 0 ? "up" : "down"} in ${sectionName}.`,
      `food:${p.id}`,
    );
  };

  const republish = async (productId: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const outcome = await publishAffectedMenusForProduct(productId);
      const note = publishOutcomeNote(outcome);
      if (outcome.failed.length > 0) {
        setErr(`${note} Until putting it live succeeds, customers can still order it.`);
      } else {
        setErr(null);
        setMsg(note);
        setRepublishProductId(null);
      }
      await invalidateCatalogAndStorefront(queryClient);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  // Shared Selling / Price (All branches + single branch): same
  // auto-live + Undo runner as branch changes. Price writes the ONE
  // price (food price everywhere, menu-only price cleared — the
  // MenuBuilder onePricePlan rule), then republishes.
  const { confirmZero, dialog: zeroPriceDialog } = useZeroPriceConfirm();
  const [sharedJump, setSharedJump] = useState<{ product: ProductDto; value: number } | null>(null);

  function toggleSharedSelling(p: ProductDto) {
    void branchChange.apply({
      write: async () => { await (p.isActive ? catalogApi.deactivateProduct(p.id) : catalogApi.activateProduct(p.id)); },
      ok: p.isActive
        ? `${p.name} is not selling now.`
        : `${p.name} is selling again.`,
      scope: { kind: "products", productIds: [p.id] },
      undoWrite: async () => { await (p.isActive ? catalogApi.activateProduct(p.id) : catalogApi.deactivateProduct(p.id)); },
      undoOk: `${p.name} is back how it was.`,
    });
  }

  async function writeSharedPrice(p: ProductDto, value: number | null) {
    const item = itemByProduct.get(p.id);
    const plan = onePricePlan({ menuPrice: item?.price, foodPrice: p.basePrice, typedPrice: value });
    await catalogApi.updateProduct(
      p.id,
      productWriteBody(p, {
        name: p.name,
        description: p.description ?? null,
        imageUrl: p.imageUrl ?? null,
        basePrice: plan.foodPrice,
        prepNotes: p.prepNotes ?? null,
        discountEnabled: !!p.discountEnabled,
        discountType: p.discountType ?? null,
        discountValue: p.discountValue ?? null,
      }),
    );
    if (item && item.price != null && effectiveMenuId) {
      await catalogApi.updateItem(effectiveMenuId, item.id, {
        sectionId: item.sectionId ?? null,
        price: plan.menuPrice,
        description: item.description ?? null,
        displayOrder: item.displayOrder,
        isAvailable: item.isAvailable,
        dineIn: item.dineIn,
        takeaway: item.takeaway,
        whatsAppOrdering: item.whatsAppOrdering,
        delivery: item.delivery,
        concurrencyStamp: item.concurrencyStamp ?? null,
      });
    }
  }

  function saveSharedPrice(p: ProductDto, value: number) {
    const oldPrice = p.basePrice ?? null;
    const oldItemPrice = itemByProduct.get(p.id)?.price ?? null;
    void branchChange.apply({
      write: () => writeSharedPrice(p, value),
      ok: `${p.name} is now ${money(value, p.currency)} at all branches.`,
      scope: { kind: "products", productIds: [p.id] },
      undoWrite: async () => {
        // Fresh stamps: the first write moved them.
        const detail = await catalogApi.getProductDetail(p.id);
        await writeSharedPrice({ ...p, concurrencyStamp: detail.product.concurrencyStamp }, oldPrice);
        const item = itemByProduct.get(p.id);
        if (item && oldItemPrice != null && effectiveMenuId) {
          const fresh = await catalogApi.getMenu(effectiveMenuId);
          const freshItem = fresh.items.find((i) => i.id === item.id);
          if (freshItem)
            await catalogApi.updateItem(effectiveMenuId, freshItem.id, {
              sectionId: freshItem.sectionId ?? null,
              price: oldItemPrice,
              description: freshItem.description ?? null,
              displayOrder: freshItem.displayOrder,
              isAvailable: freshItem.isAvailable,
              dineIn: freshItem.dineIn,
              takeaway: freshItem.takeaway,
              whatsAppOrdering: freshItem.whatsAppOrdering,
              delivery: freshItem.delivery,
              concurrencyStamp: freshItem.concurrencyStamp ?? null,
            });
        }
      },
      undoOk: `${p.name} price is back how it was.`,
    });
  }

  function commitSharedPrice(p: ProductDto, value: number) {
    if (value === (p.basePrice ?? null)) return;
    if (value === 0) {
      confirmZero(`${p.name} will be free for customers. Is that right?`, () => saveSharedPrice(p, 0));
      return;
    }
    if (isLargePriceJump(p.basePrice, value)) {
      setSharedJump({ product: p, value });
      return;
    }
    saveSharedPrice(p, value);
  }

  // Put live now (single menu): publish every menu with waiting
  // changes under the layer — the owner never picks a menu.
  const putLiveNow = async () => {
    if (busyRef.current || waitingMenus.length === 0) return;
    busyRef.current = true; setBusy(true); setErr(null);
    try {
      for (const m of waitingMenus) await catalogApi.publishMenu(m.id);
      setMsg("Your menu is live. Customers see it now.");
      await invalidateCatalogAndStorefront(queryClient);
    } catch (e) {
      setErr(`Could not put your menu live. ${problemMessage(e)}`);
    } finally { busyRef.current = false; setBusy(false); }
  };
  // Legacy narrowed menu: one plain fix, no menu/branch ticking UI.
  const showAtBranch = async () => {
    if (!effectiveMenuId || !lookingAt || !menuDetail.data || busyRef.current) return;
    busyRef.current = true; setBusy(true); setErr(null);
    try {
      await catalogApi.setMenuBranches(effectiveMenuId, [...menuDetail.data.branchIds, lookingAt.branchId], menuDetail.data.menu.concurrencyStamp ?? null);
      await catalogApi.publishMenu(effectiveMenuId);
      setMsg(`Your menu now shows at ${lookingAt.name}. Customers there see it now.`);
      await invalidateCatalogAndStorefront(queryClient);
    } catch (e) {
      setErr(`Could not show your menu at ${lookingAt.name}. ${problemMessage(e)}`);
    } finally { busyRef.current = false; setBusy(false); }
  };
  // Add group in the one menu (+ optional seasonal show dates, e.g.
  // Ramadan foods). A live menu republishes straight away.
  const [addGroupOpen, setAddGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [groupFrom, setGroupFrom] = useState("");
  const [groupTo, setGroupTo] = useState("");
  const [groupErr, setGroupErr] = useState<string | null>(null);
  const saveGroup = async () => {
    const name = groupName.trim();
    if (!name) { setGroupErr("Write the group name, like Burgers or Ramadan foods."); return; }
    if (groupFrom && groupTo && groupFrom > groupTo) { setGroupErr("The last show day is before the first. Check the dates."); return; }
    if (!effectiveMenuId || busyRef.current) return;
    busyRef.current = true; setBusy(true); setGroupErr(null);
    try {
      await catalogApi.createSection(effectiveMenuId, {
        name,
        displayOrder: sections.length,
        showFrom: groupFrom || null,
        showTo: groupTo || null,
      });
      if (selectedMenu?.isPublished) await catalogApi.publishMenu(effectiveMenuId);
      setAddGroupOpen(false); setGroupName(""); setGroupFrom(""); setGroupTo("");
      setMsg(`${name} group added. Add foods in it below.`);
      await invalidateCatalogAndStorefront(queryClient);
    } catch (e) {
      setGroupErr(`Could not add the group. ${problemMessage(e)}`);
    } finally { busyRef.current = false; setBusy(false); }
  };
  // Seasonal group dates + showing on/off (Ramadan foods card in the
  // prototype, as a group row action here — same one menu).
  const [seasonTarget, setSeasonTarget] = useState<MenuSectionDto | null>(null);
  const [seasonFrom, setSeasonFrom] = useState("");
  const [seasonTo, setSeasonTo] = useState("");
  const [seasonOn, setSeasonOn] = useState(true);
  const [seasonErr, setSeasonErr] = useState<string | null>(null);
  const openSeason = (sec: MenuSectionDto) => {
    setSeasonTarget(sec);
    setSeasonFrom(sec.showFrom?.slice(0, 10) ?? "");
    setSeasonTo(sec.showTo?.slice(0, 10) ?? "");
    setSeasonOn(sec.isActive);
    setSeasonErr(null);
  };
  const saveSeason = async () => {
    if (!seasonTarget || !effectiveMenuId || busyRef.current) return;
    if (seasonFrom && seasonTo && seasonFrom > seasonTo) { setSeasonErr("The last show day is before the first. Check the dates."); return; }
    busyRef.current = true; setBusy(true); setSeasonErr(null);
    try {
      await catalogApi.updateSection(effectiveMenuId, seasonTarget.id, {
        name: seasonTarget.name,
        displayOrder: seasonTarget.displayOrder,
        showFrom: seasonFrom || null,
        showTo: seasonTo || null,
        concurrencyStamp: seasonTarget.concurrencyStamp ?? null,
      });
      if (seasonOn !== seasonTarget.isActive)
        await catalogApi.toggleSection(effectiveMenuId, seasonTarget.id, seasonOn);
      if (selectedMenu?.isPublished) await catalogApi.publishMenu(effectiveMenuId);
      setSeasonTarget(null);
      setMsg(seasonOn ? `${seasonTarget.name} will show to customers${seasonFrom || seasonTo ? " on the dates you picked" : ""}.` : `${seasonTarget.name} is not showing to customers now.`);
      await invalidateCatalogAndStorefront(queryClient);
    } catch (e) {
      setSeasonErr(`Could not save. ${problemMessage(e)}`);
    } finally { busyRef.current = false; setBusy(false); }
  };

  const exportCsv = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setErr(null);
    try {
      const blob = await catalogApi.exportCsv(effectiveMenuId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "menu.csv";
      a.click();
      // Defer revoke so downloads are not cancelled in browsers that read asynchronously.
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMsg(
        "Menu copy saved. Deals and discounts are not in this file — bringing it back in makes plain foods at full price.",
      );
    } catch (e) {
      setErr(`Could not download the file. ${problemMessage(e)}`);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        compact
        title={t("catalog.menuTitle")}
        subtitle={
          showPricesFor
            ? "One shared menu for all branches. Pick a branch in Prices for to change only that branch — Selling here and Price here go live straight away. Ramadan or seasonal foods are a group with show dates, never a second menu."
            : "Your foods in their groups. Selling and Price changes go live straight away. Ramadan or seasonal foods are a group with show dates."
        }
        chip={menuChip}
        action={<SeeAsCustomerLink shortOnPhone size="tool" className="[&_svg]:max-sm:hidden" />}
      />
      {/* Exact order (owner 2027-01-01): title/Live/info/See as
          customer > Prices-for dropdown + status (this PreTabs row)
          > tabs (shell) > Add tools (below, in page body) > filters
          > groups. No menu dropdown anywhere. */}
      {showPricesFor || waitingMenus.length > 0 ? (
        <PreTabs>
          <div data-prices-for className="mb-2 flex min-w-0 flex-wrap items-center gap-2">
            {showPricesFor ? (
              <>
                <span className="text-sm font-semibold text-muted" aria-hidden>Prices for</span>
                {pricesForChoice ? (
                  <ContextPicker
                    className="max-sm:min-w-0 max-sm:flex-1 sm:w-auto sm:min-w-[10rem] sm:max-w-[17rem] sm:flex-none"
                    icon={MapPin}
                    ariaLabel="Prices for which branch?"
                    value={lookingAt?.branchId ?? ""}
                    disabled={branchCtx.isLoading || branchCtx.branches.length === 0}
                    onChange={chooseBranch}
                  >
                    {branchCtx.hasTenantWideAccess ? <option value="">All branches</option> : null}
                    {branchCtx.branches.map((b) => (
                      <option
                        key={b.branchId}
                        value={b.branchId}
                        disabled={isClosedBranchStatus(b.status)}
                        data-sub={isClosedBranchStatus(b.status) ? "Closed" : b.isMain ? "Main branch" : undefined}
                      >
                        {b.name}
                      </option>
                    ))}
                  </ContextPicker>
                ) : (
                  <span data-prices-for-chip role="status" className="inline-flex min-h-touch items-center gap-1.5 rounded-control border border-line bg-surface px-2.5 text-sm font-semibold text-ink lg:min-h-control">
                    <MapPin className="h-4 w-4 shrink-0 text-brand" aria-hidden />
                    {lookingAt?.name}
                  </span>
                )}
                <span className="inline-flex shrink-0 items-center rounded-control border border-brand/30 bg-brand-soft px-2.5 py-1 text-[12.5px] font-bold text-brand-deep">
                  {lookingAt ? `${lookingAt.name} only · changes live now` : "Shared menu · changes live now"}
                </span>
                <span className="text-[12.5px] font-medium text-muted">
                  {branchCtx.hasTenantWideAccess
                    ? "You manage: all branches"
                    : `${canChangeBranch ? "You manage" : "You can see"}: ${branchCtx.branches.map((b) => b.name).join(" + ")}`}
                </span>
              </>
            ) : null}
            {canManage && waitingMenus.length > 0 ? (
              <Button size="tool" disabled={busy} onClick={() => void putLiveNow()} className="ms-auto">
                {busy ? "Putting live…" : "Put live now"}
              </Button>
            ) : null}
          </div>
        </PreTabs>
      ) : null}
      {/* Add tools UNDER the tabs, above filters (exact order).
          Owner/whole-business only: branch manager and staff see no
          add/import tools (prototype role rules). */}
      {canManage ? (
        <div data-add-tools role="group" aria-label="Add to your menu" className="mb-2 flex min-w-0 flex-wrap items-center justify-end gap-1.5 max-sm:flex-nowrap [&>*]:max-sm:min-w-0 [&>*]:max-sm:flex-1 [&>*]:max-sm:basis-0 [&>*]:max-sm:justify-center">
          <Button variant="outline" size="tool" aria-label="Add group" onClick={() => { setGroupErr(null); setAddGroupOpen(true); }} className="px-2 text-[13.5px] lg:min-h-[36px]">
            <Plus className="h-4 w-4 shrink-0" aria-hidden />
            <span className="max-sm:hidden" aria-hidden>Add group</span>
            <span className="sm:hidden" aria-hidden>Group</span>
          </Button>
          <Link
            to={`/app/menu/products/new${effectiveMenuId ? `?menuId=${encodeURIComponent(effectiveMenuId)}` : ""}`}
            aria-label="Add food"
            onClick={(e) => {
              if (lookingAt) {
                e.preventDefault();
                setAddWarn(`/app/menu/products/new${effectiveMenuId ? `?menuId=${encodeURIComponent(effectiveMenuId)}` : ""}`);
              }
            }}
            className={buttonClasses({ size: "tool", className: "px-2 text-[13.5px] lg:min-h-[36px]" })}
          >
            <Plus className="h-4 w-4 shrink-0" aria-hidden />
            <span className="max-sm:hidden" aria-hidden>Add food</span>
            <span className="sm:hidden" aria-hidden>Food</span>
          </Link>
          {!dealsNotEntitled ? (
            <Link
              to={`/app/menu/products/new?deal=1${effectiveMenuId ? `&menuId=${encodeURIComponent(effectiveMenuId)}` : ""}`}
              aria-label="Add deal"
              onClick={(e) => {
                if (lookingAt) {
                  e.preventDefault();
                  setAddWarn(`/app/menu/products/new?deal=1${effectiveMenuId ? `&menuId=${encodeURIComponent(effectiveMenuId)}` : ""}`);
                }
              }}
              className={buttonClasses({ variant: "outline", size: "tool", className: "px-2 text-[13.5px] lg:min-h-[36px]" })}
            >
              <Plus className="h-4 w-4 shrink-0" aria-hidden />
              <span className="max-sm:hidden" aria-hidden>Add deal</span>
              <span className="sm:hidden" aria-hidden>Deal</span>
            </Link>
          ) : null}
          <Link
            to="/app/menu/import"
            aria-label="Import & export"
            className={buttonClasses({ variant: "ghost", size: "tool", className: "px-2 text-[13.5px] lg:min-h-[36px]" })}
          >
            <Upload className="h-4 w-4 shrink-0" aria-hidden />
            <span className="max-sm:hidden" aria-hidden>Import &amp; export</span>
            <span className="sm:hidden" aria-hidden>Import</span>
          </Link>
        </div>
      ) : canExport && (!canTenant(PERM.catalogManage) || planBlocked) && !singleBranch ? (
        <div data-add-tools className="mb-2 flex flex-wrap items-center gap-1.5">
          <Button variant="ghost" size="tool" disabled={busy || menus.isLoading} onClick={() => void exportCsv()}>
            <Download className="h-4 w-4 shrink-0" aria-hidden /> {t("catalog.saveMenuCopy")}
          </Button>
        </div>
      ) : null}
      <PlanMenuNote />
      {lookingAt && !menuShownHere ? (
        <p className="mb-2 flex flex-wrap items-center gap-2" role="note">
          <span className="text-sm font-medium text-warning">
            Your menu is not showing at {lookingAt.name} yet, so customers there do not see
            these foods.
          </span>
          {canManage ? (
            <Button size="tool" disabled={busy} onClick={() => void showAtBranch()}>
              Show at {lookingAt.name}
            </Button>
          ) : null}
        </p>
      ) : null}
      <BranchChangeFeedback change={branchChange} />
      {!canExport ? (
        <p className="mb-4 rounded-control bg-brand-soft/60 px-3 py-2 text-sm text-ink" role="note">
          {singleBranch
            ? "You can see these foods, but downloading the foods list needs permission to see the menu. Ask the shop owner if you need the file."
            : "You can see these foods, but saving a copy of the menu needs permission to see the menu. Ask the shop owner if you need a copy."}
        </p>
      ) : null}
      {/* Slim filters (owner 2026-12-31 compact prototype): no
          visible label row — aria-labels carry the names. One row
          on desktop/tablet (search flex, Show, Sort, View); phone
          390 search+view / show+sort; 320 search / show /
          sort+view. Heights 40px lg, 44px below. */}
      <div
        role="group"
        aria-label="Find foods"
        data-products-filters
        className="mb-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5 [grid-template-areas:'search_search'_'show_show'_'sort_view'] min-[360px]:[grid-template-areas:'search_view'_'show_sort'] min-[900px]:grid-cols-[minmax(150px,1fr)_auto_184px_auto] min-[900px]:[grid-template-areas:'search_show_sort_view']"
      >
        <div className="relative min-w-0 [grid-area:search]">
          <Search className="absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            id="productsSearch"
            aria-label="Find a food"
            placeholder="Find a food…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setParam("search", e.target.value.trim());
            }}
            className="dk-slim-control ps-10"
          />
        </div>
        <div
          role="group"
          aria-label="Show"
          className="flex overflow-hidden rounded-control border border-line bg-surface [grid-area:show] max-[899px]:grid max-[899px]:grid-flow-col max-[899px]:auto-cols-fr"
        >
          {[
            { value: "", label: "All foods" },
            { value: "selling", label: "Selling" },
            { value: "off", label: "Not selling" },
          ].map((chip, i) => (
            <button
              key={chip.value || "all"}
              type="button"
              aria-pressed={statusFilter === chip.value}
              onClick={() => setParam("status", chip.value)}
              className={`min-h-touch whitespace-nowrap px-0.5 text-xs font-semibold sm:px-2.5 sm:text-sm transition active:scale-95 lg:min-h-10 ${i > 0 ? "border-s border-line" : ""} ${
                statusFilter === chip.value ? "bg-brand font-bold text-on-brand" : "text-ink hover:bg-brand-soft"
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>
        <div className="min-w-0 [grid-area:sort]">
          <Select
            id="productsSort"
            aria-label="Sort foods"
            value={sort}
            onChange={(e) => setParam("sort", e.target.value === "group" ? "" : e.target.value)}
            className="w-full min-w-0"
          >
            <option value="group">Group order</option>
            <option value="name">Name A–Z</option>
            <option value="priceAsc">Price: low to high</option>
            <option value="priceDesc">Price: high to low</option>
          </Select>
        </div>
        <div
          role="group"
          aria-label="View"
          className="flex overflow-hidden rounded-control border border-line bg-surface [grid-area:view]"
        >
          {(
            [
              { value: "list" as const, label: "List view", Icon: List },
              { value: "grid" as const, label: "Picture view", Icon: LayoutGrid },
              { value: "table" as const, label: "Table view", Icon: Table2 },
            ]
          ).map(({ value, label, Icon }, i) => (
            <button
              key={value}
              type="button"
              aria-label={label}
              aria-pressed={view === value}
              onClick={() => chooseView(value)}
              className={`flex min-h-touch min-w-touch items-center justify-center transition active:scale-95 lg:min-h-10 lg:min-w-10 ${i > 0 ? "border-s border-line" : ""} ${
                view === value ? "bg-brand text-on-brand" : "text-ink hover:bg-brand-soft"
              }`}
            >
              <Icon className="h-5 w-5" aria-hidden />
            </button>
          ))}
        </div>
      </div>
      {menus.isError ? (
        <div className="mb-4">
          <ErrorState message="Your menu could not be loaded, so the Live state cannot be shown. Your foods below are still correct." onRetry={() => void menus.refetch()} />
        </div>
      ) : null}
      {!canManage && !canChangeBranch && !planBlocked ? (
        <Alert tone="info" className="mb-2">
          You can see this menu. Ask your manager to change price or selling.
        </Alert>
      ) : null}
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? (
        <div className="mb-4">
          <ErrorState message={err} />
          {republishProductId ? (
            <Button className="mt-2" disabled={busy} onClick={() => void republish(republishProductId)}>
              Put live now
            </Button>
          ) : null}
        </div>
      ) : null}
      {products.isLoading ? <SkeletonPage /> : null}
      {products.isError ? <ErrorState message={problemMessage(products.error)} onRetry={() => void products.refetch()} /> : null}
      {products.data && products.data.items.length === 0 && debouncedSearch ? (
        <EmptyState
          kind="filtered" title={`No food matches “${debouncedSearch}”`}
          body="Check the spelling, or clear the search to see all your foods."
          action={
            <Button
              variant="outline"
              onClick={() => {
                setSearch("");
                setDebouncedSearch("");
                setParam("search", "");
              }}
            >
              Clear search
            </Button>
          }
        />
      ) : null}
      {products.data && products.data.items.length === 0 && !debouncedSearch && !statusFilter ? (
        <EmptyState
          kind="first-run" title="No foods yet"
          body="Add your first food item — its name, group and price are enough to start."
          action={
            canManage ? (
              <Link to={`/app/menu/products/new${effectiveMenuId ? `?menuId=${encodeURIComponent(effectiveMenuId)}` : ""}`} className={buttonClasses()}>
                <Plus className="h-5 w-5" aria-hidden /> Add your first food
              </Link>
            ) : undefined
          }
        />
      ) : null}
      {products.data && products.data.items.length === 0 && !debouncedSearch && statusFilter ? (
        <EmptyState
          kind="filtered" title={statusFilter === "selling" ? "No foods are selling right now" : "No paused foods"}
          body={
            statusFilter === "selling"
              ? "Switch to All foods to see paused items and start selling them."
              : "Every food is currently selling."
          }
          action={
            <Button variant="outline" onClick={() => setParam("status", "")}>
              Show all foods
            </Button>
          }
        />
      ) : null}
      {(() => {
        const foods = products.data?.items ?? [];
        if (foods.length === 0 && !(view === "list" && groupingKnown && groupsToShow.length > 0)) return null;
        const sellingHeader = lookingAt ? "Selling here" : "Selling";
        const priceHeader = lookingAt ? "Price here" : multiBranch ? "Price · all branches" : "Price";
        const gridCls =
          "grid grid-cols-[minmax(0,1fr)_168px_200px_176px] items-center gap-x-3.5 px-3.5 max-lg:grid-cols-[minmax(0,1fr)_124px_140px_150px] max-lg:gap-x-2 max-md:grid-cols-2 max-md:gap-x-2.5 max-md:gap-y-6 max-md:px-3 max-md:[grid-template-areas:'food_food'_'sell_price'_'actions_actions']";
        // Order column (arrows) only for tenant managers on the
        // grouped list: 76px desktop (36+4+36), 92px tablet/phone
        // targets, phone order sits beside the food.
        const showOrder = view !== "grid" && groupingKnown;
        // Arrows responsive (prototype): 36px desktop, 40px tablet,
        // 44px phone stacked in one narrow column beside the food.
        const gridOrderCls =
          "grid grid-cols-[76px_minmax(0,1fr)_168px_200px_176px] items-center gap-x-3.5 px-3.5 max-lg:grid-cols-[84px_minmax(0,1fr)_124px_140px_150px] max-lg:gap-x-2 max-md:grid-cols-[44px_1fr_1fr] max-md:gap-x-2.5 max-md:gap-y-6 max-md:px-3 max-md:[grid-template-areas:'order_food_food'_'order_sell_price'_'order_actions_actions']";
        const orderBtnCls =
          "flex h-9 w-9 shrink-0 items-center justify-center rounded-control border border-line bg-surface text-brand transition hover:border-brand hover:bg-brand-soft disabled:cursor-not-allowed disabled:bg-warm disabled:text-muted disabled:opacity-40 max-lg:h-10 max-lg:w-10 max-md:h-11 max-md:w-11";
        const orderCell = (
          key: string,
          labelUp: string,
          labelDown: string,
          atStart: boolean,
          atEnd: boolean,
          onMove: (dir: -1 | 1) => void,
        ) => (
          <span data-order-cell className="flex w-[76px] shrink-0 items-center gap-1 [grid-area:order] max-lg:w-[84px] max-md:w-[44px] max-md:flex-col md:[grid-area:auto]">
            <button
              type="button"
              data-move-btn={`${key}:-1`}
              aria-label={labelUp}
              title={moveEnabled ? undefined : planBlocked ? "Order changes are paused while your plan is not active" : canManage ? "Pick Group order and clear the search/filter to move" : "Only the shop owner can change the order"}
              disabled={!moveEnabled || atStart || branchChange.busy}
              onClick={() => onMove(-1)}
              className={orderBtnCls}
            >
              <ChevronUp className="h-[18px] w-[18px]" aria-hidden />
            </button>
            <button
              type="button"
              data-move-btn={`${key}:1`}
              aria-label={labelDown}
              title={moveEnabled ? undefined : planBlocked ? "Order changes are paused while your plan is not active" : canManage ? "Pick Group order and clear the search/filter to move" : "Only the shop owner can change the order"}
              disabled={!moveEnabled || atEnd || branchChange.busy}
              onClick={() => onMove(1)}
              className={orderBtnCls}
            >
              <ChevronDown className="h-[18px] w-[18px]" aria-hidden />
            </button>
          </span>
        );
        const metaFor = (p: ProductDto) => {
          if (p.isDeal)
            return (
              <span className="flex min-h-[26px] items-center text-[13.5px] text-muted">
                <DealComponentsLine product={p} />
              </span>
            );
          const sizes = p.variantCount ?? 0;
          const extra = extraNamesByProduct.get(p.id);
          const groups = p.modifierGroupCount ?? 0;
          const parts: string[] = [];
          if (sizes > 0) parts.push(`${sizes} ${sizes === 1 ? "size" : "sizes"}`);
          if (extra && extra.length > 0) parts.push(`Extra choices: ${extra.join(", ")}`);
          else if (groups > 0) parts.push(`${groups} extra choices`);
          // No meta: name centres against the picture (item
          // centred, owner 2027-01-01) instead of sitting high
          // over an empty reserved line.
          if (parts.length === 0) return null;
          return (
            <Link
              to={`/app/menu/products/${p.id}#sizes`}
              aria-label={`Sizes and extra choices for ${p.name}`}
              className="flex min-h-[26px] flex-wrap items-center gap-1 text-[13.5px] text-muted"
            >
              <span>
                {parts.map((part, i) => (
                  <span key={part}>
                    {i > 0 ? " · " : ""}
                    <b className="font-semibold text-brand-deep">{part}</b>
                  </span>
                ))}
              </span>
              <ChevronDown className="h-3.5 w-3.5 -rotate-90 text-muted" aria-hidden />
            </Link>
          );
        };
        const foodCell = (p: ProductDto) => (
          <div className="flex min-w-0 items-center gap-2.5 [grid-area:food] md:[grid-area:auto]">
            {p.imageUrl ? (
              <img src={resolveMediaUrl(p.imageUrl) ?? undefined} srcSet={mediaSrcSet(p.imageUrl)} sizes="88px" alt="" className="h-11 w-11 shrink-0 rounded-control object-cover max-sm:h-10 max-sm:w-10" loading="lazy" decoding="async" width={44} height={44} referrerPolicy="no-referrer" />
            ) : (
              <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-control border border-brand/20 bg-brand-soft text-brand max-sm:h-10 max-sm:w-10">
                <Soup className="h-[22px] w-[22px]" aria-hidden />
              </span>
            )}
            <div className="min-w-0">
              <Link to={`/app/menu/products/${p.id}`} className="flex flex-wrap items-center gap-1.5 text-[16px] font-bold leading-snug text-ink break-words">
                {p.name} <DealBadge product={p} /> <DiscountBadge product={p} />
              </Link>
              {metaFor(p)}
            </div>
          </div>
        );
        const actionsCell = (p: ProductDto) => (
          <div className="grid grid-cols-2 items-center gap-1.5 [grid-area:actions] md:[grid-area:auto]">
            <Link
              to={`/app/menu/products/${p.id}`}
              className={buttonClasses({ variant: "outline", size: "tool", className: `px-2 text-[14px] lg:min-h-[36px] ${canManage ? "" : "col-span-2"}` })}
            >
              {canManage ? <Pencil className="h-4 w-4 shrink-0 text-brand" aria-hidden /> : null}
              {canManage ? "Change" : "View"}
            </Link>
            {canManage ? (
              <Button
                variant="ghost"
                size="tool"
                disabled={busy}
                aria-label={`Delete ${p.name}`}
                onClick={() => setDeleteTarget(p)}
                className="px-2 text-[14px] font-semibold text-danger hover:bg-danger-soft lg:min-h-[36px] max-sm:border max-sm:border-danger/40 max-sm:bg-surface"
              >
                <Trash2 className="h-4 w-4 shrink-0" aria-hidden />
                Delete
              </Button>
            ) : null}
          </div>
        );
        const foodRow = (p: ProductDto, order?: { sectionName: string }) => {
          const off = !p.isActive || branchDimmed(p);
          const item = itemByProduct.get(p.id);
          const sectionItems = item?.sectionId
            ? sortByDisplayOrder((menuDetail.data?.items ?? []).filter((i) => i.sectionId === item.sectionId))
            : [];
          const itemIndex = item ? sectionItems.findIndex((i) => i.id === item.id) : -1;
          return (
            <div key={p.id} data-food-row={p.id} className={`${showOrder && order ? gridOrderCls : gridCls} min-h-[92px] border-b border-line/60 py-2 last:border-b-0 max-lg:min-h-[104px] max-md:min-h-0`}>
              {showOrder && order ? (
                item && itemIndex >= 0 ? (
                  orderCell(
                    `food:${p.id}`,
                    `Move ${p.name} up`,
                    `Move ${p.name} down`,
                    itemIndex === 0,
                    itemIndex === sectionItems.length - 1,
                    (dir) => moveFood(p, order.sectionName, dir),
                  )
                ) : (
                  <span aria-hidden className="[grid-area:order] md:[grid-area:auto]" />
                )
              ) : null}
              <div className={off ? "opacity-60" : undefined}>{foodCell(p)}</div>
              <div className="min-w-0 [grid-area:sell] md:[grid-area:auto]">{sellingCellFor(p)}</div>
              <div className={`min-w-0 [grid-area:price] md:[grid-area:auto] ${off ? "opacity-60" : ""}`}>{priceCellFor(p)}</div>
              {actionsCell(p)}
            </div>
          );
        };
        const headerRow = (
          <div aria-hidden className={`${showOrder ? gridOrderCls : gridCls} min-h-[38px] items-center border-b border-line bg-warm/70 max-md:hidden`}>
            {showOrder ? (
              <span className="text-[12px] font-bold uppercase tracking-[0.06em] text-muted">Order</span>
            ) : null}
            <span className="text-[12px] font-bold uppercase tracking-[0.06em] text-muted">Food</span>
            <span className="text-[12px] font-bold uppercase tracking-[0.06em] text-muted">{sellingHeader}</span>
            <span className="text-[12px] font-bold uppercase tracking-[0.06em] text-muted">{priceHeader}</span>
            <span className="text-[12px] font-bold uppercase tracking-[0.06em] text-muted">Actions</span>
          </div>
        );
        const addInGroup = (sectionId: string, sectionName: string) => {
          const to = `/app/menu/products/new?${effectiveMenuId ? `menuId=${encodeURIComponent(effectiveMenuId)}&` : ""}group=${encodeURIComponent(sectionId)}`;
          return (
            <Link
              to={to}
              aria-label={`Add food in ${sectionName}`}
              onClick={(e) => {
                if (lookingAt) {
                  e.preventDefault();
                  setAddWarn(to);
                }
              }}
              className="ms-auto inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-control px-2 text-[13.5px] font-bold text-brand hover:bg-brand-soft max-lg:min-h-[44px]"
            >
              <Plus className="h-[15px] w-[15px]" aria-hidden />
              <span className="max-sm:hidden" aria-hidden>Add food in {sectionName}</span>
              <span className="sm:hidden" aria-hidden>Add</span>
            </Link>
          );
        };
        const groupHeader = (
          key: string,
          name: string,
          count: number,
          sectionId: string | null,
          section?: MenuSectionDto,
        ) => {
          const closed = !!collapsedGroups[key];
          const sectionIndex = sectionId ? sections.findIndex((sec) => sec.id === sectionId) : -1;
          return (
            <div className="flex min-h-[52px] flex-wrap items-center gap-x-3.5 gap-y-1 border-b border-brand/15 bg-brand-soft/50 px-3.5 py-1 max-lg:gap-x-2 max-md:px-3">
              {showOrder && sectionId && sectionIndex >= 0
                ? orderCell(
                    `group:${sectionId}`,
                    `Move ${name} group up`,
                    `Move ${name} group down`,
                    sectionIndex === 0,
                    sectionIndex === sections.length - 1,
                    (dir) => moveGroup(sectionId, name, dir),
                  )
                : null}
              <button
                type="button"
                aria-expanded={!closed}
                aria-label={`${closed ? "Show" : "Hide"} ${name} foods`}
                onClick={() => setCollapsedGroups((g) => ({ ...g, [key]: !g[key] }))}
                className="flex min-h-[36px] min-w-0 flex-1 items-center gap-2 rounded-control px-1 text-start max-lg:min-h-[44px] max-md:min-w-[9rem]"
              >
                <span aria-hidden className="h-[17px] w-1 shrink-0 rounded-control bg-accent" />
                <ChevronDown className={`h-[17px] w-[17px] shrink-0 text-brand transition-transform ${closed ? "-rotate-90" : ""}`} aria-hidden />
                <span className="text-[16px] font-extrabold leading-snug text-ink break-words">{name}</span>
                <span className="shrink-0 whitespace-nowrap text-[12.5px] font-semibold text-muted">
                  {count} {count === 1 ? "food" : "foods"}
                </span>
              </button>
              {section && (!section.isActive || seasonalLabel(section)) ? (
                <span data-seasonal-label className="shrink-0 whitespace-nowrap rounded-control border border-warning/50 bg-warning-soft px-2 py-0.5 text-[12.5px] font-bold text-ink">
                  {!section.isActive ? "Not showing" : seasonalLabel(section)}
                </span>
              ) : null}
              {canManage && section ? (
                <button
                  type="button"
                  aria-label={`Show dates for ${name} group`}
                  onClick={() => openSeason(section)}
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-control px-2 text-[13.5px] font-bold text-brand hover:bg-brand-soft max-lg:min-h-[44px]"
                >
                  <CalendarDays className="h-[15px] w-[15px]" aria-hidden />
                  <span className="max-sm:hidden" aria-hidden>Show dates</span>
                  <span className="sm:hidden" aria-hidden>Dates</span>
                </button>
              ) : null}
              {canManage && sectionId ? addInGroup(sectionId, name) : null}
            </div>
          );
        };

        if (view === "grid") {
          const card = (p: ProductDto) => (
                <li key={p.id} className={`overflow-hidden rounded-card border border-line bg-surface ${p.isActive && !branchDimmed(p) ? "" : "opacity-75"}`}>
                  {p.imageUrl ? (
                    <img src={resolveMediaUrl(p.imageUrl) ?? undefined} srcSet={mediaSrcSet(p.imageUrl)} sizes="320px" alt="" className="aspect-[4/3] w-full object-cover" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                  ) : (
                    <span aria-hidden className="flex aspect-[4/3] w-full items-center justify-center bg-brand-soft text-brand">
                      <Soup className="h-10 w-10" aria-hidden />
                    </span>
                  )}
                  <div className="space-y-2 px-3 py-2.5">
                    <div>
                      <Link to={`/app/menu/products/${p.id}`} className="flex flex-wrap items-center gap-1.5 text-[16px] font-bold leading-snug text-ink">
                        {p.name} <DealBadge product={p} /> <DiscountBadge product={p} />
                      </Link>
                      {metaFor(p)}
                    </div>
                    <div className="grid grid-cols-2 items-center gap-2">
                      <div className="min-w-0">{sellingCellFor(p)}</div>
                      <div className="min-w-0">{priceCellFor(p)}</div>
                    </div>
                    {actionsCell(p)}
                  </div>
                </li>
          );
          // Picture view keeps group headers (prototype toggles
          // never un-group); arrows live in list/table.
          if (!groupingKnown)
            return (
              <ul className="grid grid-cols-1 gap-3 min-[430px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-4">
                {foods.map(card)}
              </ul>
            );
          return (
            <div className="space-y-3">
              {groupsToShow.map(({ section, foods: groupFoods }) => (
                <section key={section.id} aria-label={`${section.name} foods`} className="overflow-hidden rounded-card border border-line bg-surface">
                  {groupHeader(section.id, section.name, groupFoods.length, section.id, section)}
                  {collapsedGroups[section.id] ? null : groupFoods.length === 0 ? (
                    <p className="px-3.5 py-3 ps-10 text-[13.5px] text-muted">No foods in this group yet.</p>
                  ) : (
                    <ul className="grid grid-cols-1 gap-3 p-3 min-[430px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-4">
                      {groupFoods.map(card)}
                    </ul>
                  )}
                </section>
              ))}
              {notOnMenu.length > 0 ? (
                <section aria-label="Foods not showing yet" className="overflow-hidden rounded-card border border-line bg-surface">
                  {groupHeader("__not-on-menu", "Not showing yet", notOnMenu.length, null)}
                  {collapsedGroups["__not-on-menu"] ? null : (
                    <ul className="grid grid-cols-1 gap-3 p-3 min-[430px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-4">
                      {notOnMenu.map(card)}
                    </ul>
                  )}
                </section>
              ) : null}
            </div>
          );
        }
        // Table view = the same grouped arranged panel as list
        // (headers + arrows); it never flattens the menu.
        // List view: grouped arranged panel.
        return (
          <div className="overflow-hidden rounded-card border border-line bg-surface" data-foods-arranged>
            {headerRow}
            {menuDetail.isLoading && effectiveMenuId ? (
              <div className="space-y-2 px-3.5 py-3" role="status" aria-label="Loading food groups">
                <div className="h-5 w-40 animate-pulse rounded-control bg-warm" />
                <div className="h-11 w-full animate-pulse rounded-control bg-warm" />
                <div className="h-11 w-full animate-pulse rounded-control bg-warm" />
              </div>
            ) : groupingKnown ? (
              <>
                {groupsToShow.map(({ section, foods: groupFoods }) => (
                  <section key={section.id} aria-label={`${section.name} foods`}>
                    {groupHeader(section.id, section.name, groupFoods.length, section.id, section)}
                    {collapsedGroups[section.id] ? null : groupFoods.length === 0 ? (
                      <p className="border-b border-line/60 px-3.5 py-3 ps-10 text-[13.5px] text-muted">
                        No foods in this group yet.
                      </p>
                    ) : (
                      groupFoods.map((p) => foodRow(p, { sectionName: section.name }))
                    )}
                  </section>
                ))}
                {notOnMenu.length > 0 ? (
                  <section aria-label="Foods not showing yet">
                    {groupHeader("__not-on-menu", "Not showing yet", notOnMenu.length, null)}
                    {collapsedGroups["__not-on-menu"] ? null : notOnMenu.map((p) => foodRow(p, { sectionName: "Not showing yet" }))}
                  </section>
                ) : null}
                {groupsToShow.length === 0 && notOnMenu.length === 0 && foods.length > 0
                  ? foods.map((p) => foodRow(p))
                  : null}
              </>
            ) : (
              <>
                {menuDetail.isError ? (
                  <p className="border-b border-line px-3.5 py-2 text-sm font-medium text-warning" role="alert">
                    Groups could not be loaded, so foods are shown in one list. Your foods are
                    still correct.{" "}
                    <button type="button" className="font-semibold underline" onClick={() => void menuDetail.refetch()}>
                      Try again
                    </button>
                  </p>
                ) : null}
                {foods.map((p) => foodRow(p))}
              </>
            )}
          </div>
        );
      })()}
      {products.data ? (
        <Pager
          page={page}
          pageSize={products.data.pageSize}
          totalCount={products.data.totalCount}
          shownCount={products.data.items.length}
          noun="foods"
          onPage={setPage}
        />
      ) : null}
      <ConfirmDialog
        open={addWarn != null}
        title="New food sells at all branches"
        body={
          lookingAt
            ? `You are looking at ${lookingAt.name}, but a new food goes on the shared menu and sells at every branch at the same price. After saving, come back here, pick a branch, and turn it Not sold there or set its Price here if that branch is different.`
            : ""
        }
        confirmLabel="Add it anyway"
        onClose={() => setAddWarn(null)}
        onConfirm={() => {
          const to = addWarn;
          setAddWarn(null);
          if (to) navigate(to);
        }}
      />
      <ConfirmDialog
        open={sharedJump != null}
        title="That is a big price change"
        body={
          sharedJump
            ? `${sharedJump.product.name} is ${sharedJump.product.basePrice != null ? money(sharedJump.product.basePrice, sharedJump.product.currency) : "the current price"} now. It will be ${money(sharedJump.value, sharedJump.product.currency)} at all branches, and customers will see it now. Is that right?`
            : ""
        }
        confirmLabel="Yes, use this price"
        onClose={() => setSharedJump(null)}
        onConfirm={() => {
          const jump = sharedJump;
          setSharedJump(null);
          if (jump) saveSharedPrice(jump.product, jump.value);
        }}
      />
      {zeroPriceDialog}
      <Dialog
        mobileSheet
        open={addGroupOpen}
        onClose={() => setAddGroupOpen(false)}
        title="Add group"
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={() => setAddGroupOpen(false)}>Cancel</Button>
            <Button disabled={busy} onClick={() => void saveGroup()}>{busy ? "Adding…" : "Add group"}</Button>
          </div>
        }
      >
        <div className="space-y-3">
          <Field label="Group name" htmlFor="newGroupName">
            <Input id="newGroupName" value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="Burgers, Drinks, Ramadan foods…" autoFocus />
          </Field>
          <p className="text-sm text-muted">
            Seasonal foods (like Ramadan) are a group in your one menu. Pick show dates and
            customers see this group only on those days. Leave dates empty to show always.
          </p>
          <div className="grid grid-cols-2 gap-2 max-sm:grid-cols-1">
            <Field label="Show from (optional)" htmlFor="newGroupFrom">
              <Input id="newGroupFrom" type="date" className="w-full min-w-0" value={groupFrom} onChange={(e) => setGroupFrom(e.target.value)} />
            </Field>
            <Field label="Show until (optional)" htmlFor="newGroupTo">
              <Input id="newGroupTo" type="date" className="w-full min-w-0" value={groupTo} onChange={(e) => setGroupTo(e.target.value)} />
            </Field>
          </div>
          {groupFrom || groupTo ? (
            <Button variant="ghost" size="tool" className="px-2" onClick={() => { setGroupFrom(""); setGroupTo(""); }}>
              Clear dates — show always
            </Button>
          ) : null}
          {groupErr ? <p role="alert" className="text-sm font-medium text-danger">{groupErr}</p> : null}
        </div>
      </Dialog>
      <Dialog
        mobileSheet
        open={seasonTarget != null}
        onClose={() => setSeasonTarget(null)}
        title={seasonTarget ? `${seasonTarget.name} — show dates` : "Show dates"}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={() => setSeasonTarget(null)}>Cancel</Button>
            <Button disabled={busy} onClick={() => void saveSeason()}>{busy ? "Saving…" : "Save"}</Button>
          </div>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-muted">
            This group is inside your one menu — no second menu. Turn it on for Ramadan, turn
            it off after, or pick the days customers see it.
          </p>
          <Switch
            checked={seasonOn}
            onChange={setSeasonOn}
            label="Showing to customers"
            wordAfter={seasonOn ? "Showing" : "Not showing"}
            layout="label-track-word"
          />
          <div className="grid grid-cols-2 gap-2 max-sm:grid-cols-1">
            <Field label="Show from (optional)" htmlFor="seasonFrom">
              <Input id="seasonFrom" type="date" className="w-full min-w-0" value={seasonFrom} onChange={(e) => setSeasonFrom(e.target.value)} />
            </Field>
            <Field label="Show until (optional)" htmlFor="seasonTo">
              <Input id="seasonTo" type="date" className="w-full min-w-0" value={seasonTo} onChange={(e) => setSeasonTo(e.target.value)} />
            </Field>
          </div>
          {seasonFrom || seasonTo ? (
            <Button variant="ghost" size="tool" className="px-2" onClick={() => { setSeasonFrom(""); setSeasonTo(""); }}>
              Clear dates — show always
            </Button>
          ) : null}
          {seasonErr ? <p role="alert" className="text-sm font-medium text-danger">{seasonErr}</p> : null}
        </div>
      </Dialog>
      <DeleteProductDialog
        product={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onDone={(result) => {
          if (result.isError) {
            setErr(result.message);
            setMsg(null);
          } else {
            setMsg(result.message);
            setErr(null);
          }
          void invalidateCatalogAndStorefront(queryClient);
        }}
      />
    </div>
  );
}
