import { useEffect, useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, SkeletonPage, Switch } from "@/components/ui/misc";
import { ConfirmDialog, Field, PageHeader, ErrorState, SuccessNote, problemMessage, SaveStatus, SectionCard, Alert } from "@/components/shared";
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
  type ModifierGroupDto,
  type VariantDto,
} from "./api";
import {
  CATALOG_LIMITS,
  discountDraftOf,
  discountWriteFields,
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
import { ModifierGroupsEditor, VariantsEditor, type OnChanged } from "./VariantsExtrasEditor";
import {
  FORM_DRAFT_TTL,
  clearFormDraft,
  formDraftKey,
  loadFormDraft,
  saveFormDraft,
} from "@/features/onboarding/formDraft";
import { sanitizeProductEditorDraft, type ProductEditorDraft } from "./productDraft";
import {
  NewExtraChoicesForm,
  ReuseExtraChoicesPicker,
  isUnfinishedGroup,
  pickRuleSummary,
  usedInText,
} from "./extraChoices";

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
  // Remount per food: draft key, restored-draft banner and pending
  // extra choices are captured once per mount, so navigating
  // new -> saved id (or food -> food) in the same component would
  // otherwise carry the new-food draft/banner onto the saved food.
  return (
    <ProductEditorInner
      key={`${id ?? "new"}:${searchParams.get("deal") === "1" ? "deal" : "food"}`}
    />
  );
}

function ProductEditorInner() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const isNew = !id || id === "new";
  // A new deal starts here (?deal=1 from All foods); an existing deal is
  // whatever the backend says. Same editor either way — no second flow.
  const newIsDeal = isNew && searchParams.get("deal") === "1";
  const navigate = useNavigate();
  const location = useLocation();
  const savedNote = (location.state as { savedNote?: string } | null)?.savedNote ?? null;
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
  // D4g device draft (account + business keyed, TTL, allowlist —
  // productDraft.ts). A new food and each existing food have their
  // own draft; no signed-in account means no draft at all.
  const draftKeyRef = useRef(
    formDraftKey(`product-editor:${isNew ? (newIsDeal ? "new-deal" : "new") : id}`),
  );
  const restoredRef = useRef<ProductEditorDraft | null | undefined>(undefined);
  if (restoredRef.current === undefined) {
    restoredRef.current =
      loadFormDraft(draftKeyRef.current, FORM_DRAFT_TTL.productEditor, sanitizeProductEditorDraft)
        ?.data ?? null;
  }
  const restoredDraftData = restoredRef.current;
  const [restoredDraft, setRestoredDraft] = useState(isNew && !!restoredDraftData);
  const [draftNote, setDraftNote] = useState<string | null>(null);
  const draftReadyRef = useRef(isNew);
  // Set when the new food saves: the draft effect must not re-save
  // the cleared draft in the commit before the route change.
  const draftDoneRef = useRef(false);
  const [form, setForm] = useState(
    isNew && restoredDraftData
      ? restoredDraftData.form
      : { name: "", description: "", imageUrl: "", basePrice: "", prepNotes: "" },
  );
  const [discount, setDiscount] = useState<DiscountDraft>(
    isNew && restoredDraftData ? restoredDraftData.discount : { ...NO_DISCOUNT },
  );
  const loadedDiscount = useRef<string>(JSON.stringify(NO_DISCOUNT));
  const [dealComponents, setDealComponents] = useState<DealComponentDraft[]>(
    isNew && restoredDraftData ? restoredDraftData.dealComponents : [],
  );
  const loadedComponents = useRef<string>("[]");
  const [selling, setSelling] = useState(
    isNew && restoredDraftData ? restoredDraftData.selling : true,
  );
  const loadedSelling = useRef<boolean>(true);
  // Selling state last applied to the server by this page. Distinct
  // from the loaded baseline: if a save lands the toggle then a later
  // step fails, flipping the toggle back and retrying must sync the
  // opposite way, not read as "unchanged from loaded".
  const appliedSelling = useRef<boolean>(true);
  const isDeal = newIsDeal || !!detail.data?.product.isDeal;
  const allProducts = useQuery({
    queryKey: ["catalog", "products", "all"],
    queryFn: () => catalogApi.listAllProducts(),
    enabled: isDeal,
  });
  const [deleteOpen, setDeleteOpen] = useState(false);
  // Owner rule 2026-12-16: without a group, do not create/add a food.
  // A new food here picks (or makes) its group on the main menu first.
  const [newGroupId, setNewGroupId] = useState(
    isNew && restoredDraftData ? restoredDraftData.newGroupId : "",
  );
  const [newGroupName, setNewGroupName] = useState<string | null>(
    isNew && restoredDraftData ? restoredDraftData.newGroupName : null,
  );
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
  const [msg, setMsg] = useState<string | null>(savedNote);
  // Arriving here from the new-food save (same component, new route):
  // show the saved note that travelled with the navigation.
  useEffect(() => {
    if (savedNote) setMsg(savedNote);
  }, [savedNote]);
  const [err, setErr] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  // MVP-13: a new food/deal creation remembers what already succeeded,
  // so a retry after a lost response finishes the remaining steps
  // instead of creating a second food.
  const createdRef = useRef<{ productId: string; sectionId: string | null; placed: boolean; appliedSelling: boolean } | null>(null);
  // A new group made for this food, remembered even if the food
  // create then fails, so a retry reuses it instead of remaking it.
  const createdSectionRef = useRef<{ id: string; name: string; displayOrder: number; concurrencyStamp?: string } | null>(null);
  // Resolve the new menu group, reusing one an earlier attempt made.
  // If the owner renamed it after that partial failure, rename the
  // made group too — never silently keep the old name.
  const resolveNewSectionId = async (menuId: string): Promise<string> => {
    const wanted = (newGroupName ?? "").trim();
    const made = createdSectionRef.current;
    if (!made) {
      const section = await catalogApi.createSection(menuId, {
        name: wanted,
        displayOrder: (defaultMenuDetail.data?.sections ?? []).length,
      });
      createdSectionRef.current = {
        id: section.id,
        name: section.name,
        displayOrder: section.displayOrder,
        concurrencyStamp: section.concurrencyStamp,
      };
      return section.id;
    }
    if (wanted && wanted !== made.name) {
      const renamed = await catalogApi.updateSection(menuId, made.id, {
        name: wanted,
        displayOrder: made.displayOrder,
        concurrencyStamp: made.concurrencyStamp ?? null,
      });
      createdSectionRef.current = {
        id: renamed.id,
        name: renamed.name,
        displayOrder: renamed.displayOrder,
        concurrencyStamp: renamed.concurrencyStamp,
      };
    }
    return made.id;
  };
  const [photoUploading, setPhotoUploading] = useState(false);
  // Extra choices built/picked before this new food is first saved.
  // Each group is already saved in the shop (reusable); its id is carried
  // here and attached immediately after the food is created.
  const [pendingGroups, setPendingGroups] = useState<ModifierGroupDto[]>([]);
  // D3: extra choices typed but not yet saved with their own button,
  // kept in the device draft and restored typed (still unsaved).
  const [typedExtras, setTypedExtras] = useState(
    isNew && restoredDraftData ? restoredDraftData.typedExtraChoices : null,
  );
  const [extrasFormRound, setExtrasFormRound] = useState(0);
  // Until the pending-group restore settles, the draft must keep the
  // restored ids — the save effect below would otherwise overwrite
  // them with [] and a browser close in that window loses them (D3).
  const [pendingRestoreSettled, setPendingRestoreSettled] = useState(
    !(isNew && (restoredDraftData?.pendingGroupIds.length ?? 0) > 0),
  );
  const [pendingRestoreFailed, setPendingRestoreFailed] = useState(false);
  // Bumped on discard so a restore fetch still in flight cannot
  // resurrect discarded pending groups/note when it lands.
  const pendingRestoreGen = useRef(0);
  const [extrasFormDirty, setExtrasFormDirty] = useState(false);
  const [attachFailed, setAttachFailed] = useState(false);
  const attachPendingRef = useRef(false);
  // "Continue without the extra choices" still saves the current
  // form first — it never snapshots unsaved edits as the baseline.
  const continueWithoutRef = useRef(false);
  const [leaveConfirm, setLeaveConfirm] = useState(false);
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();
  const loadedForm = useRef<string | null>(null);
  const dirty =
    pendingGroups.length > 0 ||
    extrasFormDirty ||
    (loadedForm.current !== null && JSON.stringify(form) !== loadedForm.current) ||
    JSON.stringify(discount) !== loadedDiscount.current ||
    selling !== loadedSelling.current ||
    (isDeal && JSON.stringify(dealComponents) !== loadedComponents.current);
  // Truthful leave copy: with a device draft (signed in) the typing
  // is kept, not lost — say so. Existing-food sizes/extras typed
  // without their own save buttons are the one thing not kept.
  const draftKept = draftKeyRef.current !== null;
  const leaveBody = !draftKept
    ? "You have changes that are not saved yet. If you leave now, they will be lost."
    : isNew
      ? `This ${isDeal ? "deal" : "food"} is not saved yet. If you leave now, what you typed is kept on this device for this account, so you can come back and finish it.${pendingGroups.length > 0 ? " The extra choices you made are saved in your shop and will be put back here when you return." : ""}`
      : `Your changes to this ${isDeal ? "deal" : "food"}'s basics are kept on this device for this account, so you can come back and finish them. Sizes or extra choices you only typed, without tapping their own save buttons, are not kept.`;
  const unsavedDialog = useUnsavedGuard(dirty && !busy, true, leaveBody);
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
      appliedSelling.current = p.isActive;
      setSelling(p.isActive);
      // D4g: a kept draft that differs from the saved food is
      // restored over it (baseline stays the saved food, so it
      // reads unsaved); an identical draft is just cleared.
      const draft = restoredRef.current;
      draftReadyRef.current = true;
      if (draft) {
        const differs =
          JSON.stringify(draft.form) !== JSON.stringify(loaded) ||
          JSON.stringify(draft.discount) !== JSON.stringify(loadedDisc) ||
          JSON.stringify(draft.dealComponents) !== JSON.stringify(loadedComps) ||
          draft.selling !== p.isActive;
        if (differs) {
          setForm(draft.form);
          setDiscount(draft.discount);
          setDealComponents(draft.dealComponents);
          setSelling(draft.selling);
          setRestoredDraft(true);
        } else {
          clearFormDraft(draftKeyRef.current);
          restoredRef.current = null;
        }
      }
    }
  }, [detail.data, id]);

  useEffect(() => {
    if (detail.data && (window.location.hash === "#sizes" || window.location.hash === "#add-ons")) {
      document.querySelector(window.location.hash)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [detail.data]);

  useEffect(() => {
    // Baseline for a new food is blank — a restored draft must read
    // unsaved, never snapshot itself as the baseline.
    if (isNew && loadedForm.current === null)
      loadedForm.current = JSON.stringify({
        name: "", description: "", imageUrl: "", basePrice: "", prepNotes: "",
      });
  }, [isNew]);

  // D4g: keep unsaved basics on this device; clear when they match
  // the saved food (or are blank), so a saved food never resurrects.
  useEffect(() => {
    if (!draftReadyRef.current || draftDoneRef.current) return;
    const draft: ProductEditorDraft = {
      form,
      discount,
      dealComponents,
      selling,
      newGroupId: isNew ? newGroupId : "",
      newGroupName: isNew ? newGroupName : null,
      pendingGroupIds:
        pendingGroups.length > 0
          ? pendingGroups.map((g) => g.id)
          : !pendingRestoreSettled || pendingRestoreFailed
            ? (restoredRef.current?.pendingGroupIds ?? [])
            : [],
      pendingGroupNames:
        pendingGroups.length > 0
          ? pendingGroups.map((g) => g.name)
          : !pendingRestoreSettled || pendingRestoreFailed
            ? (restoredRef.current?.pendingGroupNames ?? [])
            : [],
      typedExtraChoices: isNew ? typedExtras : null,
    };
    const matchesSaved =
      loadedForm.current !== null &&
      JSON.stringify(form) === loadedForm.current &&
      JSON.stringify(discount) === loadedDiscount.current &&
      JSON.stringify(dealComponents) === loadedComponents.current &&
      selling === loadedSelling.current &&
      pendingGroups.length === 0 &&
      pendingRestoreSettled &&
      !pendingRestoreFailed &&
      typedExtras === null &&
      (!isNew || (newGroupId === "" && !(newGroupName ?? "").trim()));
    if (matchesSaved || sanitizeProductEditorDraft(draft) === null)
      clearFormDraft(draftKeyRef.current);
    else saveFormDraft(draftKeyRef.current, draft);
  }, [form, discount, dealComponents, selling, newGroupId, newGroupName, pendingGroups, pendingRestoreSettled, pendingRestoreFailed, typedExtras, isNew]);

  // D4g: rehydrate picked extra choices from the shop's current
  // groups — a group deleted since is named, never silently kept.
  const pendingRestoreTried = useRef(false);
  useEffect(() => {
    if (pendingRestoreTried.current) return;
    pendingRestoreTried.current = true;
    const ids = isNew ? (restoredRef.current?.pendingGroupIds ?? []) : [];
    if (ids.length === 0) return;
    const gen = pendingRestoreGen.current;
    void catalogApi
      .listModifierGroups()
      .then((all) => {
        if (pendingRestoreGen.current !== gen) return; // discarded meanwhile
        const found = ids
          .map((gid) => all.find((g) => g.id === gid))
          .filter((g): g is ModifierGroupDto => !!g);
        // Merge, never replace: groups picked/made while the restore
        // was still checking must not discard the restored set.
        setPendingGroups((current) => [
          ...found.filter((g) => !current.some((c) => c.id === g.id)),
          ...current,
        ]);
        setPendingRestoreSettled(true);
        const names = restoredRef.current?.pendingGroupNames ?? [];
        const missing = ids
          .map((gid, i) => (all.some((g) => g.id === gid) ? null : names[i]))
          .filter((n): n is string => !!n);
        const unfinished = found.filter((g) => isUnfinishedGroup(g));
        const notes: string[] = [];
        if (found.length < ids.length)
          notes.push(
            missing.length > 0
              ? `Extra choices ${missing.map((n) => `“${n}”`).join(", ")} are no longer in your shop, so they were not put back. Pick extra choices again below if you still want them.`
              : "Some extra choices you had picked are no longer in your shop, so they were not put back. Pick extra choices again below if you still want them.",
          );
        if (unfinished.length > 0)
          notes.push(
            `Extra choices ${unfinished.map((g) => `“${g.name}”`).join(", ")} are put back below but not finished — no choice customers can pick yet. Finish them before this food can go live.`,
          );
        if (notes.length > 0) setDraftNote(notes.join(" "));
      })
      .catch(() => {
        if (pendingRestoreGen.current !== gen) return; // discarded meanwhile
        // Keep the ids in the kept draft so the next visit retries;
        // dropping them here would silently lose the pick (D3).
        setPendingRestoreFailed(true);
        setPendingRestoreSettled(true);
        const names = restoredRef.current?.pendingGroupNames ?? [];
        setDraftNote(
          names.length > 0
            ? `Your picked extra choices (${names.map((n) => `“${n}”`).join(", ")}) could not be checked just now, so they are not put back yet. They stay in your kept typing — come back to this page to try again, or pick them again below. Saving this food now will not add them.`
            : "Your picked extra choices could not be checked just now, so they are not put back yet. They stay in your kept typing — come back to this page to try again, or pick them again below. Saving this food now will not add them.",
        );
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only restore
  }, []);

  const discardDraft = () => {
    pendingRestoreGen.current += 1;
    clearFormDraft(draftKeyRef.current);
    restoredRef.current = null;
    setRestoredDraft(false);
    setDraftNote(null);
    setPendingGroups([]);
    setTypedExtras(null);
    setExtrasFormRound((r) => r + 1);
    setPendingRestoreFailed(false);
    setPendingRestoreSettled(true);
    if (isNew) {
      setForm({ name: "", description: "", imageUrl: "", basePrice: "", prepNotes: "" });
      setDiscount({ ...NO_DISCOUNT });
      setDealComponents([]);
      setSelling(true);
      setNewGroupId("");
      setNewGroupName(null);
    } else if (loadedForm.current) {
      setForm(JSON.parse(loadedForm.current) as typeof form);
      setDiscount(JSON.parse(loadedDiscount.current) as DiscountDraft);
      setDealComponents(JSON.parse(loadedComponents.current) as DealComponentDraft[]);
      setSelling(loadedSelling.current);
    }
  };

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
      appliedSelling.current = selling;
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
    if (isNew && !pendingRestoreSettled) {
      // Restored pending extra choices are still being checked;
      // saving now would silently drop them from this food.
      setErr(
        "One moment — we are still putting back the extra choices you picked before. Wait a few seconds, then tap Save food again. Nothing was saved yet, and your picks are not lost.",
      );
      document.getElementById("add-ons")?.scrollIntoView?.({ behavior: "smooth", block: "start" });
      return;
    }
    if (isNew && !isDeal && extrasFormDirty) {
      // Typed-but-unsaved extra choices would be lost when Save food
      // navigates away — block plainly instead of discarding them.
      const message =
        "You have typed extra choices below that are not saved yet. Tap “Save these extra choices” to keep them, or clear what you typed there — then tap Save food. Nothing was saved yet.";
      setFieldErrors((prev) => ({ ...prev, extras: message }));
      setErr(message);
      document.getElementById("add-ons")?.scrollIntoView?.({ behavior: "smooth", block: "start" });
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
      continueWithoutRef.current = false;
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
    const skipAttach = continueWithoutRef.current;
    continueWithoutRef.current = false;
    try {
      if (isNew && attachPendingRef.current && createdRef.current) {
        // The food is already saved and only the extra-choices
        // attach is outstanding — but edits typed since the failure
        // must land first, never be snapshot as if saved. Push the
        // current form (and any group move), then retry the attach.
        const createdId = createdRef.current.productId;
        await catalogApi.updateProduct(createdId, body);
        const menuId = defaultMenu.data?.id ?? (await catalogApi.getDefaultMenu()).id;
        const sectionId =
          newGroupName !== null ? await resolveNewSectionId(menuId) : newGroupId;
        const progress = createdRef.current;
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
        // Sync the selling toggle both ways before the attach retry:
        // flipped back on after a deactivate landed reactivates;
        // flipped off deactivates. Never lost to a partial save.
        if (selling !== progress.appliedSelling) {
          if (selling) await catalogApi.activateProduct(createdId);
          else await catalogApi.deactivateProduct(createdId);
          progress.appliedSelling = selling;
        }
        if (!skipAttach && pendingGroups.length > 0)
          await catalogApi.setProductModifierGroups(
            createdId,
            pendingGroups.map((g) => g.id),
          );
        attachPendingRef.current = false;
        setAttachFailed(false);
        loadedForm.current = JSON.stringify(form);
        loadedDiscount.current = JSON.stringify(discount);
        loadedComponents.current = JSON.stringify(dealComponents);
        loadedSelling.current = selling;
        const attachedNames = pendingGroups.map((g) => `“${g.name}”`).join(", ");
        setPendingGroups([]);
        // The kept new-food draft is done; clear it now, before the
        // route change remounts the editor, or the next Add food
        // would resurrect this saved food's typing.
        draftDoneRef.current = true;
        clearFormDraft(draftKeyRef.current);
        navigate(`/app/menu/products/${createdId}#add-ons`, {
          replace: true,
          state: {
            savedNote: skipAttach
              ? "Food saved and put on your menu in its group. Its extra choices are saved in your shop but not on this food yet — add them below when you are ready."
              : `Food saved and put on your menu in its group, with extra choices ${attachedNames} on it below.`,
          },
        });
      } else if (isNew) {
        // F-01: resolve the main menu and the group first — the
        // group rides the create and placement is atomic, so there
        // is no addItem after (re-adding the same group 409s).
        const menuId = defaultMenu.data?.id ?? (await catalogApi.getDefaultMenu()).id;
        const sectionId =
          newGroupName !== null ? await resolveNewSectionId(menuId) : newGroupId;
        // Retry-safe: reuse the food a previous attempt already made
        // (updating it with the current form), never create a duplicate.
        let createdId = createdRef.current?.productId;
        if (createdId) {
          await catalogApi.updateProduct(createdId, body);
        } else {
          const created = await catalogApi.createProduct({ ...body, sectionId });
          createdId = created.id;
          createdRef.current = { productId: createdId, sectionId, placed: true, appliedSelling: created.isActive !== false };
        }
        const progress = createdRef.current!;
        if (selling !== progress.appliedSelling) {
          if (selling) await catalogApi.activateProduct(createdId);
          else await catalogApi.deactivateProduct(createdId);
          progress.appliedSelling = selling;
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
        // Attach the extra choices built/picked before this first save.
        // The food is saved either way; an attach failure retries only
        // the attach (see save()), never remakes the food or the groups.
        if (!isDeal && pendingGroups.length > 0) {
          attachPendingRef.current = true;
          await catalogApi.setProductModifierGroups(
            createdId,
            pendingGroups.map((g) => g.id),
          );
          attachPendingRef.current = false;
          setAttachFailed(false);
        }
        const created = { id: createdId };
        loadedForm.current = JSON.stringify(form);
        loadedDiscount.current = JSON.stringify(discount);
        loadedComponents.current = JSON.stringify(dealComponents);
        loadedSelling.current = selling;
        const attachedNames = pendingGroups.map((g) => `“${g.name}”`).join(", ");
        setPendingGroups([]);
        draftDoneRef.current = true;
        clearFormDraft(draftKeyRef.current);
        navigate(`/app/menu/products/${created.id}${pendingGroups.length > 0 ? "#add-ons" : ""}`, {
          replace: true,
          state: {
            savedNote: isDeal
              ? `Deal saved${selling ? "" : ", turned off"} and put on your menu in its group.`
              : !selling
                ? "Food saved and put on your menu in its group, turned off. Turn Selling on when you are ready."
                : pendingGroups.length > 0
                  ? `Food saved and put on your menu in its group, with extra choices ${attachedNames} on it below. Add sizes below if you need them.`
                  : "Food saved and put on your menu in its group. Add sizes or extra choices below if you need them.",
          },
        });
      } else {
        await catalogApi.updateProduct(id as string, body);
        if (selling !== appliedSelling.current) {
          if (selling) await catalogApi.activateProduct(id as string);
          else await catalogApi.deactivateProduct(id as string);
          appliedSelling.current = selling;
        }
        await afterChange(isDeal ? "Deal saved." : "Food saved.", true);
      }
    } catch (e) {
      if (attachPendingRef.current && createdRef.current) {
        setAttachFailed(true);
        setErr(
          `Your food is saved and on your menu, but its extra choices are not on it yet: ${problemMessage(e)} Tap “Try adding the extra choices again” — only that step is retried. The food and the extra choices will not be made twice.`,
        );
      } else {
        setErr(
          createdRef.current && isNew
            ? `${problemMessage(e)} Your ${isDeal ? "deal" : "food"} was already made — tap Save again to finish putting it on the menu. It will not be made twice.`
            : isConcurrencyConflict(e)
              ? CONFLICT_MESSAGE
              : problemMessage(e),
        );
      }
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
        body={leaveBody}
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
      {restoredDraft ? (
        <div className="mb-4 rounded-control bg-brand-soft px-3 py-2 text-sm text-ink" role="note">
          <p className="font-medium">
            Welcome back — we kept what you typed on this device for this account. It is not
            saved to your shop yet, and the shop may have changed since, so please check it
            before saving.
            {typedExtras !== null && canManage
              ? " Extra choices you had only typed are kept below too — they are not saved yet, so check them and tap their save button."
              : ""}
          </p>
          {draftNote ? <p className="mt-1 font-medium text-warning">{draftNote}</p> : null}
          <Button size="sm" variant="outline" className="mt-2" onClick={discardDraft}>
            Discard kept typing
          </Button>
        </div>
      ) : draftNote ? (
        <p className="mb-4 text-sm font-medium text-warning" role="note">{draftNote}</p>
      ) : null}
      <div className="mb-2"><SeeAsCustomerLink /></div>
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? (
        <div className="mb-4">
          <ErrorState message={err} />
          {attachFailed && createdRef.current ? (
            <span className="mt-2 flex flex-wrap gap-2">
              <Button variant="outline" disabled={busy} onClick={() => void save()}>
                Try adding the extra choices again
              </Button>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  // Save the current form first (save() pushes it
                  // before skipping the attach) — unsaved edits are
                  // never discarded or snapshot as saved.
                  continueWithoutRef.current = true;
                  void save();
                }}
              >
                Continue without the extra choices for now
              </Button>
            </span>
          ) : null}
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
      <SectionCard ariaLabel="Basics" variant="stat" className="mb-4">
        <h2 className="mb-2 text-base font-bold sm:text-base">Basics</h2>
        <p className="mb-3 text-sm text-muted">
          {isNew
            ? "One journey: 1. Name → 2. Price → 3. Group → 4. Photo if you like → 5. Extra choices → 6. Selling."
            : "One journey: name, price, photo, sizes and extra choices, where it is sold, then selling."}
        </p>
        <Field label={isDeal ? "Deal name" : "Food name"} htmlFor="pname" example={isDeal ? "Burger Deal" : "Chicken Burger"}>
          <Input id="pname" maxLength={CATALOG_LIMITS.productName} value={form.name} onChange={set("name")} disabled={!canManage} aria-invalid={!!fieldErrors.name || undefined} aria-describedby={fieldErrors.name ? "pname-error" : undefined} />
          {fieldErrors.name ? <p id="pname-error" role="alert" className="mt-1 text-sm font-medium text-danger">{fieldErrors.name}</p> : null}
        </Field>
        <Field label={plainPriceLabel(detail.data?.product.currency, isDeal)} htmlFor="pprice" example="450" helper={isDeal ? undefined : "Leave empty if sizes have the prices."}>
          <Input id="pprice" type="text" inputMode="decimal" min={0} step="0.01" value={form.basePrice} onChange={set("basePrice")} disabled={!canManage} aria-invalid={!!fieldErrors.basePrice || undefined} aria-describedby={fieldErrors.basePrice ? "pprice-error" : undefined} />
          {fieldErrors.basePrice ? <p id="pprice-error" role="alert" className="mt-1 text-sm font-medium text-danger">{fieldErrors.basePrice}</p> : null}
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
              className="max-w-72"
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
                className="mt-2 max-w-72"
                disabled={!canManage}
              />
            ) : null}
            {newFoodGroups.length === 0 && !defaultMenuDetail.isLoading && newGroupName === null ? (
              <p className="mt-1 text-sm text-muted">No groups yet — choose “+ New group” and write a group name.</p>
            ) : null}
          </Field>
        ) : null}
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
      </SectionCard>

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
        <SectionCard id="add-ons" ariaLabel="Extra choices" variant="stat" className="mb-4 scroll-mt-24">
          <h2 className="mb-1 text-base font-bold sm:text-base">Extra choices</h2>
          <p className="mb-2.5 text-sm text-muted">
            You can make extra choices now, before saving this food — like “Drink choice” with Coke and
            Sprite. They save straight away with their own button and go on this food when you tap Save
            food. Sizes are added after the food is saved. If you leave without saving this food, extra
            choices you made stay saved in your shop, ready to reuse on another food — they are not used
            by any food yet, and on their own they do not stop your menu going live.
          </p>
          {pendingGroups.length > 0 ? (
            <ul className="mb-3 space-y-2">
              {pendingGroups.map((g) => (
                <li key={g.id} className="rounded-control border border-line p-2.5">
                  <span className="font-semibold">{g.name}</span>{" "}
                  <Badge tone="success">Will go on this food</Badge>{" "}
                  {!g.isActive ? <Badge tone="neutral">Off</Badge> : null}{" "}
                  {isUnfinishedGroup(g) ? <Badge tone="warning">Not finished</Badge> : null}
                  <span className="block text-sm text-muted">
                    {pickRuleSummary(g)} ·{" "}
                    {g.modifiers
                      .map((m) => `${m.name}${m.priceDelta > 0 ? ` +${money(m.priceDelta)}` : " free"}${m.isActive ? "" : " (off)"}`)
                      .join(" · ") || "No choices yet"}
                  </span>
                  {!g.isActive && !isUnfinishedGroup(g) ? (
                    <span className="block text-sm font-medium text-warning" role="status">
                      Turned off — customers will not see these choices on this food until they are turned on again.
                    </span>
                  ) : null}
                  <span className="block text-sm text-muted">{usedInText(g)}</span>
                  {isUnfinishedGroup(g) ? (
                    <span className="block text-sm font-medium text-warning" role="alert">
                      {g.isActive
                        ? "Not finished — no choice customers can pick yet. Until a choice is added, this food cannot go live on the menu while it is selling."
                        : "Turned off, and not finished — customers will not see these choices until they are turned on and a choice is added."}
                    </span>
                  ) : null}
                  {canManage ? (
                    <Button
                      size="compact"
                      variant="ghost"
                      className="mt-1"
                      aria-label={`Take ${g.name} off this food`}
                      onClick={() => setPendingGroups((gs) => gs.filter((x) => x.id !== g.id))}
                    >
                      Take off this food
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {fieldErrors.extras ? (
            <p role="alert" className="mb-3 rounded-control border border-danger/40 bg-danger/5 px-3 py-2 text-sm font-medium text-danger">
              {fieldErrors.extras}
            </p>
          ) : null}
          {canManage ? (
            <>
              <ReuseExtraChoicesPicker
                excludeIds={pendingGroups.map((g) => g.id)}
                actionLabel="Use ticked choices on this food"
                onConfirm={async (picked) => {
                  setPendingGroups((gs) => [...gs, ...picked.filter((g) => !gs.some((x) => x.id === g.id))]);
                  setMsg(
                    picked.length === 1
                      ? `“${picked[0]?.name}” will go on this food when you tap Save food.`
                      : `${picked.length} sets of extra choices will go on this food when you tap Save food.`,
                  );
                  return true;
                }}
              />
              <div className="rounded-control bg-brand-soft/60 p-3">
                <p className="mb-2 font-semibold">Make new extra choices</p>
                <NewExtraChoicesForm
                  key={extrasFormRound}
                  idPrefix="new-food-group"
                  submitLabel="Save these extra choices"
                  initial={typedExtras}
                  onDraftChange={setTypedExtras}
                  onDirtyChange={(dirty) => {
                    setExtrasFormDirty(dirty);
                    if (!dirty)
                      setFieldErrors((prev) => {
                        const rest = { ...prev };
                        delete rest.extras;
                        return rest;
                      });
                  }}
                  onDone={(group) => {
                    setPendingGroups((gs) => (gs.some((x) => x.id === group.id) ? gs : [...gs, group]));
                    setMsg(
                      `“${group.name}” is saved and will go on this food when you tap Save food. Your food details above are untouched.`,
                    );
                    setErr(null);
                  }}
                  onUseExisting={(existing) => {
                    setPendingGroups((gs) => (gs.some((x) => x.id === existing.id) ? gs : [...gs, existing]));
                    setMsg(`“${existing.name}” will go on this food when you tap Save food.`);
                    setErr(null);
                  }}
                />
              </div>
            </>
          ) : (
            <p className="text-sm text-muted">You can look here. Changing needs menu permission.</p>
          )}
        </SectionCard>
      ) : null}

      <SectionCard ariaLabel="Selling" variant="stat" className="mb-4">
        <h2 className="mb-2 text-base font-bold sm:text-base">Selling</h2>
        <Switch label={isDeal ? "Selling this deal" : "Selling this food"} checked={selling} disabled={!canManage} onChange={setSelling} />
        <p className="text-sm text-muted">
          {selling
            ? `Customers can order this ${isDeal ? "deal" : "food"} when the menu is live.`
            : `Turned off: customers will not see this ${isDeal ? "deal" : "food"} anywhere until you turn it on.`}
          {!isNew && !isDeal ? " Sold out at one branch only is set in “Where it's sold” above." : ""}
        </p>
      </SectionCard>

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
          clearFormDraft(draftKeyRef.current);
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
                  <span className="block text-sm text-muted">
                    {isNew
                      ? "Extra choices below save with their own button; Save food puts them on this food. Sizes come after the food is saved."
                      : "Sizes and extras save with their own buttons."}
                  </span>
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
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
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
      <Alert tone="info" className="mb-6">
        This food is not on any menu yet, so customers cannot order it. Put it on a menu above.
      </Alert>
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
          Prices cannot be shown — your sign-in cannot list branches. The menu places below still work.
        </p>
      ) : null}
      {placements.map(({ menuName, isPublished, groupName, branchIds, item }, placementIdx) => {
        const overrides = overrideQueries[placementIdx]?.data ?? [];
        // Only branches this menu serves (empty branchIds = every branch,
        // as in the Menu builder) — a branch price/sold-here row for a
        // branch the menu never shows at would change nothing.
        const servedBranches =
          branchIds.length === 0 ? branchList : branchList.filter((b) => branchIds.includes(b.id));
        const servedOverrides = overrides.filter((o) => servedBranches.some((b) => b.id === o.branchId));
        return (
          <SectionCard key={item.id} variant="stat" className="mb-0" ariaLabel={`${productName} on ${menuName}`}>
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
              <div className="mt-4 border-t border-line pt-3">
                <p className="flex flex-wrap items-center gap-2 text-base font-semibold">
                  Different price at a branch
                  {servedOverrides.filter((o) => overrideDiffers(o)).length > 0 ? (
                    <Badge tone="info">
                      {servedOverrides.filter((o) => overrideDiffers(o)).length} branch
                      {servedOverrides.filter((o) => overrideDiffers(o)).length === 1 ? "" : "es"} different
                    </Badge>
                  ) : null}
                </p>
                <p className="mb-2 mt-1 text-sm text-muted">
                  Sold-here and different branch prices{hasSizes ? " (including each size's price)" : ""} are
                  changed in Prices — one row per food at each branch, so price and
                  sold-here are changed together.
                </p>
                <Link
                  to={`/app/menu/branch-prices?menuId=${item.menuId}&q=${encodeURIComponent(productName)}`}
                  className="font-semibold text-brand underline"
                >
                  Change in Prices
                </Link>
              </div>
            ) : null}
          </SectionCard>
        );
      })}
    </div>
  );
}
