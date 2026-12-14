import { useEffect, useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { useNavigate, useParams } from "react-router-dom";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowLeft, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Badge, Switch, SkeletonPage } from "@/components/ui/misc";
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
  type ModifierDto,
  type ModifierGroupDto,
  type VariantDto,
} from "./api";
import {
  buildOverridePayload,
  CATALOG_LIMITS,
  isRedundantOverride,
  lengthProblem,
  modifierGroupProblem,
  nextDisplayOrder,
  overrideDiffers,
  parseMoney,
  planMove,
  sortByDisplayOrder,
} from "./menuLogic";
import { AvailabilitySwitch, invalidateCatalogAndStorefront, SeeAsCustomerLink, useUnsavedGuard, useZeroPriceConfirm } from "./catalogUi";
import { CONFLICT_MESSAGE, isConcurrencyConflict } from "./menuLogic";
import { PutOnMenu } from "./PutOnMenu";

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
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [leaveConfirm, setLeaveConfirm] = useState(false);
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();
  const loadedForm = useRef<string | null>(null);
  const dirty = loadedForm.current !== null && JSON.stringify(form) !== loadedForm.current;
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
    }
  }, [detail.data, id]);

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
    if (basicsSaved) loadedForm.current = JSON.stringify(form);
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
    const parsedPrice = parseMoney(form.basePrice, { allowEmpty: true, label: "usual price" });
    const nextFieldErrors: Record<string, string> = {};
    if (!form.name.trim()) nextFieldErrors.name = "Please write the food's name.";
    const nameProblem = lengthProblem(form.name, CATALOG_LIMITS.productName, "The food name");
    if (nameProblem) nextFieldErrors.name = nameProblem;
    if ("error" in parsedPrice) nextFieldErrors.basePrice = parsedPrice.error;
    const descProblem = lengthProblem(form.description, CATALOG_LIMITS.description, "The description");
    if (descProblem) nextFieldErrors.description = descProblem;
    const prepProblem = lengthProblem(form.prepNotes, CATALOG_LIMITS.prepNotes, "The kitchen note");
    if (prepProblem) nextFieldErrors.prepNotes = prepProblem;
    const imageProblem = lengthProblem(form.imageUrl, CATALOG_LIMITS.imageUrl, "The picture address");
    if (imageProblem) nextFieldErrors.imageUrl = imageProblem;
    setFieldErrors(nextFieldErrors);
    if (Object.keys(nextFieldErrors).length > 0) {
      setErr("Please fix the marked fields below, then save again.");
      return;
    }
    if ("error" in parsedPrice) return;
    if (parsedPrice.value === 0) {
      confirmZero(
        `${form.name.trim() || "This food"} will be free for customers wherever it has no menu price or sizes. Is that right?`,
        () => void doSave(parsedPrice.value),
      );
      return;
    }
    await doSave(parsedPrice.value);
  };

  const doSave = async (priceValue: number | null) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    const existing = detail.data?.product;
    const body = productWriteBody(isNew ? null : existing, {
      name: form.name.trim(),
      description: form.description || null,
      imageUrl: form.imageUrl || null,
      basePrice: priceValue,
      prepNotes: form.prepNotes || null,
    });
    try {
      if (isNew) {
        const created = await catalogApi.createProduct(body);
        loadedForm.current = JSON.stringify(form);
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
      <PageHeader title={isNew ? "Add a food" : "Change food"} subtitle="Basics first, then sizes, extras, and where it is sold." />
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
        <Field label="About this food" htmlFor="pdesc" optional helper="Customers read this on the menu.">
          <Textarea id="pdesc" maxLength={CATALOG_LIMITS.description} value={form.description} onChange={set("description")} disabled={!canManage} className="text-base" placeholder="e.g. Crispy chicken, cheese and our special sauce" aria-invalid={!!fieldErrors.description || undefined} aria-describedby={fieldErrors.description ? "pdesc-error" : undefined} />
          {fieldErrors.description ? <p id="pdesc-error" role="alert" className="mt-1 text-sm font-medium text-danger">{fieldErrors.description}</p> : null}
        </Field>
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
        <p className="mb-6 rounded-2xl border border-line bg-surface p-4 text-base text-muted">
          Save the food first — then sizes, extras and where it&apos;s sold appear here.
        </p>
      ) : null}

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

type OnChanged = (okText: string) => Promise<void>;

function VariantsEditor({ productId, variants, currency, canManage, onChanged }: { productId: string; variants: VariantDto[]; currency?: string; canManage: boolean; onChanged: OnChanged }) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const sorted = sortByDisplayOrder(variants);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();

  /** FE-02/FE-06: guarded, and reports success so forms only clear/close
   *  when the change actually saved — typed input survives a failure. */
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

  const move = (variant: VariantDto, dir: -1 | 1) => {
    const plan = planMove(sorted, variant.id, dir);
    if (!plan) return;
    const byId = new Map(sorted.map((v) => [v.id, v]));
    void act(async () => {
      for (const u of plan.updates) {
        const target = byId.get(u.id);
        if (target)
          await catalogApi.updateVariant(productId, u.id, {
            name: target.name,
            price: target.price,
            displayOrder: u.displayOrder,
            concurrencyStamp: target.concurrencyStamp ?? null,
          });
      }
    }, "Size order changed.");
  };

  return (
    <section className="mb-6 rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <h2 className="mb-1 text-lg font-bold">Sizes</h2>
      <p className="mb-4 text-sm text-muted">Sizes have their own full price — for example Small {money(300, currency)} and Large {money(500, currency)}. If this food is on a live menu, changes go live straight away. A food only on a draft menu stays not live until that menu is put live.</p>
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      <ul className="mb-4 space-y-2">
        {sorted.map((v) => (
          <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 text-base">
            <span>
              {v.name} — <bdi className="font-semibold">{money(v.price, currency)}</bdi> {v.isActive ? "" : <span className="text-muted">(off)</span>}
            </span>
            {canManage ? (
              editingId === v.id ? (
                <span className="flex flex-wrap items-center gap-2">
                  <Input aria-label="Size name" maxLength={CATALOG_LIMITS.variantName} value={editName} onChange={(e) => setEditName(e.target.value)} className="min-h-touchlg max-w-[180px] text-base" autoFocus />
                  <Input aria-label={`New price for ${v.name}`} type="number" inputMode="decimal" min={0} step="0.01" value={editPrice} onChange={(e) => setEditPrice(e.target.value)} className="min-h-touchlg max-w-[160px] text-base" />
                  <Button
                    className="min-h-touchlg"
                    disabled={!editName.trim() || busy}
                    onClick={() => {
                      const parsed = parseMoney(editPrice, { label: "size price" });
                      if ("error" in parsed || parsed.value == null) {
                        setErr("error" in parsed ? parsed.error : "Write the size price.");
                        return;
                      }
                      if (variants.some((x) => x.id !== v.id && x.name.trim().toLowerCase() === editName.trim().toLowerCase())) {
                        setErr(`This food already has a size called “${editName.trim()}”. Use a different name.`);
                        return;
                      }
                      const saveSize = () =>
                        void act(
                          () => catalogApi.updateVariant(productId, v.id, { name: editName.trim(), price: parsed.value as number, displayOrder: v.displayOrder, concurrencyStamp: v.concurrencyStamp ?? null }),
                          `Size “${editName.trim()}” saved.`,
                        ).then((ok) => {
                          if (ok) setEditingId(null);
                        });
                      if (parsed.value === 0) {
                        confirmZero(`${editName.trim()} will be free for customers. Is that right?`, saveSize);
                        return;
                      }
                      saveSize();
                    }}
                  >
                    Save size
                  </Button>
                  <Button className="min-h-touchlg" variant="ghost" onClick={() => setEditingId(null)}>
                    Go back
                  </Button>
                </span>
              ) : (
                <span className="flex flex-wrap gap-2">
                  <Button className="min-h-touchlg" variant="ghost" aria-label={`Move size ${v.name} up`} onClick={() => move(v, -1)}>
                    <ArrowUp className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button className="min-h-touchlg" variant="ghost" aria-label={`Move size ${v.name} down`} onClick={() => move(v, 1)}>
                    <ArrowDown className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button className="min-h-touchlg" variant="outline" onClick={() => void act(() => catalogApi.toggleVariant(productId, v.id, !v.isActive), v.isActive ? `Size “${v.name}” turned off.` : `Size “${v.name}” turned on.`)}>
                    {v.isActive ? "Turn off" : "Turn on"}
                  </Button>
                  <Button
                    className="min-h-touchlg"
                    variant="ghost"
                    aria-label={`Change size ${v.name}`}
                    onClick={() => {
                      setErr(null);
                      setEditName(v.name);
                      setEditPrice(String(v.price));
                      setEditingId(v.id);
                    }}
                  >
                    Change
                  </Button>
                </span>
              )
            ) : null}
          </li>
        ))}
      </ul>
      {canManage ? (
        <div className="flex flex-wrap gap-2">
          <Input aria-label="Size name" maxLength={CATALOG_LIMITS.variantName} placeholder="Size name, e.g. Large" value={name} onChange={(e) => setName(e.target.value)} className="min-h-touchlg max-w-[240px] text-base" />
          <Input aria-label="Size price" type="number" inputMode="decimal" min={0} step="0.01" placeholder={`Price (${currencyLabel(currency)})`} value={price} onChange={(e) => setPrice(e.target.value)} className="min-h-touchlg max-w-[180px] text-base" />
          <Button
            disabled={!name.trim() || price.trim() === "" || busy}
            onClick={() => {
              const parsed = parseMoney(price, { label: "size price" });
              if ("error" in parsed || parsed.value == null) {
                setErr("error" in parsed ? parsed.error : "Write the size price.");
                return;
              }
              if (variants.some((v) => v.name.trim().toLowerCase() === name.trim().toLowerCase())) {
                setErr(`This food already has a size called “${name.trim()}”. Use a different name.`);
                return;
              }
              const addSize = () =>
                void act(
                  () => catalogApi.createVariant(productId, { name: name.trim(), price: parsed.value as number, displayOrder: nextDisplayOrder(variants) }),
                  `Size “${name.trim()}” added.`,
                ).then((ok) => {
                  if (ok) {
                    setName("");
                    setPrice("");
                  }
                });
              if (parsed.value === 0) {
                confirmZero(`${name.trim()} will be free for customers. Is that right?`, addSize);
                return;
              }
              addSize();
            }}
          >
            <Plus className="h-5 w-5" aria-hidden /> Add size
          </Button>
        </div>
      ) : null}
      {zeroDialog}
    </section>
  );
}

function ModifierGroupsEditor({ productId, groups, currency, canManage, onChanged }: { productId: string; groups: ModifierGroupDto[]; currency?: string; canManage: boolean; onChanged: OnChanged }) {
  const [err, setErr] = useState<string | null>(null);
  const [gName, setGName] = useState("");
  const [gRequired, setGRequired] = useState(false);
  // Must-choose starts OFF, so fewest starts at 0: defaulting it to 1 made
  // an "optional" group behave as must-pick-1 (backend enforces min).
  const [gMin, setGMin] = useState("0");
  const [gMax, setGMax] = useState("1");
  const [modInputs, setModInputs] = useState<Record<string, { name: string; price: string }>>({});
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [groupDraft, setGroupDraft] = useState({ name: "", required: false, min: "0", max: "1" });
  const [editingModId, setEditingModId] = useState<string | null>(null);
  const [modDraft, setModDraft] = useState({ name: "", price: "" });
  const sortedGroups = sortByDisplayOrder(groups);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();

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

  const parseCount = (text: string, label: string): number | null => {
    if (!/^\d+$/.test(text.trim())) {
      setErr(`${label} must be a whole number, like 1 or 2.`);
      return null;
    }
    return Number(text.trim());
  };

  const moveGroup = (group: ModifierGroupDto, dir: -1 | 1) => {
    const plan = planMove(sortedGroups, group.id, dir);
    if (!plan) return;
    const byId = new Map(sortedGroups.map((g) => [g.id, g]));
    void act(async () => {
      for (const u of plan.updates) {
        const target = byId.get(u.id);
        if (target)
          await catalogApi.updateModifierGroup(productId, u.id, {
            name: target.name,
            isRequired: target.isRequired,
            minSelections: target.minSelections,
            maxSelections: target.maxSelections,
            displayOrder: u.displayOrder,
            concurrencyStamp: target.concurrencyStamp ?? null,
          });
      }
    }, "Group order changed.");
  };

  const moveModifier = (group: ModifierGroupDto, modifier: ModifierDto, dir: -1 | 1) => {
    const siblings = sortByDisplayOrder(group.modifiers);
    const plan = planMove(siblings, modifier.id, dir);
    if (!plan) return;
    const byId = new Map(siblings.map((m) => [m.id, m]));
    void act(async () => {
      for (const u of plan.updates) {
        const target = byId.get(u.id);
        if (target)
          await catalogApi.updateModifier(productId, group.id, u.id, {
            name: target.name,
            priceDelta: target.priceDelta,
            displayOrder: u.displayOrder,
            concurrencyStamp: target.concurrencyStamp ?? null,
          });
      }
    }, "Choice order changed.");
  };

  return (
    <section className="mb-6 rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <h2 className="mb-1 text-lg font-bold">Extras</h2>
      <p className="mb-4 text-sm text-muted">For example: “Extra cheese +Rs 50”, or a choice of drink. Extras add their price on top. Each group belongs to this food only — it is not shared with other foods, so add it again on another food if you need it there. If this food is on a live menu, changes go live straight away. A food only on a draft menu stays not live until that menu is put live.</p>
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      {sortedGroups.map((g) => {
        const problem = modifierGroupProblem(g);
        return (
          <div key={g.id} className="mb-4 rounded-lg border border-line p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">
                {g.name}{" "}
                <span className="text-sm font-normal text-muted">
                  {g.isRequired || g.minSelections > 0
                    ? `· customer must pick at least ${g.minSelections}, at most ${g.maxSelections}`
                    : `· optional, pick up to ${g.maxSelections}`}
                  {!g.isActive ? " · off" : ""}
                </span>
              </span>
              {canManage ? (
                <span className="flex flex-wrap gap-2">
                  <Button className="min-h-touchlg" variant="ghost" aria-label={`Move group ${g.name} up`} onClick={() => moveGroup(g, -1)}>
                    <ArrowUp className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button className="min-h-touchlg" variant="ghost" aria-label={`Move group ${g.name} down`} onClick={() => moveGroup(g, 1)}>
                    <ArrowDown className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button
                    className="min-h-touchlg"
                    variant="ghost"
                    onClick={() => {
                      setGroupDraft({ name: g.name, required: g.isRequired, min: String(g.minSelections), max: String(g.maxSelections) });
                      setEditingGroupId(editingGroupId === g.id ? null : g.id);
                    }}
                  >
                    Change rules
                  </Button>
                  <Button className="min-h-touchlg" variant="outline" onClick={() => void act(() => catalogApi.toggleModifierGroup(productId, g.id, !g.isActive), g.isActive ? `Group “${g.name}” turned off.` : `Group “${g.name}” turned on.`)}>
                    {g.isActive ? "Turn off" : "Turn on"}
                  </Button>
                </span>
              ) : null}
            </div>
            {problem ? (
              <p className="mb-2" role="alert">
                <Badge tone="danger">Needs fixing</Badge> <span className="text-sm font-medium text-danger">{problem}</span>
              </p>
            ) : null}
            {editingGroupId === g.id && canManage ? (
              <div className="mb-3 flex flex-wrap items-end gap-2 rounded-lg bg-brand-soft/50 p-3">
                <Input aria-label="Group name" maxLength={CATALOG_LIMITS.groupName} value={groupDraft.name} onChange={(e) => setGroupDraft((d) => ({ ...d, name: e.target.value }))} className="min-h-touchlg max-w-[220px] text-base" />
                <label className="block">
                  <span className="mb-1 block text-sm font-medium">Fewest choices</span>
                  <Input aria-label="Fewest choices" type="number" inputMode="numeric" min={0} step={1} value={groupDraft.min} onChange={(e) => setGroupDraft((d) => ({ ...d, min: e.target.value }))} className="min-h-touchlg max-w-[120px] text-base" />
                </label>
                <label className="block">
                  <span className="mb-1 block text-sm font-medium">Most choices</span>
                  <Input aria-label="Most choices allowed" type="number" inputMode="numeric" min={1} step={1} value={groupDraft.max} onChange={(e) => setGroupDraft((d) => ({ ...d, max: e.target.value }))} className="min-h-touchlg max-w-[120px] text-base" />
                </label>
                <div className="min-w-[200px]">
                  <Switch checked={groupDraft.required} onChange={(v) => setGroupDraft((d) => ({ ...d, required: v, min: v ? (d.min === "0" ? "1" : d.min) : "0" }))} label="Customer must choose" />
                </div>
                <Button
                  className="min-h-touchlg"
                  disabled={!groupDraft.name.trim() || busy}
                  onClick={() => {
                    const min = parseCount(groupDraft.min, "Fewest choices");
                    const max = parseCount(groupDraft.max, "Most choices");
                    if (min == null || max == null) return;
                    if (max < 1 || min > max || (groupDraft.required && min < 1)) {
                      setErr("Check the choices: most must be at least 1, fewest cannot be more than most, and a must-choose group needs fewest of at least 1.");
                      return;
                    }
                    if (groups.some((x) => x.id !== g.id && x.name.trim().toLowerCase() === groupDraft.name.trim().toLowerCase())) {
                      setErr(`This food already has a group called “${groupDraft.name.trim()}”. Use a different name.`);
                      return;
                    }
                    void act(
                      () =>
                        catalogApi.updateModifierGroup(productId, g.id, {
                          name: groupDraft.name.trim(),
                          isRequired: groupDraft.required,
                          minSelections: min,
                          maxSelections: max,
                          displayOrder: g.displayOrder,
                          concurrencyStamp: g.concurrencyStamp ?? null,
                        }),
                      `Group “${groupDraft.name.trim()}” saved.`,
                    ).then((ok) => {
                      if (ok) setEditingGroupId(null);
                    });
                  }}
                >
                  Save group
                </Button>
              </div>
            ) : null}
            <ul className="mb-2 space-y-1">
              {sortByDisplayOrder(g.modifiers).map((m) => (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 text-base">
                  <span>
                    {m.name} — {m.priceDelta > 0 ? `+${money(m.priceDelta, currency)}` : "free"} {m.isActive ? "" : "(off)"}
                  </span>
                  {canManage ? (
                    editingModId === m.id ? (
                      <span className="flex flex-wrap items-center gap-2">
                        <Input aria-label="Choice name" maxLength={CATALOG_LIMITS.modifierName} value={modDraft.name} onChange={(e) => setModDraft((d) => ({ ...d, name: e.target.value }))} className="min-h-touchlg max-w-[200px] text-base" autoFocus />
                        <Input aria-label="Extra price" type="number" inputMode="decimal" min={0} step="0.01" value={modDraft.price} onChange={(e) => setModDraft((d) => ({ ...d, price: e.target.value }))} className="min-h-touchlg max-w-[140px] text-base" />
                        <Button
                          className="min-h-touchlg"
                          disabled={!modDraft.name.trim() || busy}
                          onClick={() => {
                            const parsed = parseMoney(modDraft.price, { allowEmpty: true, label: "extra price" });
                            if ("error" in parsed) {
                              setErr(parsed.error);
                              return;
                            }
                            if (g.modifiers.some((x) => x.id !== m.id && x.name.trim().toLowerCase() === modDraft.name.trim().toLowerCase())) {
                              setErr(`“${g.name}” already has a choice called “${modDraft.name.trim()}”. Use a different name.`);
                              return;
                            }
                            const saveChoice = () =>
                              void act(
                                () =>
                                  catalogApi.updateModifier(productId, g.id, m.id, {
                                    name: modDraft.name.trim(),
                                    priceDelta: parsed.value ?? 0,
                                    displayOrder: m.displayOrder,
                                    concurrencyStamp: m.concurrencyStamp ?? null,
                                  }),
                                `Choice “${modDraft.name.trim()}” saved.`,
                              ).then((ok) => {
                                if (ok) setEditingModId(null);
                              });
                            // Empty price used to save as silently free.
                            if ((parsed.value ?? 0) === 0) {
                              confirmZero(`${modDraft.name.trim()} will be free for customers. Is that right?`, saveChoice);
                              return;
                            }
                            saveChoice();
                          }}
                        >
                          Save choice
                        </Button>
                        <Button className="min-h-touchlg" variant="ghost" onClick={() => setEditingModId(null)}>
                          Go back
                        </Button>
                      </span>
                    ) : (
                      <span className="flex flex-wrap gap-1">
                        <Button className="min-h-touchlg" variant="ghost" aria-label={`Move choice ${m.name} up`} onClick={() => moveModifier(g, m, -1)}>
                          <ArrowUp className="h-4 w-4" aria-hidden />
                        </Button>
                        <Button className="min-h-touchlg" variant="ghost" aria-label={`Move choice ${m.name} down`} onClick={() => moveModifier(g, m, 1)}>
                          <ArrowDown className="h-4 w-4" aria-hidden />
                        </Button>
                        <Button
                          className="min-h-touchlg"
                          variant="ghost"
                          onClick={() => {
                            setModDraft({ name: m.name, price: String(m.priceDelta) });
                            setEditingModId(m.id);
                          }}
                        >
                          Change
                        </Button>
                        <Button className="min-h-touchlg" variant="ghost" onClick={() => void act(() => catalogApi.toggleModifier(productId, g.id, m.id, !m.isActive), m.isActive ? `Choice “${m.name}” turned off.` : `Choice “${m.name}” turned on.`)}>
                          {m.isActive ? "Turn off" : "Turn on"}
                        </Button>
                      </span>
                    )
                  ) : null}
                </li>
              ))}
            </ul>
            {canManage ? (
              <div className="flex flex-wrap gap-2">
                <Input
                  aria-label={`New choice in ${g.name}`}
                  maxLength={CATALOG_LIMITS.modifierName}
                  placeholder="Choice name, e.g. Extra cheese"
                  value={modInputs[g.id]?.name ?? ""}
                  onChange={(e) => setModInputs((s) => ({ ...s, [g.id]: { name: e.target.value, price: s[g.id]?.price ?? "" } }))}
                  className="min-h-touchlg max-w-[240px] text-base"
                />
                <Input
                  aria-label="Extra price"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  placeholder={`Extra ${currencyLabel(currency)} (0 = free)`}
                  value={modInputs[g.id]?.price ?? ""}
                  onChange={(e) => setModInputs((s) => ({ ...s, [g.id]: { name: s[g.id]?.name ?? "", price: e.target.value } }))}
                  className="min-h-touchlg max-w-[160px] text-base"
                />
                <Button
                  className="min-h-touchlg"
                  disabled={!(modInputs[g.id]?.name ?? "").trim() || busy}
                  onClick={() => {
                    const parsed = parseMoney(modInputs[g.id]?.price ?? "", { allowEmpty: true, label: "extra price" });
                    if ("error" in parsed) {
                      setErr(parsed.error);
                      return;
                    }
                    const choiceName = (modInputs[g.id]?.name ?? "").trim();
                    if (g.modifiers.some((m) => m.name.trim().toLowerCase() === choiceName.toLowerCase())) {
                      setErr(`“${g.name}” already has a choice called “${choiceName}”. Use a different name.`);
                      return;
                    }
                    const addChoice = () =>
                      void act(
                        () =>
                          catalogApi.createModifier(productId, g.id, {
                            name: choiceName,
                            priceDelta: parsed.value ?? 0,
                            displayOrder: nextDisplayOrder(g.modifiers),
                          }),
                        `Choice “${choiceName}” added.`,
                      ).then((ok) => {
                        if (ok) setModInputs((s) => ({ ...s, [g.id]: { name: "", price: "" } }));
                      });
                    // Empty price used to save as silently free.
                    if ((parsed.value ?? 0) === 0) {
                      confirmZero(`${choiceName} will be free for customers. Is that right?`, addChoice);
                      return;
                    }
                    addChoice();
                  }}
                >
                  <Plus className="h-4 w-4" aria-hidden /> Add choice
                </Button>
              </div>
            ) : null}
          </div>
        );
      })}
      {canManage ? (
        <div className="rounded-lg bg-brand-soft/60 p-3">
          <p className="mb-2 font-semibold">Add a new group of choices</p>
          <div className="flex flex-wrap items-end gap-2">
            <Input aria-label="Group name" maxLength={CATALOG_LIMITS.groupName} placeholder="e.g. Drink choice" value={gName} onChange={(e) => setGName(e.target.value)} className="min-h-touchlg max-w-[240px] text-base" />
            <label className="block">
              <span className="mb-1 block text-sm font-medium">Fewest choices</span>
              <Input aria-label="Fewest choices" type="number" inputMode="numeric" min={0} step={1} value={gMin} onChange={(e) => setGMin(e.target.value)} className="min-h-touchlg max-w-[120px] text-base" />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium">Most choices</span>
              <Input aria-label="Most choices allowed" type="number" inputMode="numeric" min={1} step={1} value={gMax} onChange={(e) => setGMax(e.target.value)} className="min-h-touchlg max-w-[120px] text-base" />
            </label>
            <div className="min-w-[220px]">
              <Switch
                checked={gRequired}
                onChange={(v) => {
                  setGRequired(v);
                  // Backend: must-choose needs fewest >= 1; optional with
                  // fewest >= 1 still forces a pick, so turning must-choose
                  // off resets fewest to 0 (owner can raise it again).
                  if (v && gMin === "0") setGMin("1");
                  if (!v) setGMin("0");
                }}
                label="Customer must choose"
              />
            </div>
            <Button
              disabled={!gName.trim() || busy}
              onClick={() => {
                if (groups.some((g) => g.name.trim().toLowerCase() === gName.trim().toLowerCase())) {
                  setErr(`This food already has a group called “${gName.trim()}”. Use a different name.`);
                  return;
                }
                const min = parseCount(gMin, "Fewest choices");
                const max = parseCount(gMax, "Most choices");
                if (min == null || max == null) return;
                if (max < 1 || min > max || (gRequired && min < 1)) {
                  setErr("Check the choices: most must be at least 1, fewest cannot be more than most, and a must-choose group needs fewest of at least 1.");
                  return;
                }
                void act(
                  () =>
                    catalogApi.createModifierGroup(productId, {
                      name: gName.trim(),
                      isRequired: gRequired,
                      minSelections: min,
                      maxSelections: max,
                      displayOrder: nextDisplayOrder(groups),
                    }),
                  `Group “${gName.trim()}” added. Now add its choices — until it has a choice customers can pick, this food's menu cannot go live.`,
                ).then((ok) => {
                  if (!ok) return;
                  setGName("");
                  setGRequired(false);
                  setGMin("0");
                  setGMax("1");
                });
              }}
            >
              <Plus className="h-5 w-5" aria-hidden /> Add group
            </Button>
          </div>
          <p className="mt-1 flex items-center gap-1 text-xs text-muted">
            <Trash2 className="h-3 w-3" aria-hidden /> Groups are turned off, never deleted, so old orders stay correct.
          </p>
        </div>
      ) : null}
      {zeroDialog}
    </section>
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
