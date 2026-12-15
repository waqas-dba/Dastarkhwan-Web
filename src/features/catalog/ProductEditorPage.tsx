import { useEffect, useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { useNavigate, useParams } from "react-router-dom";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { ConfirmDialog, Field, PageHeader, ErrorState, SuccessNote, problemMessage } from "@/components/shared";
import { currencyLabel, money } from "@/lib/format";
import { usePermissions } from "@/lib/auth/useSession";
import { ImageUpload } from "@/features/media/ImageUpload";
import { storeApi } from "@/features/store-admin/api";
import { PlanMenuNote, useMenuPlanBlocked } from "./PlanMenuNote";
import {
  catalogApi,
  productWriteBody,
  publishAffectedMenusForProduct,
  publishOutcomeNote,
  type MenuItemDto,
} from "./api";
import {
  buildOverridePayload,
  CATALOG_LIMITS,
  discountDraftOf,
  discountWriteFields,
  isRedundantOverride,
  NO_DISCOUNT,
  overrideDiffers,
  parseMoney,
  validateProductFields,
  type DiscountDraft,
} from "./menuLogic";
import { DeleteProductDialog, DescriptionField, DiscountFields } from "./productForm";
import { AvailabilitySwitch, invalidateCatalogAndStorefront, SeeAsCustomerLink, useUnsavedGuard, useZeroPriceConfirm } from "./catalogUi";
import { CONFLICT_MESSAGE, isConcurrencyConflict } from "./menuLogic";
import { PutOnMenu } from "./PutOnMenu";
import { ModifierGroupsEditor, VariantsEditor, type OnChanged } from "./VariantsExtrasEditor";

/**
 * One food: name/photo/usual price, sizes, extras.
 *
 * Every change here — including sizes and extras — republishes every
 * already-live menu showing this food, because customers only see the
 * published snapshot. Draft menus are never put live as a side effect
 * (FE-01). The result note says plainly which menus went live and which
 * could not, instead of a bare "saved".
 */
export default function ProductEditorPage() {
  const { id } = useParams();
  const isNew = !id || id === "new";
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { canTenant } = usePermissions();
  // Backend catalog writes require catalog.manage; anything else
  // must not render actions the server would refuse.
  const planBlocked = useMenuPlanBlocked();
  const canManage = canTenant(PERM.catalogManage) && !planBlocked;
  const detail = useQuery({
    queryKey: ["catalog", "product-detail", id],
    queryFn: () => catalogApi.getProductDetail(id as string),
    enabled: !isNew,
  });
  const [form, setForm] = useState({ name: "", description: "", imageUrl: "", basePrice: "", prepNotes: "" });
  const [discount, setDiscount] = useState<DiscountDraft>({ ...NO_DISCOUNT });
  const loadedDiscount = useRef<string>(JSON.stringify(NO_DISCOUNT));
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [leaveConfirm, setLeaveConfirm] = useState(false);
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();
  const loadedForm = useRef<string | null>(null);
  const dirty =
    (loadedForm.current !== null && JSON.stringify(form) !== loadedForm.current) ||
    JSON.stringify(discount) !== loadedDiscount.current;
  const unsavedDialog = useUnsavedGuard(dirty && !busy);
  // Fill the form once per food. A refetch after a size/extra change must
  // never wipe unsaved edits typed above.
  const formLoadedFor = useRef<string | null>(null);

  useEffect(() => {
    if (detail.data && formLoadedFor.current !== id) {
      formLoadedFor.current = id ?? null;
      const p = detail.data.product;
      const loaded = {
        name: p.name ?? "",
        description: p.description ?? "",
        imageUrl: p.imageUrl ?? "",
        basePrice: p.basePrice == null ? "" : String(p.basePrice),
        prepNotes: p.prepNotes ?? "",
      };
      loadedForm.current = JSON.stringify(loaded);
      setForm(loaded);
      const loadedDisc = discountDraftOf(p);
      loadedDiscount.current = JSON.stringify(loadedDisc);
      setDiscount(loadedDisc);
    }
  }, [detail.data, id]);

  useEffect(() => {
    if (detail.data && (window.location.hash === "#sizes" || window.location.hash === "#add-ons")) {
      document.querySelector(window.location.hash)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [detail.data]);

  useEffect(() => {
    if (isNew && loadedForm.current === null) loadedForm.current = JSON.stringify(form);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- snapshot once for a new food
  }, [isNew]);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  /** After any food-level change: refresh, republish live menus, report. */
  const afterChange = async (okText: string, basicsSaved = false) => {
    // FE-06: publish first, invalidate after — invalidating before the
    // publish left a stale "Changes not live yet" on screen.
    const outcome = id && !isNew ? await publishAffectedMenusForProduct(id) : { published: [], failed: [], notLive: [], warnings: [] };
    const note = `${okText} ${publishOutcomeNote(outcome)}`;
    if (outcome.failed.length > 0) {
      setErr(note);
      setMsg(null);
    } else {
      setMsg(note);
      setErr(null);
    }
    // Only a basics save clears the unsaved-changes guard: a size/extra
    // change must never mark typed-but-unsaved basics as saved.
    if (basicsSaved) {
      loadedForm.current = JSON.stringify(form);
      loadedDiscount.current = JSON.stringify(discount);
    }
    await invalidateCatalogAndStorefront(queryClient);
    await detail.refetch();
  };

  const save = async () => {
    if (busyRef.current) return;
    setErr(null);
    setMsg(null);
    if (photoUploading) {
      setErr("Your photo is still sending. Wait a moment, then tap Save food — saving now would save without the photo.");
      return;
    }
    const validated = validateProductFields({
      name: form.name,
      description: form.description,
      priceText: form.basePrice,
      imageUrl: form.imageUrl,
      discount,
    });
    const prepProblem =
      form.prepNotes.trim().length > CATALOG_LIMITS.prepNotes
        ? `The kitchen note is too long — please keep it under ${CATALOG_LIMITS.prepNotes} characters.`
        : null;
    const nextFieldErrors: Record<string, string> = {
      ...(validated.errors.name ? { name: validated.errors.name } : {}),
      ...(validated.errors.description ? { description: validated.errors.description } : {}),
      ...(validated.errors.price ? { basePrice: validated.errors.price } : {}),
      ...(validated.errors.imageUrl ? { imageUrl: validated.errors.imageUrl } : {}),
      ...(validated.errors.discount ? { discount: validated.errors.discount } : {}),
      ...(prepProblem ? { prepNotes: prepProblem } : {}),
    };
    setFieldErrors(nextFieldErrors);
    if (Object.keys(nextFieldErrors).length > 0) {
      setErr("Please fix the marked fields below, then save again.");
      const firstId = ["pname", "pdesc", "pprice", "p-discount-value", "pprep"].find((id) =>
        id === "pname" ? nextFieldErrors.name
        : id === "pdesc" ? nextFieldErrors.description
        : id === "pprice" ? nextFieldErrors.basePrice
        : id === "p-discount-value" ? nextFieldErrors.discount
        : nextFieldErrors.prepNotes,
      );
      if (firstId) document.getElementById(firstId)?.focus();
      return;
    }
    const parsedPrice = { value: validated.priceValue };
    if (parsedPrice.value === 0) {
      confirmZero(
        `${form.name.trim() || "This food"} will be free for customers wherever it has no menu price or sizes. Is that right?`,
        () => void doSave(parsedPrice.value, validated.discountValue),
      );
      return;
    }
    await doSave(parsedPrice.value, validated.discountValue);
  };

  const doSave = async (priceValue: number | null, discountValue: number | null) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    const existing = detail.data?.product;
    const body = productWriteBody(isNew ? null : existing, {
      name: form.name.trim(),
      description: form.description.trim() || null,
      imageUrl: form.imageUrl || null,
      basePrice: priceValue,
      prepNotes: form.prepNotes.trim() || null,
      ...discountWriteFields(discount, discountValue),
    });
    try {
      if (isNew) {
        const created = await catalogApi.createProduct(body);
        loadedForm.current = JSON.stringify(form);
        loadedDiscount.current = JSON.stringify(discount);
        setMsg("Food saved. It is not on your menu yet — put it on your menu below, and add sizes or extras if you need them.");
        navigate(`/app/menu/products/${created.id}`, { replace: true });
      } else {
        await catalogApi.updateProduct(id as string, body);
        await afterChange("Food saved.", true);
      }
    } catch (e) {
      setErr(isConcurrencyConflict(e) ? CONFLICT_MESSAGE : problemMessage(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  if (!isNew && detail.isLoading) return <SkeletonPage />;
  if (!isNew && detail.isError) return <ErrorState message={problemMessage(detail.error)} onRetry={() => void detail.refetch()} />;

  return (
    <div>
      <button
        type="button"
        className="mb-2 inline-flex min-h-touch items-center gap-1 font-semibold text-brand"
        onClick={() => (dirty ? setLeaveConfirm(true) : navigate("/app/menu/products"))}
      >
        <ArrowLeft className="h-5 w-5" aria-hidden /> All foods
      </button>
      {unsavedDialog}
      {zeroDialog}
      <ConfirmDialog
        open={leaveConfirm}
        title="Leave without saving?"
        body="You have changes that are not saved yet. If you leave now, they will be lost."
        confirmLabel="Yes, leave"
        destructive
        onClose={() => setLeaveConfirm(false)}
        onConfirm={() => navigate("/app/menu/products")}
      />
      <PageHeader title={isNew ? "Add a food" : "Change food"} subtitle="Basics first, then sizes, add-ons, and where it is sold." />
      <PlanMenuNote />
      <div className="mb-4"><SeeAsCustomerLink /></div>
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? (
        <div className="mb-4">
          <ErrorState message={err} />
          {err === CONFLICT_MESSAGE ? (
            <Button
              variant="outline"
              className="mt-2 min-h-touchlg"
              onClick={() => {
                formLoadedFor.current = null;
                loadedForm.current = null;
                setErr(null);
                void detail.refetch();
              }}
            >
              Reload
            </Button>
          ) : null}
        </div>
      ) : null}
      <section className="mb-6 rounded-2xl border border-line bg-surface p-4 sm:p-5" aria-label="Basics">
        <h2 className="mb-1 text-lg font-bold">Basics</h2>
        <p className="mb-4 text-base text-muted">
          Photo, name and price are enough to start. The group (like Burgers or Drinks) is chosen where the food
          is sold, below — a food can sit in a different group on each menu.
        </p>
        <div className="mb-4">
          <p className="mb-1 text-base font-medium text-ink">Photo <span className="font-normal text-muted">(optional — foods with photos sell more)</span></p>
          <ImageUpload
            id="pimage"
            purpose="menu-item"
            value={form.imageUrl || null}
            onChange={(url) => setForm((f) => ({ ...f, imageUrl: url ?? "" }))}
            onUploadingChange={setPhotoUploading}
            disabled={!canManage}
          />
          {fieldErrors.imageUrl ? <p id="pimage-error" role="alert" className="mt-1 text-sm font-medium text-danger">{fieldErrors.imageUrl}</p> : null}
        </div>
        <Field label="Food name" htmlFor="pname">
          <Input id="pname" maxLength={CATALOG_LIMITS.productName} value={form.name} onChange={set("name")} disabled={!canManage} placeholder="e.g. Chicken Burger" className="min-h-touchlg text-base" aria-invalid={!!fieldErrors.name || undefined} aria-describedby={fieldErrors.name ? "pname-error" : undefined} />
          {fieldErrors.name ? <p id="pname-error" role="alert" className="mt-1 text-sm font-medium text-danger">{fieldErrors.name}</p> : null}
        </Field>
        <DescriptionField id="pdesc" value={form.description} onChange={(v) => setForm((f) => ({ ...f, description: v }))} error={fieldErrors.description} disabled={!canManage} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={`Usual price (${currencyLabel(detail.data?.product.currency)})`} htmlFor="pprice" helper="Used on every menu unless that menu — or a branch — has its own price. Sizes have their own prices. Leave empty if sizes price it.">
            <Input id="pprice" type="number" inputMode="decimal" min={0} step="0.01" value={form.basePrice} onChange={set("basePrice")} disabled={!canManage} className="min-h-touchlg text-base" aria-invalid={!!fieldErrors.basePrice || undefined} aria-describedby={fieldErrors.basePrice ? "pprice-error" : undefined} />
            {fieldErrors.basePrice ? <p id="pprice-error" role="alert" className="mt-1 text-sm font-medium text-danger">{fieldErrors.basePrice}</p> : null}
          </Field>
          <Field label="Note for the kitchen" htmlFor="pprep" optional helper="Only your staff see this. Customers never see it.">
            <Input id="pprep" maxLength={CATALOG_LIMITS.prepNotes} value={form.prepNotes} onChange={set("prepNotes")} disabled={!canManage} placeholder="e.g. Always well done" className="min-h-touchlg text-base" aria-invalid={!!fieldErrors.prepNotes || undefined} aria-describedby={fieldErrors.prepNotes ? "pprep-error" : undefined} />
            {fieldErrors.prepNotes ? <p id="pprep-error" role="alert" className="mt-1 text-sm font-medium text-danger">{fieldErrors.prepNotes}</p> : null}
          </Field>
        </div>
        <DiscountFields
          idPrefix="p"
          draft={discount}
          onChange={setDiscount}
          error={fieldErrors.discount}
          usualPrice={(() => { const v = parseMoney(form.basePrice, { allowEmpty: true }); return "error" in v ? null : v.value; })()}
          currency={detail.data?.product.currency}
          disabled={!canManage}
        />
        {!canManage ? (
          <p className="text-base text-muted">You can look at this food here. Changing it needs menu permission — ask the owner if something needs changing.</p>
        ) : null}
      </section>

      {!isNew && detail.data ? (
        <>
          <VariantsEditor productId={id as string} variants={detail.data.variants} currency={detail.data.product.currency} canManage={canManage} onChanged={afterChange} />
          <ModifierGroupsEditor productId={id as string} groups={detail.data.modifierGroups} currency={detail.data.product.currency} canManage={canManage} onChanged={afterChange} />
          <section aria-label="Where it's sold">
            <h2 className="mb-3 text-lg font-bold">Where it&apos;s sold</h2>
            <PutOnMenu productId={id as string} productName={detail.data.product.name} canManage={canManage} />
            <WhereSold
              productId={id as string}
              productName={detail.data.product.name}
              currency={detail.data.product.currency}
              hasSizes={detail.data.variants.some((v) => v.isActive)}
              canManage={canManage}
              onChanged={afterChange}
            />
          </section>
        </>
      ) : isNew ? (
        <>
          <section id="sizes" className="mb-6 rounded-2xl border border-line bg-surface p-4 sm:p-5">
            <h2 className="mb-1 text-lg font-bold">Sizes</h2>
            <p className="text-base text-muted">Save the food first — then add sizes here, each with its own price (for example Small and Large).</p>
          </section>
          <section id="add-ons" className="mb-6 rounded-2xl border border-line bg-surface p-4 sm:p-5">
            <h2 className="mb-1 text-lg font-bold">Add-ons (extras)</h2>
            <p className="text-base text-muted">After saving, add add-on groups here — for example “Extra cheese” with its extra price, and must-choose groups like a drink choice.</p>
          </section>
        </>
      ) : null}

      {!isNew && canManage && detail.data ? (
        <section className="mb-6 rounded-2xl border border-danger/40 bg-surface p-4 sm:p-5" aria-label="Delete this food">
          <h2 className="mb-1 text-lg font-bold">Delete this food</h2>
          <p className="mb-3 text-base text-muted">
            Removes it from your menus with its sizes and add-ons. A food that was ordered before
            cannot be deleted — turn it off instead.
          </p>
          <Button variant="destructive" className="min-h-touchlg" disabled={busy} onClick={() => setDeleteOpen(true)}>
            Delete {detail.data.product.name}
          </Button>
        </section>
      ) : null}
      <DeleteProductDialog
        product={deleteOpen && detail.data ? detail.data.product : null}
        onClose={() => setDeleteOpen(false)}
        onDone={(result) => {
          if (result.kind === "deleted") {
            loadedForm.current = JSON.stringify(form);
            loadedDiscount.current = JSON.stringify(discount);
            void invalidateCatalogAndStorefront(queryClient);
            navigate("/app/menu/products");
            return;
          }
          if (result.isError) { setErr(result.message); setMsg(null); }
          else { setMsg(result.message); setErr(null); }
          void invalidateCatalogAndStorefront(queryClient).then(() => detail.refetch());
        }}
      />
      {canManage ? (
        <div
          role="region"
          aria-label="Save this food"
          className="sticky bottom-20 z-20 flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-surface p-3 shadow-lg md:bottom-4"
        >
          <span className="min-w-0 flex-1 basis-40 text-base">
            {busy ? (
              <span className="font-semibold">Saving…</span>
            ) : photoUploading ? (
              <span className="font-semibold">Photo sending…</span>
            ) : dirty ? (
              <>
                <span className="font-bold">Unsaved food-detail changes</span>
                <span className="block text-sm text-muted">Tap Save food to keep them. Sizes and extras save with their own buttons.</span>
              </>
            ) : (
              <span className="text-muted">
                Food details saved.
                <span className="block text-sm">Sizes and extras save with their own buttons.</span>
              </span>
            )}
          </span>
          <Button
            size="lg"
            className="min-h-touchxl flex-1 sm:flex-none"
            onClick={() => void save()}
            disabled={busy || photoUploading}
          >
            {busy ? "Saving…" : photoUploading ? "Photo sending…" : "Save food"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * "Where it's sold" placements for one food: every menu/group it sits on,
 * the order ways (channels) per placement, and per-branch price /
 * sold-here differences — including removing a branch difference through
 * the backend DELETE branch-overrides endpoint (clearBranchOverride).
 * Changes republish already-live menus through onChanged (FE-01); draft
 * menus stay not live until "Put live now" in the builder.
 */
export function WhereSold({
  productId,
  productName,
  currency,
  hasSizes = false,
  canManage,
  onChanged,
}: {
  productId: string;
  productName: string;
  currency?: string;
  /** Active sizes price this food; a branch price cannot change what
   *  customers pay (the size price wins), so it is disabled here. */
  hasSizes?: boolean;
  canManage: boolean;
  onChanged: OnChanged;
}) {
  const containing = useQuery({
    queryKey: ["catalog", "product-menus", productId],
    queryFn: () => catalogApi.listMenusContainingProduct(productId),
  });
  const branches = useQuery({
    queryKey: ["store", "branches", "summary"],
    queryFn: storeApi.listBranchSummaries,
  });
  const menus = containing.data ?? [];
  const details = useQueries({
    queries: menus.map((m) => ({
      queryKey: ["catalog", "menu", m.id],
      queryFn: () => catalogApi.getMenu(m.id),
    })),
  });
  const placements: {
    menuName: string;
    isPublished: boolean;
    groupName: string | null;
    branchIds: string[];
    item: MenuItemDto;
  }[] = [];
  details.forEach((q, idx) => {
    const menu = menus[idx];
    if (!q.data || !menu) return;
    for (const item of q.data.items.filter((i) => i.productId === productId)) {
      placements.push({
        menuName: menu.name,
        isPublished: menu.isPublished,
        groupName: q.data.sections.find((sec) => sec.id === item.sectionId)?.name ?? null,
        branchIds: q.data.branchIds ?? [],
        item,
      });
    }
  });
  const overrideQueries = useQueries({
    queries: placements.map(({ item }) => ({
      queryKey: ["catalog", "branch-overrides", item.menuId, item.id],
      queryFn: () => catalogApi.listBranchOverrides(item.menuId, item.id),
    })),
  });
  const [err, setErr] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, { price: string; isAvailable: boolean }>>({});
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();
  const branchList = branches.data ?? [];

  const act = async (fn: () => Promise<unknown>, ok: string): Promise<boolean> => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    setErr(null);
    try {
      await fn();
      await onChanged(ok);
      return true;
    } catch (e) {
      setErr(isConcurrencyConflict(e) ? CONFLICT_MESSAGE : problemMessage(e));
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  if (containing.isLoading) return <p className="mb-6 text-base text-muted">Loading where this food is sold…</p>;
  if (containing.isError)
    return (
      <div className="mb-6">
        <ErrorState message="Where this food is sold could not be loaded." onRetry={() => void containing.refetch()} />
      </div>
    );
  // Never claim "not on any menu" while the menu-detail reads are still
  // loading or have failed — placements are only known once they land.
  const detailsLoading = details.some((q) => q.isLoading);
  const detailsFailed = details.some((q) => q.isError);
  if (placements.length === 0) {
    if (detailsLoading)
      return (
        <p className="mb-6 text-base text-muted" role="status">
          Loading where this food is sold…
        </p>
      );
    if (detailsFailed)
      return (
        <div className="mb-6">
          <ErrorState
            message="Where this food is sold could not be loaded, so it is not shown as missing from every menu."
            onRetry={() => details.forEach((q) => q.isError && void q.refetch())}
          />
        </div>
      );
    return (
      <p className="mb-6 rounded-2xl border border-line bg-surface p-4 text-base text-muted">
        This food is not on any menu yet, so customers cannot order it. Put it on a menu above.
      </p>
    );
  }

  const channels: { key: "dineIn" | "takeaway" | "delivery" | "whatsAppOrdering"; label: string }[] = [
    { key: "dineIn", label: "At a table (dine-in)" },
    { key: "takeaway", label: "Takeaway" },
    { key: "delivery", label: "Home delivery" },
    { key: "whatsAppOrdering", label: "On WhatsApp" },
  ];

  return (
    <div className="mb-6 space-y-4">
      {err ? <ErrorState message={err} /> : null}
      {detailsLoading || detailsFailed ? (
        <p className="rounded-2xl border border-warning/50 bg-warning/10 p-4 text-base" role="alert">
          {detailsFailed
            ? "Some menus could not be checked, so this list may be missing a place where this food is sold."
            : "Still checking some menus — this list may grow in a moment."}{" "}
          {detailsFailed ? (
            <button
              type="button"
              className="font-semibold text-brand underline min-h-touchlg"
              onClick={() => details.forEach((q) => q.isError && void q.refetch())}
            >
              Try again
            </button>
          ) : null}
        </p>
      ) : null}
      {branches.isError ? (
        <p className="rounded-2xl border border-warning/50 bg-warning/10 p-4 text-base" role="alert">
          Branch differences cannot be shown — your sign-in cannot list branches. The menu places below still work.
        </p>
      ) : null}
      {placements.map(({ menuName, isPublished, groupName, branchIds, item }, placementIdx) => {
        const overrides = overrideQueries[placementIdx]?.data ?? [];
        const overridesReady = !overrideQueries[placementIdx]?.isLoading && !overrideQueries[placementIdx]?.isError;
        // Only branches this menu serves (empty branchIds = every branch,
        // as in the Menu builder) — a branch price/sold-here row for a
        // branch the menu never shows at would change nothing.
        const servedBranches =
          branchIds.length === 0 ? branchList : branchList.filter((b) => branchIds.includes(b.id));
        const servedOverrides = overrides.filter((o) => servedBranches.some((b) => b.id === o.branchId));
        return (
          <section key={item.id} className="rounded-2xl border border-line bg-surface p-4 sm:p-5" aria-label={`${productName} on ${menuName}`}>
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold">
                {menuName} · {groupName ?? "No group"}
              </h3>
              <Badge tone={isPublished ? "success" : "warning"}>{isPublished ? "Live" : "Not live yet"}</Badge>
              <Badge tone={item.isAvailable ? "success" : "warning"}>{item.isAvailable ? "Available" : "Sold out"}</Badge>
            </div>
            <p className="mb-3 text-sm text-muted">
              {item.price != null
                ? `Price on this menu: ${money(item.price, item.currency ?? currency)}.`
                : "Uses the usual price on this menu."}{" "}
              Change the group, menu price or sold-out switch in the menu builder.
            </p>
            <p className="mb-1 text-base font-semibold">Customers can order this food:</p>
            <div className="grid sm:grid-cols-2">
              {channels.map(({ key, label }) => (
                <span key={key} className="flex items-center justify-between gap-2">
                  <span className="text-base">{label}</span>
                  {canManage ? (
                    <AvailabilitySwitch
                      checked={item[key]}
                      subject={`${label} for ${productName} on ${menuName}`}
                      onLabel="On"
                      offLabel="Off"
                      busy={busy}
                      onToggle={() =>
                        void act(
                          () =>
                            catalogApi.updateItem(item.menuId, item.id, {
                              sectionId: item.sectionId ?? null,
                              price: item.price ?? null,
                              description: item.description ?? null,
                              displayOrder: item.displayOrder,
                              isAvailable: item.isAvailable,
                              dineIn: item.dineIn,
                              takeaway: item.takeaway,
                              whatsAppOrdering: item.whatsAppOrdering,
                              delivery: item.delivery,
                              [key]: !item[key],
                              concurrencyStamp: item.concurrencyStamp ?? null,
                            }),
                          `${label} turned ${item[key] ? "off" : "on"} for ${productName} on ${menuName}.`,
                        )
                      }
                    />
                  ) : (
                    <Badge tone={item[key] ? "success" : "neutral"}>{item[key] ? "On" : "Off"}</Badge>
                  )}
                </span>
              ))}
            </div>
            {servedBranches.length > 1 || servedOverrides.length > 0 ? (
              <div className="mt-4 border-t border-line pt-3">
                <p className="mb-1 text-base font-semibold">Different at a branch?</p>
                <p className="mb-3 text-sm text-muted">
                  Only fill a branch in if its price or sold-here is different. Removing the difference puts the
                  branch back to the shared price
                  {item.isAvailable
                    ? " and selling like everywhere else."
                    : " — this food is sold out on the shared menu, so it stays not selling everywhere until it is turned back on there."}
                  {branchIds.length > 0
                    ? " Branches this menu does not show at are not listed."
                    : ""}
                  {hasSizes
                    ? " This food has sizes: customers pay the size price they pick, the same at every branch, so a branch price would not change what they pay — only sold-here can differ."
                    : ""}
                </p>
                {!overridesReady ? <p className="text-sm text-muted">Loading branch differences…</p> : null}
                <ul className="space-y-3">
                  {servedBranches.map((branch) => {
                    const existing = overrides.find((o) => o.branchId === branch.id);
                    const draftKey = `${item.id}:${branch.id}`;
                    const draft = drafts[draftKey] ?? {
                      price: existing?.price == null ? "" : String(existing.price),
                      isAvailable: existing?.isAvailable ?? true,
                    };
                    const setDraft = (patch: Partial<{ price: string; isAvailable: boolean }>) =>
                      setDrafts((d) => ({ ...d, [draftKey]: { ...draft, ...patch } }));
                    const saveBranch = () => {
                      // Sized food: the size price wins, so never send a
                      // branch price (saving also clears an old one).
                      const shaped = buildOverridePayload(hasSizes ? "" : draft.price, draft.isAvailable);
                      if ("error" in shaped) {
                        setErr(shaped.error);
                        return;
                      }
                      const doSave = () =>
                        void act(async () => {
                          if (isRedundantOverride(shaped.payload)) {
                            if (existing)
                              await catalogApi.clearBranchOverride(item.menuId, item.id, branch.id, existing.concurrencyStamp);
                          } else {
                            await catalogApi.setBranchOverride(item.menuId, item.id, branch.id, {
                              ...shaped.payload,
                              ...(existing?.concurrencyStamp ? { concurrencyStamp: existing.concurrencyStamp } : {}),
                            });
                          }
                        }, `${productName} at ${branch.name} saved.`);
                      if (shaped.payload.price === 0) {
                        confirmZero(`${productName} will be free at ${branch.name}. Is that right?`, doSave);
                        return;
                      }
                      doSave();
                    };
                    return (
                      <li key={branch.id} className="rounded-xl border border-line p-3">
                        <p className="mb-2 text-base font-semibold">
                          {branch.name}
                          {overrideDiffers(existing) ? <Badge tone="info" className="ms-2">Different here</Badge> : null}
                        </p>
                        {canManage ? (
                          <div className="flex flex-wrap items-end gap-2">
                            <label className="block">
                              <span className="mb-1 block text-sm font-medium">Price at {branch.name} (optional)</span>
                              <Input
                                aria-label={`Price for ${productName} at ${branch.name}`}
                                type="number"
                                inputMode="decimal"
                                min={0}
                                step="0.01"
                                value={hasSizes ? "" : draft.price}
                                placeholder={hasSizes ? "Size price applies" : "Same as shared"}
                                disabled={!overridesReady || busy || hasSizes}
                                onChange={(e) => setDraft({ price: e.target.value })}
                                className="min-h-touchlg max-w-[180px] text-base"
                              />
                            </label>
                            <AvailabilitySwitch
                              checked={draft.isAvailable}
                              subject={`${productName} at ${branch.name}`}
                              onLabel="Sold here"
                              offLabel="Not sold here"
                              disabled={!overridesReady}
                              busy={busy}
                              onToggle={() => setDraft({ isAvailable: !draft.isAvailable })}
                            />
                            <Button className="min-h-touchlg" disabled={!overridesReady || busy} onClick={saveBranch}>
                              Save for {branch.name}
                            </Button>
                            {existing && overrideDiffers(existing) ? (
                              <Button
                                variant="ghost"
                                className="min-h-touchlg"
                                disabled={!overridesReady || busy}
                                aria-label={`Remove the branch difference for ${productName} at ${branch.name}`}
                                onClick={() =>
                                  void act(
                                    () =>
                                      catalogApi.clearBranchOverride(
                                        item.menuId,
                                        item.id,
                                        branch.id,
                                        existing.concurrencyStamp,
                                      ),
                                    item.isAvailable
                                      ? `${productName} at ${branch.name} is back to the shared price and selling like everywhere else.`
                                      : `${productName} at ${branch.name} is back to the shared price. It is sold out on the shared menu, so it is not selling at any branch until it is turned back on there.`,
                                  ).then((ok) => {
                                    if (ok) setDraft({ price: "", isAvailable: true });
                                  })
                                }
                              >
                                Remove branch difference
                              </Button>
                            ) : null}
                          </div>
                        ) : (
                          <p className="text-base text-muted">
                            {existing && overrideDiffers(existing)
                              ? `${existing.price != null ? `Price here ${money(existing.price, item.currency ?? currency)}` : "Shared price"} · ${existing.isAvailable ? "Sold here" : "Not sold here"}`
                              : "Same as the shared menu."}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}
          </section>
        );
      })}
      {zeroDialog}
    </div>
  );
}
