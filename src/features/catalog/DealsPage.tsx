import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Pencil, Plus, Search } from "lucide-react";
import { PERM } from "@/lib/permissions";
import { Button, buttonClasses } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { EmptyState, ErrorState, FilterBar, FilterField, PageHeader, SuccessNote, problemMessage, ListCard, Alert } from "@/components/shared";
import { money } from "@/lib/format";
import { usePermissions } from "@/lib/auth/useSession";
import {
  catalogApi,
  publishAffectedMenusForProduct,
  publishOutcomeNote,
  type ProductDto,
} from "./api";
import { componentUnitPrice, dealSavingsPreview, discountDraftOf } from "./menuLogic";
import { DealsPlanNote, PlanMenuNote, useDealsNotEntitled, useMenuPlanBlocked } from "./PlanMenuNote";
import { invalidateCatalogAndStorefront } from "./catalogUi";
import { DealBadge, DealComponentsLine, DeleteProductDialog, DiscountBadge } from "./productForm";
import { mediaSrcSet, resolveMediaUrl } from "@/lib/mediaUrl";
import { storeApi } from "@/features/store-admin/api";
import { overrideDiffers } from "./menuLogic";

/**
 * Deals (2026-12-16): every deal in one findable list. A deal is foods
 * sold together for one price; "Save Rs. X" is shown only when the real
 * component prices make it true.
 */
export default function DealsPage() {
  const queryClient = useQueryClient();
  const { canTenant } = usePermissions();
  const planBlocked = useMenuPlanBlocked();
  const canManage = canTenant(PERM.catalogManage) && !planBlocked;
  // catalog.deals: new deals (add/copy) pause when the plan is known to
  // exclude them; existing deals below stay changeable (grandfathered).
  const dealsNotEntitled = useDealsNotEntitled();
  const canCreateDeal = canManage && !dealsNotEntitled;
  const deals = useQuery({
    queryKey: ["catalog", "products", "deals"],
    queryFn: () => catalogApi.listAllProducts("", { isDeal: true }),
  });
  // Component prices for the honest savings line.
  const allProducts = useQuery({
    queryKey: ["catalog", "products", "all"],
    queryFn: () => catalogApi.listAllProducts(),
  });
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("name");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [deleteTarget, setDeleteTarget] = useState<ProductDto | null>(null);

  // Branch truth for deals (owner 2027-01-01): a deal is a food on
  // the shared menu, so it can be Not sold / different price at a
  // branch. Badge it here and never promise the shared saving at a
  // branch where the deal price differs. (A part not sold at a
  // branch stopping the deal there is a backend rule — not built.)
  const branches = useQuery({ queryKey: ["store", "branches", "summary"], queryFn: storeApi.listBranchSummaries });
  const defaultMenu = useQuery({
    queryKey: ["catalog", "menus", "default"],
    queryFn: catalogApi.getDefaultMenu,
    enabled: (branches.data ?? []).length > 1,
  });
  const menuDetail = useQuery({
    queryKey: ["catalog", "menu", defaultMenu.data?.id],
    queryFn: () => catalogApi.getMenu(defaultMenu.data?.id as string),
    enabled: !!defaultMenu.data?.id,
  });
  const branchOverrides = useQuery({
    queryKey: ["catalog", "menu-branch-overrides", defaultMenu.data?.id],
    queryFn: () => catalogApi.listMenuBranchOverrides(defaultMenu.data?.id as string),
    enabled: !!defaultMenu.data?.id,
  });
  const dealBranchNotes = (dealId: string) => {
    if ((branches.data ?? []).length <= 1) return [];
    const item = (menuDetail.data?.items ?? []).find((i) => i.productId === dealId);
    if (!item) return [];
    return (branchOverrides.data ?? [])
      .filter((o) => o.menuItemId === item.id && overrideDiffers(o))
      .map((o) => ({
        branchName: (branches.data ?? []).find((b) => b.id === o.branchId)?.name ?? "a branch",
        notSold: o.isAvailable === false,
        price: o.price ?? null,
      }));
  };

  const productById = useMemo(() => {
    const map = new Map<string, ProductDto>();
    for (const p of allProducts.data ?? []) map.set(p.id, p);
    return map;
  }, [allProducts.data]);

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const list = (deals.data ?? []).filter((d) => !needle || d.name.toLowerCase().includes(needle));
    return [...list].sort((a, b) => {
      if (sort === "priceAsc" || sort === "priceDesc") {
        const pa = a.basePrice ?? null;
        const pb = b.basePrice ?? null;
        if (pa == null && pb == null) return a.name.localeCompare(b.name);
        if (pa == null) return 1;
        if (pb == null) return -1;
        return sort === "priceAsc" ? pa - pb : pb - pa;
      }
      return a.name.localeCompare(b.name);
    });
  }, [deals.data, search, sort]);

  const act = async (fn: () => Promise<unknown>, ok: string, productId?: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await fn();
      if (productId) {
        const outcome = await publishAffectedMenusForProduct(productId);
        const note = `${ok} ${publishOutcomeNote(outcome)}`;
        if (outcome.failed.length > 0) setErr(note);
        else setMsg(note);
      } else {
        setMsg(ok);
      }
      await invalidateCatalogAndStorefront(queryClient);
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Deals"
        scope="Whole shop — one menu, branch prices can differ"
        subtitle="Foods sold together for one price. Make the foods first, then put them together here and set one deal price."
        action={
          canCreateDeal ? (
            <Link to="/app/menu/products/new?deal=1" className={buttonClasses({ size: "compact" })}>
              <Plus className="h-4 w-4 shrink-0 sm:h-5 sm:w-5" aria-hidden /> Add deal
            </Link>
          ) : undefined
        }
      />
      <PlanMenuNote />
      <DealsPlanNote />
      {!canManage && !planBlocked ? (
        <Alert tone="info" className="mb-2">
          You can look here. Changing needs menu permission.
        </Alert>
      ) : null}
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}

      <FilterBar label="Find deals">
        <FilterField label="Find a deal" htmlFor="dealsSearch" className="relative min-w-0 flex-1 basis-52">
          <Search className="absolute start-3 top-9 h-5 w-5 text-muted" aria-hidden />
          <Input
            id="dealsSearch"
            placeholder="Find a deal…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="ps-10"
          />
        </FilterField>
        <FilterField label="Sort deals" htmlFor="dealsSort">
        <Select
          id="dealsSort"
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          className="max-w-52"
        >
          <option value="name">Name A–Z</option>
          <option value="priceAsc">Price: low to high</option>
          <option value="priceDesc">Price: high to low</option>
        </Select>
        </FilterField>
      </FilterBar>

      {allProducts.isError ? (
        <div className="mb-4">
          <ErrorState
            message="Your foods list could not be loaded, so deal savings cannot be worked out yet."
            onRetry={() => void allProducts.refetch()}
          />
        </div>
      ) : null}
      {deals.isLoading ? <SkeletonPage /> : null}
      {deals.isError ? <ErrorState message={problemMessage(deals.error)} onRetry={() => void deals.refetch()} /> : null}
      {deals.data && deals.data.length === 0 ? (
        <EmptyState
          kind={dealsNotEntitled ? "blocked" : "first-run"}
          title="No deals yet"
          body={
            dealsNotEntitled
              ? "Deals are foods sold together for one price. They are not included in your plan yet."
              : "Make your first deal from foods you already sell — pick the foods, then write one price for all of them together."
          }
          action={
            dealsNotEntitled ? (
              <Link to="/app/subscription" className={buttonClasses({ variant: "outline", size: "compact" })}>
                See plans in Plan &amp; bills
              </Link>
            ) : canCreateDeal ? (
              <Link to="/app/menu/products/new?deal=1" className={buttonClasses({ size: "compact" })}>
                <Plus className="h-4 w-4" aria-hidden /> Add deal
              </Link>
            ) : undefined
          }
        />
      ) : null}
      {deals.data && deals.data.length > 0 && visible.length === 0 ? (
        <p className="text-sm text-muted">No deal with that name.</p>
      ) : null}

      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {visible.map((deal) => {
          const preview = dealSavingsPreview(
            (deal.dealComponents ?? []).map((c) => ({
              quantity: c.quantity,
              unitPrice: componentUnitPrice(productById.get(c.componentProductId)),
            })),
            deal.basePrice,
            discountDraftOf(deal),
          );
          return (
            <ListCard key={deal.id} as="li" divide={false} className={`border-t-[3px] border-t-accent p-3 sm:p-4 ${deal.isActive ? "" : "opacity-75"}`}>
              <div className="flex flex-wrap items-center gap-2">
                {deal.imageUrl ? (
                  <img src={resolveMediaUrl(deal.imageUrl) ?? undefined} srcSet={mediaSrcSet(deal.imageUrl)} sizes="56px" alt="" className="h-14 w-14 shrink-0 rounded-control object-cover" loading="lazy" decoding="async" width={56} height={56} referrerPolicy="no-referrer" />
                ) : (
                  <span aria-hidden className="flex h-14 w-14 shrink-0 items-center justify-center rounded-control bg-brand-soft text-xl font-bold text-brand-deep">
                    {deal.name.trim().charAt(0).toUpperCase() || "?"}
                  </span>
                )}
                <span className="min-w-0 flex-1 basis-48">
                  <span className="text-sm font-bold">{deal.name}</span>{" "}
                  <DealBadge product={deal} /> <DiscountBadge product={deal} />{" "}
                  {deal.isActive ? <Badge tone="success">Selling</Badge> : <Badge tone="danger">Turned off</Badge>}
                  <DealComponentsLine product={deal} />
                  {deal.description ? (
                    <span className="line-clamp-2 break-words text-sm text-muted">{deal.description}</span>
                  ) : null}
                  {dealBranchNotes(deal.id).map((n) => (
                    <span key={n.branchName} className="mt-0.5 block">
                      <Badge tone={n.notSold ? "warning" : "info"}>
                        {n.notSold
                          ? `Not sold at ${n.branchName}`
                          : `Different price at ${n.branchName}${n.price != null ? `: ${money(n.price, deal.currency)}` : ""}`}
                      </Badge>
                    </span>
                  ))}
                  {preview && preview.savings > 0 && dealBranchNotes(deal.id).some((n) => n.price != null) ? (
                    <span className="block text-sm text-muted">
                      Saving is different where the deal price is different — check Prices for that branch.
                    </span>
                  ) : preview && preview.savings > 0 ? (
                    <span className="block text-sm">
                      Foods alone {money(preview.componentsTotal, deal.currency)} — customers{" "}
                      <span className="font-extrabold text-brand-deep">Save {money(preview.savings, deal.currency)}</span>
                    </span>
                  ) : preview ? (
                    <span className="block text-sm text-muted">
                      Customers do not save money on this deal yet. Lower the deal price if you want them to save.
                    </span>
                  ) : (
                    <span className="block text-sm text-muted">
                      Savings cannot be worked out yet — a food in this deal has no known price.
                    </span>
                  )}
                </span>
                <span className="text-base font-bold text-brand-deep">
                  {deal.basePrice != null ? money(deal.basePrice, deal.currency) : "No price yet"}
                </span>
              </div>
              {canManage ? (
                <div className="mt-3 flex flex-wrap gap-1.5 max-sm:[&>*]:flex-1">
                  <Link to={`/app/menu/products/${deal.id}`} className={buttonClasses({ variant: "outline", size: "compact", className: "whitespace-nowrap" })}>
                    <Pencil className="h-4 w-4 shrink-0" aria-hidden /> Change
                  </Link>
                  {!dealsNotEntitled ? (
                  <Button
                    size="compact" variant="ghost" className="whitespace-nowrap" disabled={busy}
                    aria-label={`Copy deal ${deal.name}`}
                    onClick={() =>
                      void act(
                        async () => {
                          const copy = await catalogApi.copyProduct(deal.id);
                          // A copy of a turned-off deal stays turned
                          // off — copying must not start it selling.
                          if (deal.isActive) await catalogApi.activateProduct(copy.product.id);
                        },
                        deal.isActive
                          ? `Copy of ${deal.name} made. Tap Change on the copy to change its name and price, and put it on your menu.`
                          : `Copy of ${deal.name} made, turned off like the original. Tap Change on the copy to change its name and price, then turn it on and put it on your menu when you are ready.`,
                      )
                    }
                  >
                    <Copy className="h-4 w-4 shrink-0" aria-hidden /> Copy
                  </Button>
                  ) : null}
                  <Button
                    size="compact" variant="ghost" className="whitespace-nowrap" disabled={busy}
                    onClick={() =>
                      void act(
                        () => (deal.isActive ? catalogApi.deactivateProduct(deal.id) : catalogApi.activateProduct(deal.id)),
                        deal.isActive ? `${deal.name} turned off.` : `${deal.name} turned on again.`,
                        deal.id,
                      )
                    }
                  >
                    {deal.isActive ? "Turn off" : "Turn on"}
                  </Button>
                  <Button
                    size="compact" variant="ghost" className="whitespace-nowrap text-danger" disabled={busy}
                    aria-label={`Delete deal ${deal.name}`}
                    onClick={() => setDeleteTarget(deal)}
                  >
                    Delete
                  </Button>
                </div>
              ) : null}
            </ListCard>
          );
        })}
      </ul>

      <DeleteProductDialog
        product={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onDone={(result) => {
          if (result.isError) { setErr(result.message); setMsg(null); }
          else { setMsg(result.message); setErr(null); }
          void invalidateCatalogAndStorefront(queryClient);
        }}
      />
    </div>
  );
}
