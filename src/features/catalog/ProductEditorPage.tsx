import { useEffect, useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, SkeletonPage, Switch } from "@/components/ui/misc";
import { ConfirmDialog, Field, PageHeader, ErrorState, SuccessNote, problemMessage, SaveStatus } from "@/components/shared";
import { StickyActionBar, stickyActionBarContentClass } from "@/components/shared/guidance";
import { money } from "@/lib/format";
import { usePermissions } from "@/lib/auth/useSession";
import { ImageUpload } from "@/features/media/ImageUpload";
import { storeApi } from "@/features/store-admin/api";
import { DealsPlanNote, PlanMenuNote, useDealsNotEntitled, useMenuPlanBlocked } from "./PlanMenuNote";
import {
  catalogApi,
  productWriteBody,
  publishAffectedMenusForProduct,
  publishOutcomeNote,
  type MenuItemDto,
  type VariantDto,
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
  plainPriceLabel,
  validateProductFields,
  type DealComponentDraft,
  type DiscountDraft,
} from "./menuLogic";
import { DealBadge, DealComponentsEditor, DeleteProductDialog, DescriptionField, DiscountFields } from "./productForm";
import { AvailabilitySwitch, invalidateCatalogAndStorefront, OptionalDisclosure, SeeAsCustomerLink, useUnsavedGuard, useZeroPriceConfirm } from "./catalogUi";
import { CONFLICT_MESSAGE, isConcurrencyConflict } from "./menuLogic";
import { PutOnMenu } from "./PutOnMenu";
import { BranchSizePriceRows } from "./BranchSizePrices";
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
  const [searchParams] = useSearchParams();
  const isNew = !id || id === "new";
  // A new deal starts here (?deal=1 from All foods); an existing deal is
  // whatever the backend says. Same editor either way — no second flow.
  const newIsDeal = isNew && searchParams.get("deal") === "1";
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { canTenant } = usePermissions();
  // Backend catalog writes require catalog.manage; anything else
  // must not render actions the server would refuse.
  const planBlocked = useMenuPlanBlocked();
  // catalog.deals: a NEW deal pauses when the plan is known to exclude
  // deals (the note below says why); changing an existing deal — and
  // every food — stays open.
  const dealsNotEntitled = useDealsNotEntitled();
  const canManage =
    canTenant(PERM.catalogManage) && !planBlocked && !(newIsDeal && dealsNotEntitled);
  const detail = useQuery({
    queryKey: ["catalog", "product-detail", id],
    queryFn: () => catalogApi.getProductDetail(id as string),
    enabled: !isNew,
  });
  const [form, setForm] = useState({ name: "", description: "", imageUrl: "", basePrice: "", prepNotes: "" });
  const [discount, setDiscount] = useState<DiscountDraft>({ ...NO_DISCOUNT });
  const loadedDiscount = useRef<string>(JSON.stringify(NO_DISCOUNT));
  const [dealComponents, setDealComponents] = useState<DealComponentDraft[]>([]);
  const loadedComponents = useRef<string>("[]");
  const [selling, setSelling] = useState(true);
  const loadedSelling = useRef<boolean>(true);
  const isDeal = newIsDeal || !!detail.data?.product.isDeal;
  const allProducts = useQuery({
    queryKey: ["catalog", "products", "all"],
    queryFn: () => catalogApi.listAllProducts(),
    enabled: isDeal,
  });
  const [deleteOpen, setDeleteOpen] = useState(false);
  // Owner rule 2026-12-16: without a group, do not create/add a food.
  // A new food here picks (or makes) its group on the main menu first.
  const [newGroupId, setNewGroupId] = useState("");
  const [newGroupName, setNewGroupName] = useState<string | null>(null);
  const defaultMenu = useQuery({
    queryKey: ["catalog", "menu", "default"],
    queryFn: () => catalogApi.getDefaultMenu(),
    enabled: isNew,
  });
  const defaultMenuDetail = useQuery({
    queryKey: ["catalog", "menu", defaultMenu.data?.id],
    queryFn: () => catalogApi.getMenu(defaultMenu.data?.id as string),
    enabled: isNew && !!defaultMenu.data,
  });
  const newFoodGroups = (defaultMenuDetail.data?.sections ?? []).filter((sec) => sec.isActive);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  // MVP-13: a new food/deal creation remembers what already succeeded,
  // so a retry after a lost response finishes the remaining steps
  // instead of creating a second food.
  const createdRef = useRef<{ productId: string; sectionId: string | null; placed: boolean; deactivated: boolean } | null>(null);
  // A new group made for this food, remembered even if the food
  // create then fails, so a retry reuses it instead of remaking it.
  const createdSectionIdRef = useRef<string | null>(null);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [leaveConfirm, setLeaveConfirm] = useState(false);
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();
  const loadedForm = useRef<string | null>(null);
  const dirty =
    (loadedForm.current !== null && JSON.stringify(form) !== loadedForm.current) ||
    JSON.stringify(discount) !== loadedDiscount.current ||
    (isDeal &&
      (JSON.stringify(dealComponents) !== loadedComponents.current || selling !== loadedSelling.current));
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
      const loadedComps: DealComponentDraft[] = (p.dealComponents ?? []).map((c) => ({
        componentProductId: c.componentProductId,
        componentName: c.componentName ?? null,
        quantity: c.quantity,
      }));
      loadedComponents.current = JSON.stringify(loadedComps);
      setDealComponents(loadedComps);
      loadedSelling.current = p.isActive;
      setSelling(p.isActive);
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
      loadedComponents.current = JSON.stringify(dealComponents);
      loadedSelling.current = selling;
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
      priceLabel: isDeal ? "deal price" : "price",
      imageUrl: form.imageUrl,
      discount,
      isDeal,
      dealComponents,
      dealSelfProductId: isNew ? null : id,
    });
    const prepProblem =
      form.prepNotes.trim().length > CATALOG_LIMITS.prepNotes
        ? `The kitchen note is too long — please keep it under ${CATALOG_LIMITS.prepNotes} characters.`
        : null;
    const groupProblem = isNew
      ? newGroupName !== null
        ? newGroupName.trim()
          ? null
          : "Write the new group's name, or pick a group above."
        : newGroupId
          ? null
          : "Pick a group for this food, or make a new group."
      : null;
    const nextFieldErrors: Record<string, string> = {
      ...(groupProblem ? { group: groupProblem } : {}),
      ...(validated.errors.name ? { name: validated.errors.name } : {}),
      ...(validated.errors.description ? { description: validated.errors.description } : {}),
      ...(validated.errors.price ? { basePrice: validated.errors.price } : {}),
      ...(validated.errors.imageUrl ? { imageUrl: validated.errors.imageUrl } : {}),
      ...(validated.errors.discount ? { discount: validated.errors.discount } : {}),
      ...(validated.errors.dealComponents ? { dealComponents: validated.errors.dealComponents } : {}),
      ...(prepProblem ? { prepNotes: prepProblem } : {}),
    };
    setFieldErrors(nextFieldErrors);
    if (Object.keys(nextFieldErrors).length > 0) {
      setErr("Please fix the marked fields below, then save again.");
      const firstId = ["pname", "pdesc", "pprice", "pgroup", "p-deal-search", "p-discount-value", "pprep"].find((fid) =>
        fid === "pname" ? nextFieldErrors.name
        : fid === "pdesc" ? nextFieldErrors.description
        : fid === "pprice" ? nextFieldErrors.basePrice
        : fid === "pgroup" ? nextFieldErrors.group
        : fid === "p-deal-search" ? nextFieldErrors.dealComponents
        : fid === "p-discount-value" ? nextFieldErrors.discount
        : nextFieldErrors.prepNotes,
      );
      if (firstId) document.getElementById(firstId)?.focus();
      return;
    }
    const parsedPrice = { value: validated.priceValue };
    if (parsedPrice.value === 0) {
      confirmZero(
        isDeal
          ? `${form.name.trim() || "This deal"} will be free for customers. Is that right?`
          : `${form.name.trim() || "This food"} will be free for customers wherever it has no sizes. Is that right?`,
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
      isDeal,
      dealComponents: isDeal
        ? dealComponents.map((c) => ({ componentProductId: c.componentProductId, quantity: c.quantity }))
        : [],
    });
    try {
      if (isNew) {
        // F-01: resolve the main menu and the group first — the
        // group rides the create and placement is atomic, so there
        // is no addItem after (re-adding the same group 409s).
        const menuId = defaultMenu.data?.id ?? (await catalogApi.getDefaultMenu()).id;
        let sectionId: string;
        if (newGroupName !== null) {
          if (!createdSectionIdRef.current) {
            const section = await catalogApi.createSection(menuId, {
              name: newGroupName.trim(),
              displayOrder: (defaultMenuDetail.data?.sections ?? []).length,
            });
            createdSectionIdRef.current = section.id;
          }
          sectionId = createdSectionIdRef.current;
        } else {
          sectionId = newGroupId;
        }
        // Retry-safe: reuse the food a previous attempt already made
        // (updating it with the current form), never create a duplicate.
        let createdId = createdRef.current?.productId;
        if (createdId) {
          await catalogApi.updateProduct(createdId, body);
        } else {
          const created = await catalogApi.createProduct({ ...body, sectionId });
          createdId = created.id;
          createdRef.current = { productId: createdId, sectionId, placed: true, deactivated: false };
        }
        const progress = createdRef.current!;
        if (isDeal && !selling && !progress.deactivated) {
          await catalogApi.deactivateProduct(createdId);
          progress.deactivated = true;
        }
        // Retry with a different group than the create placed it in:
        // move the placement (or place a pre-atomic-placement food).
        if (progress.sectionId !== sectionId || !progress.placed) {
          const fresh = await catalogApi.getMenu(menuId);
          const placed = fresh.items.find((i) => i.productId === createdId);
          if (!placed) {
            await catalogApi.addItem(menuId, {
              productId: createdId,
              sectionId,
              price: null,
              description: null,
              displayOrder: fresh.items.filter((i) => i.sectionId === sectionId).length,
              isAvailable: true,
              dineIn: true,
              takeaway: true,
              whatsAppOrdering: true,
              delivery: true,
            });
          } else if ((placed.sectionId ?? null) !== sectionId) {
            await catalogApi.updateItem(menuId, placed.id, {
              sectionId,
              price: placed.price ?? null,
              description: placed.description ?? null,
              displayOrder: fresh.items.filter((i) => i.sectionId === sectionId && i.id !== placed.id).length,
              isAvailable: placed.isAvailable,
              dineIn: placed.dineIn,
              takeaway: placed.takeaway,
              whatsAppOrdering: placed.whatsAppOrdering,
              delivery: placed.delivery,
              concurrencyStamp: placed.concurrencyStamp ?? null,
            });
          }
          progress.sectionId = sectionId;
          progress.placed = true;
        }
        const created = { id: createdId };
        loadedForm.current = JSON.stringify(form);
        loadedDiscount.current = JSON.stringify(discount);
        loadedComponents.current = JSON.stringify(dealComponents);
        loadedSelling.current = selling;
        setMsg(
          isDeal
            ? `Deal saved${selling ? "" : ", turned off"} and put on your menu in its group.`
            : "Food saved and put on your menu in its group. Add sizes or extra choices below if you need them.",
        );
        navigate(`/app/menu/products/${created.id}`, { replace: true });
      } else {
        await catalogApi.updateProduct(id as string, body);
        if (isDeal && selling !== loadedSelling.current) {
          if (selling) await catalogApi.activateProduct(id as string);
          else await catalogApi.deactivateProduct(id as string);
        }
        await afterChange(isDeal ? "Deal saved." : "Food saved.", true);
      }
    } catch (e) {
      setErr(
        createdRef.current && isNew
          ? `${problemMessage(e)} Your ${isDeal ? "deal" : "food"} was already made — tap Save again to finish putting it on the menu. It will not be made twice.`
          : isConcurrencyConflict(e)
            ? CONFLICT_MESSAGE
            : problemMessage(e),
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  if (!isNew && detail.isLoading) return <SkeletonPage />;
  if (!isNew && detail.isError) return <ErrorState message={problemMessage(detail.error)} onRetry={() => void detail.refetch()} />;

  return (
    <div className={canManage ? stickyActionBarContentClass : undefined}>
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
      <PageHeader
        title={isNew ? (isDeal ? "Add a deal" : "Add your food item") : isDeal ? "Change deal" : "Change food"}
        scope="Whole shop — one menu, branch prices can differ"
        subtitle={
          isDeal
            ? "Foods sold together for one price."
            : isNew
              ? "Add a food item so customers can see it in your menu. Name, group and price are enough to start."
              : undefined
        }
      />
      {isDeal && detail.data ? (
        <p className="mb-2"><DealBadge product={detail.data.product} /></p>
      ) : null}
      <PlanMenuNote />
      {newIsDeal ? <DealsPlanNote /> : null}
      <div className="mb-2"><SeeAsCustomerLink /></div>
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? (
        <div className="mb-4">
          <ErrorState message={err} />
          {err === CONFLICT_MESSAGE ? (
            <Button
              variant="outline"
              className="mt-2"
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
      <section className="mb-4 rounded-card border border-line bg-surface p-3.5 sm:p-4" aria-label="Basics">
        <h2 className="mb-2 text-base font-bold sm:text-base">Basics</h2>
        <Field label={isDeal ? "Deal name" : "Food name"} htmlFor="pname" example={isDeal ? "Burger Deal" : "Chicken Burger"}>
          <Input id="pname" maxLength={CATALOG_LIMITS.productName} value={form.name} onChange={set("name")} disabled={!canManage} aria-invalid={!!fieldErrors.name || undefined} aria-describedby={fieldErrors.name ? "pname-error" : undefined} />
          {fieldErrors.name ? <p id="pname-error" role="alert" className="mt-1 text-sm font-medium text-danger">{fieldErrors.name}</p> : null}
        </Field>
        {isNew ? (
          <Field label="Group" htmlFor="pgroup" helper="Every food needs a group." error={fieldErrors.group}>
            <Select
              id="pgroup"
              value={newGroupName !== null ? "__new" : newGroupId}
              onChange={(e) => {
                if (e.target.value === "__new") { setNewGroupName(""); }
                else { setNewGroupName(null); setNewGroupId(e.target.value); }
              }}
              className="max-w-[280px]"
              disabled={!canManage || defaultMenuDetail.isLoading}
            >
              <option value="">Pick a group</option>
              {newFoodGroups.map((g) => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
              <option value="__new">+ New group</option>
            </Select>
            {newGroupName !== null ? (
              <Input
                id="pgroup-name"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                placeholder="New group name, e.g. Burgers"
                className="mt-2 max-w-[280px]"
                disabled={!canManage}
              />
            ) : null}
            {newFoodGroups.length === 0 && !defaultMenuDetail.isLoading && newGroupName === null ? (
              <p className="mt-1 text-sm text-muted">No groups yet — choose “+ New group” and write a group name.</p>
            ) : null}
          </Field>
        ) : null}
        <Field label={plainPriceLabel(detail.data?.product.currency, isDeal)} htmlFor="pprice" example="450" helper={isDeal ? undefined : "Leave empty if sizes have the prices."}>
          <Input id="pprice" type="number" inputMode="decimal" min={0} step="0.01" value={form.basePrice} onChange={set("basePrice")} disabled={!canManage} aria-invalid={!!fieldErrors.basePrice || undefined} aria-describedby={fieldErrors.basePrice ? "pprice-error" : undefined} />
          {fieldErrors.basePrice ? <p id="pprice-error" role="alert" className="mt-1 text-sm font-medium text-danger">{fieldErrors.basePrice}</p> : null}
        </Field>
        {isDeal ? (
          <>
            <DealComponentsEditor
              idPrefix="p"
              components={dealComponents}
              onChange={setDealComponents}
              products={allProducts.data ?? []}
              error={fieldErrors.dealComponents}
              dealPrice={(() => { const v = parseMoney(form.basePrice, { allowEmpty: true }); return "error" in v ? null : v.value; })()}
              discount={discount}
              currency={detail.data?.product.currency}
              disabled={!canManage}
              excludeProductId={isNew ? null : id}
            />
            <div className="mb-1">
              <Switch label="Selling this deal" checked={selling} disabled={!canManage} onChange={setSelling} />
              <p className="text-sm text-muted">
                {selling ? "Customers can order this deal." : "Turned off: customers will not see this deal until you turn it on."}
              </p>
            </div>
          </>
        ) : null}
        <OptionalDisclosure
          summary="Description & photo"
          hint="(optional)"
          defaultOpen={Boolean(form.description || form.imageUrl || fieldErrors.description || fieldErrors.imageUrl)}
          className="mb-2.5"
        >
          <DescriptionField id="pdesc" value={form.description} onChange={(v) => setForm((f) => ({ ...f, description: v }))} error={fieldErrors.description} disabled={!canManage} />
          <div className="mb-1">
            <p className="mb-1 text-sm font-semibold text-ink">Photo <span className="font-normal text-muted">(optional)</span></p>
            <ImageUpload
              id="pimage"
              purpose="menu-item"
              value={form.imageUrl || null}
              onChange={(url) => setForm((f) => ({ ...f, imageUrl: url ?? "" }))}
              onUploadingChange={setPhotoUploading}
              disabled={!canManage}
              collapsible
            />
            {fieldErrors.imageUrl ? <p id="pimage-error" role="alert" className="mt-1 text-sm font-medium text-danger">{fieldErrors.imageUrl}</p> : null}
          </div>
        </OptionalDisclosure>
        <OptionalDisclosure
          summary="More options"
          hint="(discount, kitchen note)"
          defaultOpen={Boolean(discount.enabled || form.prepNotes || fieldErrors.discount || fieldErrors.prepNotes)}
          className="mb-2"
        >
          <Field label="Note for the kitchen" htmlFor="pprep" optional helper="Staff only.">
            <Input id="pprep" maxLength={CATALOG_LIMITS.prepNotes} value={form.prepNotes} onChange={set("prepNotes")} disabled={!canManage} placeholder="e.g. Always well done" aria-invalid={!!fieldErrors.prepNotes || undefined} aria-describedby={fieldErrors.prepNotes ? "pprep-error" : undefined} />
            {fieldErrors.prepNotes ? <p id="pprep-error" role="alert" className="mt-1 text-sm font-medium text-danger">{fieldErrors.prepNotes}</p> : null}
          </Field>
          <DiscountFields
            idPrefix="p"
            draft={discount}
            onChange={setDiscount}
            error={fieldErrors.discount}
            usualPrice={(() => { const v = parseMoney(form.basePrice, { allowEmpty: true }); return "error" in v ? null : v.value; })()}
            currency={detail.data?.product.currency}
            disabled={!canManage}
          />
        </OptionalDisclosure>
        {!canManage && !(newIsDeal && dealsNotEntitled) ? (
          <p className="text-sm text-muted">You can look here. Changing needs menu permission.</p>
        ) : null}
      </section>

      {!isNew && detail.data ? (
        <>
          {isDeal ? null : (
            <>
              <VariantsEditor productId={id as string} variants={detail.data.variants} currency={detail.data.product.currency} canManage={canManage} onChanged={afterChange} />
              <ModifierGroupsEditor productId={id as string} groups={detail.data.modifierGroups} currency={detail.data.product.currency} canManage={canManage} onChanged={afterChange} />
            </>
          )}
          <section aria-label="Where it's sold">
            <h2 className="mb-2 text-base font-bold sm:text-base">Where it&apos;s sold</h2>
            <PutOnMenu productId={id as string} productName={detail.data.product.name} canManage={canManage} />
            <WhereSold
              productId={id as string}
              productName={detail.data.product.name}
              currency={detail.data.product.currency}
              foodPrice={detail.data.product.basePrice ?? null}
              saveFirst={dirty}
              hasSizes={detail.data.variants.some((v) => v.isActive)}
              sizes={detail.data.variants}
              canManage={canManage}
              onChanged={afterChange}
            />
          </section>
        </>
      ) : isNew && isDeal ? (
        <p className="mb-4 text-sm text-muted">Save the deal, then put it on your menu below.</p>
      ) : isNew ? (
        <>
          <p className="mb-4 text-sm text-muted">Save the food first — then add sizes and extra choices here.</p>
        </>
      ) : null}

      {!isNew && canManage && detail.data ? (
        <section className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-card border border-danger/40 bg-surface px-3.5 py-2.5" aria-label={isDeal ? "Delete this deal" : "Delete this food"}>
          <h2 className="text-sm font-bold">{isDeal ? "Delete this deal" : "Delete this food"}</h2>
          <Button variant="destructive" size="compact" disabled={busy} onClick={() => setDeleteOpen(true)}>
            Delete {detail.data.product.name}
          </Button>
        </section>
      ) : null}
      <DeleteProductDialog
        product={deleteOpen && detail.data ? detail.data.product : null}
        onClose={() => setDeleteOpen(false)}
        onDone={() => {
          loadedForm.current = JSON.stringify(form);
          loadedDiscount.current = JSON.stringify(discount);
          void invalidateCatalogAndStorefront(queryClient);
          navigate("/app/menu/products");
        }}
      />
      {canManage ? (
        <StickyActionBar
          label={isDeal ? "Save this deal" : "Save this food"}
          status={<span className="min-w-0 flex-1 basis-40">
            {photoUploading && !busy ? (
              <span className="font-semibold">Photo sending…</span>
            ) : (
              <>
                {/* A new food/deal is not persisted until save succeeds
                    (then this page navigates to the saved food), so it
                    must never read "saved" here: pristine shows no
                    status, typed work shows unsaved, saving shows saving.
                    A persisted food with no edits truthfully reads saved. */}
                {busy || dirty || !isNew ? (
                  <SaveStatus
                    state={busy ? "saving" : dirty ? "unsaved" : "saved"}
                    what={isDeal ? "Deal" : "Food details"}
                  />
                ) : null}
                {!isDeal ? (
                  <span className="block text-sm text-muted">Sizes and extras save with their own buttons.</span>
                ) : null}
              </>
            )}
          </span>}
        >
          <Button
            size="lg"
            className="flex-1 sm:flex-none"
            onClick={() => void save()}
            disabled={busy || photoUploading}
          >
            {busy ? "Saving…" : photoUploading ? "Photo sending…" : isDeal ? "Save deal" : "Save food"}
          </Button>
        </StickyActionBar>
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
  foodPrice = null,
  saveFirst = false,
  hasSizes = false,
  sizes = [],
  canManage,
  onChanged,
}: {
  productId: string;
  productName: string;
  currency?: string;
  /** The saved one price, for the different-menu-price note. */
  foodPrice?: number | null;
  /** Unsaved edits above: save before clearing a menu-only price. */
  saveFirst?: boolean;
  /** Active sizes price this food; the single branch price is disabled
   *  and each size carries its own branch price instead (Q-09). */
  hasSizes?: boolean;
  sizes?: VariantDto[];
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
      <p className="mb-6 rounded-card border border-line bg-surface p-4 text-base text-muted">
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
        <p className="rounded-card border border-warning/50 bg-warning/10 p-4" role="alert">
          {detailsFailed
            ? "Some menus could not be checked, so this list may be missing a place where this food is sold."
            : "Still checking some menus — this list may grow in a moment."}{" "}
          {detailsFailed ? (
            <button
              type="button"
              className="font-semibold text-brand underline"
              onClick={() => details.forEach((q) => q.isError && void q.refetch())}
            >
              Try again
            </button>
          ) : null}
        </p>
      ) : null}
      {branches.isError ? (
        <p className="rounded-card border border-warning/50 bg-warning/10 p-4" role="alert">
          Branch prices cannot be shown — your sign-in cannot list branches. The menu places below still work.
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
          <section key={item.id} className="rounded-card border border-line bg-surface p-4 sm:p-4" aria-label={`${productName} on ${menuName}`}>
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold">
                {menuName} · {groupName ?? "No group"}
              </h3>
              <Badge tone={isPublished ? "success" : "warning"}>{isPublished ? "Live" : "Not live yet"}</Badge>
              <Badge tone={item.isAvailable ? "success" : "warning"}>{item.isAvailable ? "Available" : "Sold out"}</Badge>
            </div>
            {item.price != null ? (
              <div className="mb-3 rounded-card border border-warning/50 bg-warning/10 p-3">
                <p>
                  This menu had a different price ({money(item.price, item.currency ?? currency)}), so
                  customers here pay that
                  {foodPrice != null ? `, not the one price (${money(foodPrice, currency)})` : ""}.
                </p>
                {canManage ? (
                  <Button
                    variant="outline"
                    className="mt-2"
                    disabled={busy || saveFirst}
                    onClick={() =>
                      void act(
                        () =>
                          catalogApi.updateItem(item.menuId, item.id, {
                            sectionId: item.sectionId ?? null,
                            price: null,
                            description: item.description ?? null,
                            displayOrder: item.displayOrder,
                            isAvailable: item.isAvailable,
                            dineIn: item.dineIn,
                            takeaway: item.takeaway,
                            whatsAppOrdering: item.whatsAppOrdering,
                            delivery: item.delivery,
                            concurrencyStamp: item.concurrencyStamp ?? null,
                          }),
                        `${productName} now uses the one price on ${menuName} too.`,
                      )
                    }
                  >
                    Use one price everywhere
                  </Button>
                ) : null}
                {saveFirst && canManage ? (
                  <p className="mt-1 text-sm text-muted">Save your changes above first.</p>
                ) : null}
              </div>
            ) : (
              <p className="mb-3 text-sm text-muted">Same one price here as everywhere.</p>
            )}
            <p className="mb-1 text-base font-semibold">Customers can order this food:</p>
            <div className="grid sm:grid-cols-2">
              {channels.map(({ key, label }) => (
                <span key={key} className="flex items-center justify-between gap-2">
                  <span>{label}</span>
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
              <details className="mt-4 border-t border-line pt-3">
                <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-base font-semibold">
                  Different price at a branch
                  {servedOverrides.filter((o) => overrideDiffers(o)).length > 0 ? (
                    <Badge tone="info">
                      {servedOverrides.filter((o) => overrideDiffers(o)).length} branch
                      {servedOverrides.filter((o) => overrideDiffers(o)).length === 1 ? "" : "es"} different
                    </Badge>
                  ) : null}
                </summary>
                <p className="mb-3 mt-2 text-sm text-muted">
                  Only open this if one branch charges a different price, or does not sell this food.
                  Leave a branch price empty to use the one price. Clearing it returns that branch to
                  the one price
                  {item.isAvailable
                    ? " and sold like everywhere else."
                    : " — this food is sold out on the menu, so it stays not sold everywhere until it is turned back on there."}
                  {branchIds.length > 0
                    ? " Branches this menu does not show at are not listed."
                    : ""}
                  {hasSizes
                    ? " This food has sizes: customer pays the size price. Set a different price for a size at a branch below; sold-here can differ too."
                    : ""}
                </p>
                {!overridesReady ? <p className="text-sm text-muted">Loading branch prices…</p> : null}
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
                      <li key={branch.id} className="rounded-card border border-line p-3">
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
                                placeholder={hasSizes ? "Size price applies" : "One price"}
                                disabled={!overridesReady || busy || hasSizes}
                                onChange={(e) => setDraft({ price: e.target.value })}
                                className="max-w-[180px]"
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
                            <Button disabled={!overridesReady || busy} onClick={saveBranch}>
                              Save for {branch.name}
                            </Button>
                            {existing && overrideDiffers(existing) ? (
                              <Button
                                variant="ghost"
                                disabled={!overridesReady || busy}
                                aria-label={`Use the one price for ${productName} at ${branch.name}`}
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
                                      ? `${productName} at ${branch.name} is back to the one price and sold like everywhere else.`
                                      : `${productName} at ${branch.name} is back to the one price. It is sold out on the menu, so it is not sold at any branch until it is turned back on there.`,
                                  ).then((ok) => {
                                    if (ok) setDraft({ price: "", isAvailable: true });
                                  })
                                }
                              >
                                Use one price here
                              </Button>
                            ) : null}
                          </div>
                        ) : (
                          <p className="text-sm text-muted">
                            {existing && overrideDiffers(existing)
                              ? `${existing.price != null ? `Price here ${money(existing.price, item.currency ?? currency)}` : "One price"} · ${existing.isAvailable ? "Sold here" : "Not sold here"}`
                              : "Same one price here."}
                          </p>
                        )}
                        {hasSizes && sizes.length > 0 ? (
                          <div className="mt-3">
                            <BranchSizePriceRows
                              productName={productName}
                              sizes={sizes}
                              branches={[branch]}
                              currency={item.currency ?? currency}
                              canManage={canManage}
                              ready={overridesReady && !busy}
                              act={(fn, ok) => act(fn, ok)}
                            />
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </details>
            ) : null}
          </section>
        );
      })}
      {zeroDialog}
    </div>
  );
}
