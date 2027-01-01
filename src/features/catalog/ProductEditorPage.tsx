import { useEffect, useRef, useState, type ReactNode } from "react";
import { PERM } from "@/lib/permissions";
import { useTimers } from "@/lib/useTimers";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Check, ChevronRight, Copy, Eye, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { ConfirmDialog, Field, PageHeader, ErrorState, SuccessNote, problemMessage, SaveStatus, SectionCard, Alert, ErrorSummary, HelpPopover } from "@/components/shared";
import { Checklist, StickyActionBar, type ChecklistItem } from "@/components/shared/guidance";
import { money } from "@/lib/format";
import { mediaSrcSet, resolveMediaUrl } from "@/lib/mediaUrl";
import { usePermissions } from "@/lib/auth/useSession";
import { ImageUpload } from "@/features/media/ImageUpload";
import { storeApi } from "@/features/store-admin/api";
import { DealsPlanNote, PlanMenuNote, useDealsNotEntitled, useMenuPlanBlocked } from "./PlanMenuNote";
import {
  catalogApi,
  productWriteBody,
  publishAffectedMenusForProduct,
  publishAllMenusForProduct,
  publishOutcomeNote,
  type MenuItemDto,
  type ModifierGroupDto,
  type VariantDto,
  type PublishOutcome,
} from "./api";
import {
  CATALOG_LIMITS,
  discountedPreview,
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
import { AvailabilitySwitch, invalidateCatalogAndStorefront, SeeAsCustomerLink, useUnsavedGuard, useZeroPriceConfirm } from "./catalogUi";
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
      key={`${id ?? "new"}:${searchParams.get("deal") === "1" ? "deal" : "food"}:${searchParams.get("menuId") ?? ""}`}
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
  // Builder Add context (multi-menu): the menu the owner was looking at.
  // Groups, placement and publish scope all belong to THIS menu, never
  // silently to the default menu. Absent = main/default menu (All foods).
  const targetMenuId = isNew ? searchParams.get("menuId") : null;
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
    formDraftKey(`product-editor:${isNew ? `${newIsDeal ? "new-deal" : "new"}${targetMenuId ? `:${targetMenuId}` : ""}` : id}`),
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
    enabled: isDeal || !isNew,
  });
  const usedInDeals = !isNew && !isDeal
    ? (Array.isArray(allProducts.data) ? allProducts.data : []).filter(
        (prod) => prod.isDeal && (prod.dealComponents ?? []).some((c) => c.componentProductId === id),
      )
    : [];
  const [deleteOpen, setDeleteOpen] = useState(false);
  const containingMenus = useQuery({
    queryKey: ["catalog", "product-menus", id],
    queryFn: () => catalogApi.listMenusContainingProduct(id as string),
    enabled: !isNew,
  });
  const branchSummaries = useQuery({
    queryKey: ["store", "branches", "summary"],
    queryFn: storeApi.listBranchSummaries,
  });
  const [liveConfirm, setLiveConfirm] = useState<{ menus: string[]; action: "save" | "retry"; after?: "new" | "close" } | null>(null);
  // Sticky save choice (owner 2026-12-30): "Live now" publishes its
  // menus; "For later" is save only — except menus already live still
  // update, because there is no private draft (said plainly in the bar).
  const [publishChoice, setPublishChoice] = useState<"live" | "later">("live");
  const [busyAction, setBusyAction] = useState<"new" | "close" | null>(null);
  // The last save intent, so retry buttons (extra-choices attach)
  // finish the same Save-and-new / Save-and-close the owner tapped.
  const pendingSaveRef = useRef<{ mode: "later" | "live"; after: "new" | "close" }>({ mode: "later", after: "close" });
  const liveConfirmedRef = useRef(false);
  // Owner rule 2026-12-16: without a group, do not create/add a food.
  // A new food here picks (or makes) its group on the main menu first.
  const [newGroupId, setNewGroupId] = useState(
    isNew && restoredDraftData
      ? restoredDraftData.newGroupId
      : isNew
        ? (searchParams.get("group") ?? "")
        : "",
  );
  // Builder Add/Edit converge here (Concept A): the group/menu context
  // rides the link and Back returns to the builder, not a second editor.
  const backTo = searchParams.get("return") === "builder"
    ? `/app/menu/builder${targetMenuId ? `?menuId=${encodeURIComponent(targetMenuId)}` : ""}`
    : "/app/menu/products";
  const backLabel = backTo === "/app/menu/builder" ? "Menu" : "All foods";
  const [newGroupName, setNewGroupName] = useState<string | null>(
    isNew && restoredDraftData ? restoredDraftData.newGroupName : null,
  );
  const defaultMenu = useQuery({
    queryKey: ["catalog", "menu", "default"],
    queryFn: () => catalogApi.getDefaultMenu(),
    enabled: isNew && !targetMenuId,
  });
  const defaultMenuDetail = useQuery({
    queryKey: ["catalog", "menu", targetMenuId ?? defaultMenu.data?.id],
    queryFn: () => catalogApi.getMenu((targetMenuId ?? defaultMenu.data?.id) as string),
    enabled: isNew && !!(targetMenuId ?? defaultMenu.data),
  });
  const targetMenu = targetMenuId ? defaultMenuDetail.data?.menu : defaultMenu.data;
  const targetMenuName = targetMenu?.name ?? (targetMenuId ? "this menu" : "your main menu");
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
  const createdSectionRef = useRef<{ id: string; menuId: string; name: string; displayOrder: number; concurrencyStamp?: string } | null>(null);
  // Resolve the new menu group, reusing one an earlier attempt made.
  // If the owner renamed it after that partial failure, rename the
  // made group too — never silently keep the old name.
  const resolveNewSectionId = async (menuId: string): Promise<string> => {
    const wanted = (newGroupName ?? "").trim();
    let made = createdSectionRef.current;
    if (made && made.menuId !== menuId) { createdSectionRef.current = null; made = null; }
    if (!made) {
      const section = await catalogApi.createSection(menuId, {
        name: wanted,
        displayOrder: (defaultMenuDetail.data?.sections ?? []).length,
      });
      createdSectionRef.current = {
        id: section.id,
        menuId,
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
        menuId,
        name: renamed.name,
        displayOrder: renamed.displayOrder,
        concurrencyStamp: renamed.concurrencyStamp,
      };
    }
    return made.id;
  };
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoLinkPending, setPhotoLinkPending] = useState(false);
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
  // Concept A: sizes can be typed during Add; they are created right
  // after the food (retry-safe: created names are remembered).
  const [pendingSizes, setPendingSizes] = useState<{ name: string; price: string }[]>(
    isNew && restoredDraftData ? restoredDraftData.pendingSizes : [],
  );
  const createdSizeNames = useRef<Set<string>>(new Set());
  // After a new food saves: success panel (Add another / Open / Done)
  // instead of silently navigating away; publish failure keeps a
  // retry that only republishes.
  const [savedNew, setSavedNew] = useState<{
    productId: string;
    name: string;
    isDeal: boolean;
    groupName: string;
    live: boolean;
    publishFailed: boolean;
  } | null>(null);
  const [pendingLeave, setPendingLeave] = useState<"back" | "add" | "open" | "done" | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewBranchId, setPreviewBranchId] = useState<string>("");
  const [previewSizeLabel, setPreviewSizeLabel] = useState<string>("");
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
    pendingSizes.some((x) => x.name.trim() !== "" || x.price.trim() !== "") ||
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
      pendingSizes: isNew ? pendingSizes : [],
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
      pendingSizes.length === 0;
    // A retained group alone (Save & new blanks the form in the same
    // group) is not kept typing — no draft, no welcome-back banner.
    if (matchesSaved || sanitizeProductEditorDraft(draft) === null)
      clearFormDraft(draftKeyRef.current);
    else saveFormDraft(draftKeyRef.current, draft);
  }, [form, discount, dealComponents, selling, newGroupId, newGroupName, pendingGroups, pendingRestoreSettled, pendingRestoreFailed, typedExtras, pendingSizes, isNew]);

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
    setPendingSizes([]);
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

  // ---- Concept A derived state: status, preview, checklist ----
  const containingList = Array.isArray(containingMenus.data) ? containingMenus.data : [];
  const menuDetailQueries = useQueries({
    queries: containingList.map((m) => ({
      queryKey: ["catalog", "menu", m.id],
      queryFn: () => catalogApi.getMenu(m.id),
    })),
  });
  const placements = menuDetailQueries.flatMap((q, idx) => {
    const menu = containingList[idx];
    if (!q.data || !menu) return [];
    return q.data.items
      .filter((i) => i.productId === id)
      .map((item) => ({
        menu,
        item,
        groupName: q.data.sections.find((sec) => sec.id === item.sectionId)?.name ?? null,
        branchIds: q.data.branchIds ?? [],
      }));
  });
  const overrideQueries = useQueries({
    queries: placements.map(({ item }) => ({
      queryKey: ["catalog", "branch-overrides", item.menuId, item.id],
      queryFn: () => catalogApi.listBranchOverrides(item.menuId, item.id),
    })),
  });
  const branches = Array.isArray(branchSummaries.data) ? branchSummaries.data : [];
  const previewBranch =
    branches.find((b) => b.id === previewBranchId) ?? branches[0] ?? null;
  const parsedBasePrice = (() => {
    const v = parseMoney(form.basePrice, { allowEmpty: true });
    return "error" in v ? null : v.value;
  })();
  const rawSizeLegs = isDeal
    ? []
    : !isNew && detail.data
      ? detail.data.variants.filter((v) => v.isActive).map((v) => ({ label: `Size ${v.name}`, price: v.price }))
      : pendingSizes
          .filter((x) => x.name.trim() !== "")
          .flatMap((x) => {
            const v = parseMoney(x.price, { allowEmpty: true });
            return "error" in v || v.value == null ? [] : [{ label: `Size ${x.name.trim()}`, price: v.value }];
          });
  const sizeLegs = rawSizeLegs.filter(
    (leg, i, all) => all.findIndex((x) => x.label.toLowerCase() === leg.label.toLowerCase()) === i,
  );
  // Discount legs must be genuine customer price legs: branch prices
  // only where the food is actually sold at that branch (sold-here,
  // menu serves the branch, placement available) and only when sizes
  // do not price the food (a branch food price never changes size
  // prices); menu-only prices likewise; duplicates across menus
  // collapse to one leg.
  const branchLegs = sizeLegs.length > 0 ? [] : placements.flatMap((pl, idx) => {
    if (!pl.item.isAvailable) return [];
    const served = pl.branchIds.length === 0 ? branches : branches.filter((b) => pl.branchIds.includes(b.id));
    return (Array.isArray(overrideQueries[idx]?.data) ? overrideQueries[idx].data : [])
      .filter((o) => o.price != null && o.isAvailable && served.some((b) => b.id === o.branchId))
      .map((o) => ({
        label: `${served.find((b) => b.id === o.branchId)?.name ?? "Branch"} price`,
        price: o.price as number,
        key: `branch:${o.branchId}:${o.price}`,
      }));
  });
  const menuItemLegs = sizeLegs.length > 0 ? [] : placements
    .filter((pl) => pl.item.price != null && pl.item.isAvailable)
    .map((pl) => ({
      label: `${pl.menu.name} price`,
      price: pl.item.price as number,
      key: `menu:${pl.menu.id}:${pl.item.price}`,
    }));
  const discountLegs = [...sizeLegs.map((l) => ({ ...l, key: `size:${l.label.toLowerCase()}:${l.price}` })), ...branchLegs, ...menuItemLegs]
    .filter((leg, i, all) => all.findIndex((x) => x.key === leg.key) === i);

  /** After any food-level change: refresh, republish live menus, report. */
  const afterChange = async (okText: string, basicsSaved = false, mode: "later" | "live" = "later") => {
    // FE-06: publish first, invalidate after. "later" republishes only
    // already-live menus (truth: a live menu cannot hold a private
    // draft of this food — there is no backend draft layer); "live"
    // also publishes menus never put live, after scope disclosure.
    const outcome = id && !isNew
      ? mode === "live"
        ? await publishAllMenusForProduct(id)
        : await publishAffectedMenusForProduct(id)
      : { published: [], failed: [], notLive: [], warnings: [] };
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
    return { outcome, note };
  };
  const afterChangeVoid: OnChanged = async (okText) => { await afterChange(okText); };

  const save = async (mode: "later" | "live" = "later", after: "new" | "close" = "close") => {
    if (busyRef.current) return;
    pendingSaveRef.current = { mode, after };
    setErr(null);
    setMsg(null);
    if (photoUploading) {
      setErr("Your photo is still sending. Wait a moment, then save — saving now would save without the photo.");
      return;
    }
    if (photoLinkPending) {
      // A pasted link is not the photo until "Use this image" copies
      // it into the shop; saving now would keep the old photo while
      // looking successful (updated-photo report 2026-12-30).
      setErr("You pasted an image link but have not used it yet. Tap “Use this image” so we copy the picture into your shop, then save — or clear the link to keep the current photo. Nothing was saved yet.");
      document.getElementById("pimage-url")?.focus();
      return;
    }
    if (isNew && !pendingRestoreSettled) {
      // Restored pending extra choices are still being checked;
      // saving now would silently drop them from this food.
      setErr(
        "One moment — we are still putting back the extra choices you picked before. Wait a few seconds, then save again. Nothing was saved yet, and your picks are not lost.",
      );
      document.getElementById("add-ons")?.scrollIntoView?.({ behavior: "smooth", block: "start" });
      return;
    }
    if (isNew && !isDeal && extrasFormDirty) {
      // Typed-but-unsaved extra choices would be lost when Save food
      // navigates away — block plainly instead of discarding them.
      const message =
        "You have typed extra choices below that are not saved yet. Tap “Save these extra choices” to keep them, or clear what you typed there — then save. Nothing was saved yet.";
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
      discountLegPrices: discountLegs.map((l) => l.price),
    });
    const prepProblem =
      form.prepNotes.trim().length > CATALOG_LIMITS.prepNotes
        ? `The kitchen note is too long — please keep it under ${CATALOG_LIMITS.prepNotes} characters.`
        : null;
    const groupProblem = isNew
      ? defaultMenuDetail.isError
        ? `The groups on ${targetMenuName} could not be checked just now. Tap Try again above, then save — nothing was saved yet.`
        : newGroupName !== null
          ? newGroupName.trim()
            ? null
            : "Write the new group's name, or pick a group above."
          : newGroupId
            ? defaultMenuDetail.isLoading || newFoodGroups.some((g) => g.id === newGroupId)
              ? null
              : `That group is not on ${targetMenuName}. Pick a group on this menu, or make a new group.`
            : "Pick a group for this food, or make a new group."
      : null;
    const duplicateGroup =
      isNew && newGroupName !== null && newGroupName.trim()
        ? newFoodGroups.some(
            (g) => g.name.trim().toLowerCase() === newGroupName.trim().toLowerCase(),
          )
          ? `You already have a group called “${newGroupName.trim()}”. Pick it above instead of making it again.`
          : null
        : null;
    const sizeProblem = (() => {
      if (!isNew || isDeal) return null;
      const rows = pendingSizes.filter((x) => x.name.trim() !== "" || x.price.trim() !== "");
      const seen = new Set<string>();
      for (const row of rows) {
        if (!row.name.trim()) return "Write a name for each size, or remove the empty size row.";
        const key = row.name.trim().toLowerCase();
        if (seen.has(key)) return `Two sizes are called “${row.name.trim()}”. Use different names.`;
        seen.add(key);
        const parsed = parseMoney(row.price, { label: "size price" });
        if ("error" in parsed || parsed.value == null)
          return `Write the price for size “${row.name.trim()}”, like 450.`;
      }
      return null;
    })();
    const nextFieldErrors: Record<string, string> = {
      ...((groupProblem ?? duplicateGroup) ? { group: (groupProblem ?? duplicateGroup) as string } : {}),
      ...(sizeProblem ? { sizes: sizeProblem } : {}),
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
      const firstId = ["pname", "pdesc", "pprice", "pgroup", "p-deal-search", "p-discount-value", "pprep", "pending-size-name-0"].find((fid) =>
        fid === "pname" ? nextFieldErrors.name
        : fid === "pdesc" ? nextFieldErrors.description
        : fid === "pprice" ? nextFieldErrors.basePrice
        : fid === "pgroup" ? nextFieldErrors.group
        : fid === "p-deal-search" ? nextFieldErrors.dealComponents
        : fid === "p-discount-value" ? nextFieldErrors.discount
        : fid === "pending-size-name-0" ? nextFieldErrors.sizes
        : nextFieldErrors.prepNotes,
      );
      if (firstId) document.getElementById(firstId)?.focus();
      return;
    }
    const parsedPrice = { value: validated.priceValue };
    const zeroSize = isNew && !isDeal
      ? pendingSizes.find((x) => {
          const parsed = parseMoney(x.price, { allowEmpty: true });
          return !("error" in parsed) && parsed.value === 0 && x.name.trim() !== "";
        })
      : undefined;
    const proceed = async () => {
      // Publish-scope disclosure: putting live a menu that has never
      // been live (or has other waiting changes) puts those changes
      // live too. Ask once, plainly, before it happens.
      if (mode === "live" && !liveConfirmedRef.current) {
        // Scope must be known before anything goes live: an unread
        // menu list is never treated as "nothing else waiting".
        let scopeMenus: { name: string; isPublished: boolean; hasUnpublishedChanges: boolean }[] = [];
        if (isNew) {
          const fresh = defaultMenuDetail.data ?? (await defaultMenuDetail.refetch()).data;
          const freshMenu = targetMenuId ? fresh?.menu : (defaultMenu.data ?? (await defaultMenu.refetch()).data);
          if (!freshMenu) {
            setErr(`We could not check ${targetMenuName} just now, so nothing was put live. Tap Try again above, then save with Live now again.`);
            return;
          }
          if (!freshMenu.isPublished || freshMenu.hasUnpublishedChanges) scopeMenus = [freshMenu];
        } else {
          const menus = containingMenus.data ?? (await containingMenus.refetch()).data;
          if (!menus) {
            setErr("We could not check which menus this is on just now, so nothing was put live. Wait a moment, then save with Live now again.");
            return;
          }
          scopeMenus = menus.filter((m) => !m.isPublished || m.hasUnpublishedChanges);
        }
        if (scopeMenus.length > 0) {
          setLiveConfirm({ menus: scopeMenus.map((m) => m.name), action: "save", after });
          return;
        }
      }
      liveConfirmedRef.current = false;
      void doSave(parsedPrice.value, validated.discountValue, mode, after);
    };
    if (parsedPrice.value === 0 || zeroSize) {
      confirmZero(
        parsedPrice.value === 0
          ? isDeal
            ? `${form.name.trim() || "This deal"} will be free for customers. Is that right?`
            : `${form.name.trim() || "This food"} will be free for customers wherever it has no sizes. Is that right?`
          : `Size “${zeroSize?.name.trim()}” will be free for customers. Is that right?`,
        () => void proceed(),
      );
      return;
    }
    void proceed();
  };


  const createPendingSizes = async (productId: string) => {
    const rows = pendingSizes.filter((x) => x.name.trim() !== "");
    for (const [index, row] of rows.entries()) {
      const key = row.name.trim().toLowerCase();
      if (createdSizeNames.current.has(key)) continue;
      const parsed = parseMoney(row.price, { label: "size price" });
      if ("error" in parsed || parsed.value == null) throw new Error(`Write the price for size “${row.name.trim()}”.`);
      await catalogApi.createVariant(productId, {
        name: row.name.trim(),
        price: parsed.value,
        displayOrder: index,
      });
      createdSizeNames.current.add(key);
    }
  };

  const finishNewFood = async (
    productId: string,
    sectionId: string,
    mode: "later" | "live",
    note: string,
    after: "new" | "close" = "close",
  ) => {
    loadedForm.current = JSON.stringify(form);
    loadedDiscount.current = JSON.stringify(discount);
    loadedComponents.current = JSON.stringify(dealComponents);
    loadedSelling.current = selling;
    setPendingGroups([]);
    setPendingSizes([]);
    draftDoneRef.current = true;
    clearFormDraft(draftKeyRef.current);
    let groupName =
      (newGroupName ?? "").trim() ||
      newFoodGroups.find((g) => g.id === sectionId)?.name ||
      createdSectionRef.current?.name ||
      "";
    if (!groupName) {
      try {
        const fresh = await catalogApi.getMenu(
          targetMenuId ?? defaultMenu.data?.id ?? (await catalogApi.getDefaultMenu()).id,
        );
        groupName = fresh.sections.find((sec) => sec.id === sectionId)?.name ?? "its group";
      } catch {
        groupName = "its group";
      }
    }
    let outcome: PublishOutcome | null = null;
    // For later never republishes: the new food stays out of the
    // live snapshot until Live now (or another menu publish).
    if (mode === "live") outcome = await publishAllMenusForProduct(productId);
    const live = !!outcome && outcome.published.length > 0 && outcome.failed.length === 0;
    const publishFailed = !!outcome && outcome.failed.length > 0;
    const fullNote = outcome
      ? `${note} ${publishOutcomeNote(outcome)}`
      : `${note} It is not live for customers yet — open it and choose “Live now” when you are ready.`;
    await invalidateCatalogAndStorefront(queryClient);
    // Partial/total publish failure — or Live now with nothing actually
    // published — stays here with the saved panel and its retry; the
    // owner is never closed/newed away from a food that is not live.
    if (publishFailed || (mode === "live" && !live)) {
      setSavedNew({ productId, name: form.name.trim() || (isDeal ? "Deal" : "Food"), isDeal, groupName, live, publishFailed });
      setErr(fullNote);
      setMsg(null);
      try { window.scrollTo({ top: 0 }); } catch { /* jsdom */ }
      return;
    }
    setErr(null);
    if (after === "new") {
      // Blank next food in the same group; the success note stays on
      // screen above it (addAnother keeps the group, choice and note).
      addAnother(fullNote);
    } else {
      setMsg(fullNote);
      navigate(backTo, { state: { savedNote: fullNote } });
    }
  };

  const retryPublish = async (confirmed = false) => {
    if (!savedNew || busyRef.current) return;
    if (!confirmed) {
      // Same scope disclosure as the first Put live: this path also
      // publishes whole menus, including any other waiting changes.
      let menus;
      try {
        menus = await catalogApi.listMenusContainingProduct(savedNew.productId);
      } catch {
        setErr("We could not check which menus this is on just now, so nothing was put live. Try again in a moment.");
        return;
      }
      const scope = menus.filter((m) => !m.isPublished || m.hasUnpublishedChanges);
      if (scope.length > 0) {
        setLiveConfirm({ menus: scope.map((m) => m.name), action: "retry" });
        return;
      }
    }
    busyRef.current = true;
    setBusy(true);
    try {
      const outcome = await publishAllMenusForProduct(savedNew.productId);
      const live = outcome.published.length > 0 && outcome.failed.length === 0;
      setSavedNew({ ...savedNew, live, publishFailed: outcome.failed.length > 0 });
      const note = publishOutcomeNote(outcome);
      if (outcome.failed.length > 0) setErr(note);
      else {
        setMsg(note);
        setErr(null);
      }
      await invalidateCatalogAndStorefront(queryClient);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const schedule = useTimers();
  const addAnother = (note?: string) => {
    const sectionId = createdRef.current?.sectionId ?? newGroupId;
    createdRef.current = null;
    // The next food's new group is a NEW group — never reuse or rename
    // the group made for the food just saved.
    createdSectionRef.current = null;
    createdSizeNames.current = new Set();
    attachPendingRef.current = false;
    setAttachFailed(false);
    setSavedNew(null);
    setMsg(note ?? null);
    setErr(null);
    setFieldErrors({});
    setForm({ name: "", description: "", imageUrl: "", basePrice: "", prepNotes: "" });
    setDiscount({ ...NO_DISCOUNT });
    setDealComponents([]);
    setSelling(true);
    setPendingGroups([]);
    setPendingSizes([]);
    setTypedExtras(null);
    setExtrasFormRound((r) => r + 1);
    if (sectionId) {
      setNewGroupId(sectionId);
      setNewGroupName(null);
    }
    loadedForm.current = JSON.stringify({ name: "", description: "", imageUrl: "", basePrice: "", prepNotes: "" });
    loadedDiscount.current = JSON.stringify(NO_DISCOUNT);
    loadedComponents.current = "[]";
    loadedSelling.current = true;
    draftDoneRef.current = false;
    restoredRef.current = null;
    setRestoredDraft(false);
    try { window.scrollTo({ top: 0 }); } catch { /* jsdom */ }
    schedule(() => document.getElementById("pname")?.focus(), 50);
  };

  const doSave = async (priceValue: number | null, discountValue: number | null, mode: "later" | "live" = "later", after: "new" | "close" = "close") => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setBusyAction(after);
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
      if (isNew && createdRef.current && attachPendingRef.current) {
        // The food is already saved and only the extra-choices
        // attach is outstanding — but edits typed since the failure
        // must land first, never be snapshot as if saved. Push the
        // current form (and any group move), then retry the attach.
        const createdId = createdRef.current.productId;
        await catalogApi.updateProduct(createdId, body);
        const menuId = targetMenuId ?? defaultMenu.data?.id ?? (await catalogApi.getDefaultMenu()).id;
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
        if (!isDeal) await createPendingSizes(createdId);
        const attachedNames = pendingGroups.map((g) => `“${g.name}”`).join(", ");
        await finishNewFood(
          createdId,
          sectionId,
          mode,
          skipAttach
            ? "Food saved and put on your menu in its group. Its extra choices are saved in your shop but not on this food yet."
            : `Food saved and put on your menu in its group, with extra choices ${attachedNames} on it.`,
          after,
        );
      } else if (isNew) {
        // F-01: resolve the main menu and the group first — the
        // group rides the create and placement is atomic, so there
        // is no addItem after (re-adding the same group 409s).
        const menuId = targetMenuId ?? defaultMenu.data?.id ?? (await catalogApi.getDefaultMenu()).id;
        const sectionId =
          newGroupName !== null ? await resolveNewSectionId(menuId) : newGroupId;
        if (newGroupName === null) {
          const freshMenu = await catalogApi.getMenu(menuId);
          if (!freshMenu.sections.some((sec) => sec.id === sectionId))
            throw new Error(`That group is not on ${freshMenu.menu.name}. Pick a group on this menu, or make a new group.`);
        }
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
        if (!isDeal) await createPendingSizes(createdId);
        const attachedNames = pendingGroups.map((g) => `“${g.name}”`).join(", ");
        await finishNewFood(
          createdId,
          sectionId,
          mode,
          isDeal
            ? `Deal saved${selling ? "" : ", turned off"} and put on your menu in its group.`
            : !selling
              ? "Food saved and put on your menu in its group, turned off. Turn Available on when you are ready."
              : pendingGroups.length > 0
                ? `Food saved and put on your menu in its group, with extra choices ${attachedNames} on it.`
                : "Food saved and put on your menu in its group.",
          after,
        );
      } else {
        await catalogApi.updateProduct(id as string, body);
        if (selling !== appliedSelling.current) {
          if (selling) await catalogApi.activateProduct(id as string);
          else await catalogApi.deactivateProduct(id as string);
          appliedSelling.current = selling;
        }
        const { outcome, note } = await afterChange(isDeal ? "Deal saved." : "Food saved.", true, mode);
        // Publish truth gates leaving: a failed republish, or Live now
        // with no menu actually published, stays here with the plain
        // note — never close/new as if customers can see it.
        if (outcome.failed.length > 0 || (mode === "live" && outcome.published.length === 0)) {
          setErr(note);
          setMsg(null);
        } else if (after === "new") {
          const placement = placements[0];
          const params = new URLSearchParams();
          if (isDeal) params.set("deal", "1");
          if (placement) {
            params.set("menuId", placement.menu.id);
            if (placement.item.sectionId) params.set("group", placement.item.sectionId);
          }
          if (searchParams.get("return") === "builder") params.set("return", "builder");
          const qs = params.toString();
          navigate(`/app/menu/products/new${qs ? `?${qs}` : ""}`, { state: { savedNote: note } });
        } else {
          navigate(backTo, { state: { savedNote: note } });
        }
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
            ? `${problemMessage(e)} Your ${isDeal ? "deal" : "food"} was already made — save again to finish putting it on the menu. It will not be made twice.`
            : isConcurrencyConflict(e)
              ? CONFLICT_MESSAGE
              : problemMessage(e),
        );
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
      setBusyAction(null);
    }
  };


  const containingUnknown = !isNew && (containingMenus.isLoading || containingMenus.isError);
  const isLive = savedNew?.live || containingList.some((m) => m.isPublished);
  const hasWaiting = dirty || containingList.some((m) => m.hasUnpublishedChanges);
  const statusWords = savedNew
    ? savedNew.live
      ? "Live"
      : savedNew.publishFailed
        ? "Could not put live"
        : "Saved for later — not live yet"
    : isNew
      ? "Not live yet"
      : containingUnknown
        ? "Checking live status…"
        : !selling
          ? "Not selling"
          : placements.length === 0
            ? "Not on any menu yet"
            : isLive && hasWaiting
              ? "Live · Changes waiting"
              : isLive
                ? "Live"
                : "Not live yet";
  const groupSummary = isNew
    ? (newGroupName ?? "").trim() ||
      newFoodGroups.find((g) => g.id === newGroupId)?.name ||
      null
    : placements[0]?.groupName ?? null;
  const extrasCount = isNew
    ? pendingGroups.length
    : (detail.data?.modifierGroups.length ?? 0);
  const cheapestSize = sizeLegs.length
    ? sizeLegs.reduce((a, b) => (b.price < a.price ? b : a))
    : null;
  const checklist: ChecklistItem[] = [
    {
      id: "name",
      label: isDeal ? "Deal name" : "Food name",
      state: form.name.trim() ? "done" : "blocked",
      consequence: form.name.trim() ? undefined : "Customers need a name to order.",
    },
    {
      id: "group",
      label: "Group",
      state: isNew
        ? groupSummary ? "done" : "blocked"
        : containingUnknown
          ? "unknown"
          : placements.length > 0 && groupSummary ? "done" : "blocked",
      consequence: isNew
        ? groupSummary ?? "Every food needs a group."
        : containingUnknown
          ? "Could not check which menus this is on."
          : placements.length === 0
            ? "Not on any menu yet — put it on a menu in Where sold."
            : groupSummary ?? "On a menu with no group — pick a group in Where sold.",
    },
    {
      id: "price",
      label: "Price",
      state: sizeLegs.length > 0 || parsedBasePrice != null ? "done" : "blocked",
      consequence:
        sizeLegs.length > 0
          ? `Priced by sizes, from ${money(cheapestSize?.price ?? 0, detail.data?.product.currency)}`
          : parsedBasePrice != null
            ? parsedBasePrice === 0 ? "Free" : money(parsedBasePrice, detail.data?.product.currency)
            : "Write a price, or add sizes with prices.",
    },
    {
      id: "selling",
      label: "Selling",
      state: selling ? "done" : "blocked",
      consequence: selling ? undefined : "Not selling — customers cannot order it.",
    },
    {
      id: "photo",
      label: "Photo",
      state: form.imageUrl ? "done" : "optional",
      consequence: form.imageUrl ? undefined : "Optional — foods with photos sell better.",
    },
    ...(isDeal
      ? [{
          id: "deal-foods",
          label: "Foods in the deal",
          state: dealComponents.reduce((n, c) => n + c.quantity, 0) >= 2 ? "done" as const : "blocked" as const,
          consequence: dealComponents.reduce((n, c) => n + c.quantity, 0) >= 2
            ? `${dealComponents.reduce((n, c) => n + c.quantity, 0)} items`
            : "A deal needs at least 2 items.",
        }]
      : []),
    {
      id: "live",
      label: "Put live",
      state: containingUnknown && !savedNew
        ? "unknown"
        : isLive && !hasWaiting && selling && (isNew ? !!savedNew : placements.length > 0)
          ? "done"
          : "blocked",
      consequence: statusWords,
    },
  ];
  // Preview truth: the placement serving the preview branch, its
  // per-menu wording, sold-out/not-sold-here state, and the price leg
  // customers there pay — size price wins over branch/menu food price.
  const previewPlacementIdx = placements.findIndex(
    (pl) => !previewBranch || pl.branchIds.length === 0 || pl.branchIds.includes(previewBranch.id),
  );
  const previewPlacement = previewPlacementIdx >= 0 ? placements[previewPlacementIdx] : placements[0];
  const previewOverrides = overrideQueries[previewPlacementIdx >= 0 ? previewPlacementIdx : 0]?.data;
  const previewOverride = previewBranch && previewPlacement
    ? (Array.isArray(previewOverrides) ? previewOverrides : []).find((o) => o.branchId === previewBranch.id)
    : undefined;
  const previewSize =
    sizeLegs.find((l) => l.label === previewSizeLabel) ?? cheapestSize;
  const previewPrice =
    previewSize?.price ??
    (previewOverride?.isAvailable ? previewOverride.price : null) ??
    previewPlacement?.item.price ??
    parsedBasePrice;
  const previewPay =
    previewPrice != null ? (discountedPreview(previewPrice, discount) ?? previewPrice) : null;
  const previewDescription =
    (!isNew ? previewPlacement?.item.description : null) || form.description.trim();

  const availabilityCards = (
    <fieldset>
      <legend className="mb-1 flex items-center gap-1 text-sm font-semibold text-ink">
        Available to order?
        <HelpPopover label="Available to order" text="Available means customers can order it when the menu is live. Not selling hides it everywhere. Sold out now is per menu, in Where sold below — customers see it on that menu but cannot order it. Not sold here is per branch and hides it at that branch only." />
      </legend>
      <div className="grid grid-cols-2 gap-2">
        {([
          { value: true, title: "Available", sub: "Customers can order it" },
          { value: false, title: "Not selling", sub: "Customers will not see it" },
        ] as const).map((opt) => (
          <label
            key={String(opt.value)}
            className={`relative flex min-h-touch cursor-pointer flex-col items-center justify-center gap-0.5 rounded-control border px-2 py-2 text-center transition ${
              selling === opt.value ? "border-brand bg-brand-soft text-brand-deep" : "border-line bg-surface text-ink"
            } ${!canManage ? "cursor-not-allowed opacity-50" : ""}`}
          >
            <input
              type="radio"
              name="food-availability"
              checked={selling === opt.value}
              disabled={!canManage}
              onChange={() => setSelling(opt.value)}
              className="peer sr-only"
            />
            <span className="text-sm font-bold leading-tight">{opt.title}</span>
            <span className="text-xs leading-tight text-muted">{opt.sub}</span>
            {selling === opt.value ? (
              <span aria-hidden className="absolute end-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-brand text-[10px] font-bold text-white">✓</span>
            ) : null}
            <span aria-hidden className="pointer-events-none absolute inset-0 rounded-control peer-focus-visible:ring-2 peer-focus-visible:ring-brand" />
          </label>
        ))}
      </div>
      <p className="mt-1 text-sm text-muted">
        This choice applies when you save{isLive ? " — saving a live food puts the change live" : ""}.
        {!isNew && !isDeal ? " “Sold out now” on a menu and “Not sold here” at a branch are in Where sold below; on a live menu they go live straight away, on a menu that is not live yet they wait until you choose Live now and save." : ""}
      </p>
    </fieldset>
  );

  const previewCard = (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold">Customer preview</h2>
        <Badge tone={isLive && !hasWaiting ? "success" : "warning"}>{statusWords}</Badge>
      </div>
      {branches.length > 1 ? (
        <Field label="Preview branch" htmlFor="preview-branch">
          <Select
            id="preview-branch"
            value={previewBranch?.id ?? ""}
            onChange={(e) => setPreviewBranchId(e.target.value)}
          >
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </Select>
        </Field>
      ) : null}
      <div className="overflow-hidden rounded-card border border-line bg-surface">
        {form.imageUrl ? (
          <img src={resolveMediaUrl(form.imageUrl) ?? undefined} srcSet={mediaSrcSet(form.imageUrl)} sizes="640px" alt="" className="h-36 w-full object-cover" />
        ) : (
          <p className="flex h-28 items-center justify-center bg-brand-soft/50 text-sm text-muted">No photo yet</p>
        )}
        <div className="p-3">
          <p className="flex flex-wrap items-start justify-between gap-2">
            <span className="min-w-0 break-words font-bold">{form.name.trim() || (isDeal ? "Deal name" : "Food name")}</span>
            {previewPay != null ? (
              <span className="shrink-0 text-end">
                {discount.enabled && previewPrice != null && previewPay < previewPrice ? (
                  <span className="block text-sm text-muted line-through">{money(previewPrice, detail.data?.product.currency)}</span>
                ) : null}
                <span className="font-extrabold text-brand-deep">{money(previewPay, detail.data?.product.currency)}</span>
              </span>
            ) : (
              <span className="text-sm text-muted">No price yet</span>
            )}
          </p>
          {previewDescription ? (
            <p className="mt-1 line-clamp-2 break-words text-sm text-muted">{previewDescription}</p>
          ) : null}
          {sizeLegs.length > 0 ? (
            <fieldset className="mt-2">
              <legend className="text-sm font-semibold">Size</legend>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {sizeLegs.map((leg) => (
                  <label key={`${leg.label}:${leg.price}`} className="flex min-h-touch cursor-pointer items-center gap-1.5 rounded-control border border-line px-2.5 text-sm lg:min-h-control">
                    <input type="radio" name="preview-size" checked={previewSize?.label === leg.label} onChange={() => setPreviewSizeLabel(leg.label)} />
                    {leg.label.replace(/^Size /, "")} · {money(discountedPreview(leg.price, discount) ?? leg.price, detail.data?.product.currency)}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          {extrasCount > 0 ? (
            <p className="mt-2 text-sm text-muted">
              Extra choices: {isNew
                ? pendingGroups.map((g) => g.name).join(", ")
                : detail.data?.modifierGroups.map((g) => g.name).join(", ")}
            </p>
          ) : null}
          {!selling ? <Badge tone="warning">Not selling — customers cannot order this</Badge> : null}
          {previewPlacement && !previewPlacement.item.isAvailable ? (
            <Badge tone="warning">Sold out on {previewPlacement.menu.name} — customers see it but cannot order it</Badge>
          ) : null}
          {previewOverride && !previewOverride.isAvailable ? (
            <Badge tone="warning">Not sold here at {previewBranch?.name}</Badge>
          ) : null}
          <p className="mt-2 text-sm text-muted">
            {containingUnknown && !savedNew
              ? "Preview only — live status could not be checked just now."
              : isLive && !hasWaiting && selling
                ? "This is what customers see now."
                : "Preview only — this is not live yet."}
            {previewBranch && branches.length > 1 ? ` Showing ${previewBranch.name} prices.` : ""}
          </p>
        </div>
      </div>
      <h3 className="mb-1 mt-3 text-sm font-bold">Ready to put live?</h3>
      <Checklist label="Ready to put live" items={checklist} />
    </div>
  );

  if (!isNew && detail.isLoading) return <SkeletonPage />;
  if (!isNew && detail.isError) return <ErrorState message={problemMessage(detail.error)} onRetry={() => void detail.refetch()} />;

  return (
    <div>
      {unsavedDialog}
      {zeroDialog}
      <ConfirmDialog
        open={leaveConfirm || pendingLeave !== null}
        title="Leave without saving?"
        body={savedNew && dirty
          ? `You changed this ${savedNew.isDeal ? "deal" : "food"} after it was saved. Those changes are not saved yet and will be lost if you leave. Open this ${savedNew.isDeal ? "deal" : "food"} to save them there.`
          : leaveBody}
        confirmLabel="Yes, leave"
        destructive
        onClose={() => { setLeaveConfirm(false); setPendingLeave(null); }}
        onConfirm={() => {
          const action = pendingLeave;
          setLeaveConfirm(false);
          setPendingLeave(null);
          if (action === "add") addAnother();
          else if (action === "open" && savedNew) navigate(`/app/menu/products/${savedNew.productId}`);
          else navigate(backTo);
        }}
      />
      <PageHeader
        back={{ label: `Back to ${backLabel}`, onClick: () => (dirty ? setPendingLeave("back") : navigate(backTo)) }}
        title={isNew ? (isDeal ? "Add a deal" : "Add food") : isDeal ? "Edit deal" : "Edit food"}
        chip={statusWords}
        fact={
          isNew && !savedNew
            ? "Fill name, group and price, then choose Live now or For later below."
            : dirty
              ? "You have unsaved changes."
              : isLive
                ? "Customers can see this on your live menu."
                : "Saved, but customers do not see it until you choose Live now and save."
        }
        scope={isNew && targetMenuId ? `On ${targetMenuName} — branch prices can differ` : "Whole shop — one menu, branch prices can differ"}
        subtitle={
          isDeal
            ? "Foods sold together for one price."
            : "Name, group and price are enough to start. Everything else can be added later."
        }
        action={<SeeAsCustomerLink />}
      />
      {!canManage ? (
        <Alert tone="info" className="mb-3">
          You can view this {isDeal ? "deal" : "food"}, but not change it. Ask the owner or a
          manager if something must change.
          {planBlocked ? " Your current plan does not include changing the menu." : ""}
          {newIsDeal && dealsNotEntitled ? " Deals are not in your current plan." : ""}
        </Alert>
      ) : null}
      {usedInDeals.length > 0 ? (
        <Alert tone="info" className="mb-3">
          Used in a deal: {usedInDeals.map((d) => `“${d.name}”`).join(", ")} includes this food.
          Changing its name or price also changes what customers see in that deal. Deleting it
          will warn you first.
        </Alert>
      ) : null}
      <ErrorSummary
        errors={Object.entries(fieldErrors).map(([key, message]) => ({
          fieldId:
            key === "name" ? "pname"
            : key === "description" ? "pdesc"
            : key === "basePrice" ? "pprice"
            : key === "group" ? "pgroup"
            : key === "discount" ? "p-discount-value"
            : key === "dealComponents" ? "p-deal-search"
            : key === "prepNotes" ? "pprep"
            : key === "sizes" ? "pending-size-name-0"
            : key === "imageUrl" ? "pimage"
            : "add-ons",
          message,
        }))}
      />
      {savedNew ? (
        <section aria-label="Saved" className="mb-4 rounded-card border border-brand/40 bg-brand-soft/50 p-3.5">
          <h2 className="flex items-center gap-1.5 text-base font-bold">
            <Check className="h-5 w-5 text-brand" aria-hidden />
            {savedNew.name} {savedNew.live ? "is live" : "is saved"}
          </h2>
          <p className="mt-1 text-sm text-muted">
            {savedNew.live
              ? `Customers can now see it in ${savedNew.groupName}.`
              : savedNew.publishFailed
                ? "It is saved in its group, but putting it live did not finish. Your saved food is safe — try putting it live again."
                : `It is saved in ${savedNew.groupName}, but not live yet. Customers do not see it until you Put live now.`}
          </p>
          {dirty ? (
            <p className="mt-2 text-sm font-medium text-warning" role="alert">
              You have changed things below after saving. Those changes are not saved yet —
              open this {savedNew.isDeal ? "deal" : "food"} to save them there, or leave and lose them.
            </p>
          ) : null}
          <span className="mt-2.5 flex flex-wrap gap-2">
            {savedNew.publishFailed || !savedNew.live ? (
              <Button disabled={busy} onClick={() => void retryPublish()}>
                {busy ? "Putting live…" : savedNew.publishFailed ? "Try putting live again" : "Put live now"}
              </Button>
            ) : null}
            <Button variant="outline" disabled={busy} onClick={() => (dirty ? setPendingLeave("add") : addAnother())}>
              <Plus className="h-4 w-4" aria-hidden /> Add another {savedNew.isDeal ? "deal" : "food"} in {savedNew.groupName}
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => (dirty ? setPendingLeave("open") : navigate(`/app/menu/products/${savedNew.productId}`))}
            >
              Open this {savedNew.isDeal ? "deal" : "food"}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => (dirty ? setPendingLeave("done") : navigate(backTo))}>
              Done — back to {backLabel}
            </Button>
          </span>
        </section>
      ) : null}
      <ConfirmDialog
        open={liveConfirm !== null}
        title="Put the whole menu live?"
        body={`Putting this ${isDeal ? "deal" : "food"} live puts the whole of ${(liveConfirm?.menus ?? []).join(", ")} live — any other waiting changes on ${(liveConfirm?.menus.length ?? 0) === 1 ? "that menu" : "those menus"} go live too, and customers will see them. Nothing else is changed.`}
        confirmLabel="Yes, put live now"
        onClose={() => setLiveConfirm(null)}
        onConfirm={() => {
          const action = liveConfirm?.action;
          setLiveConfirm(null);
          if (action === "retry") void retryPublish(true);
          else {
            liveConfirmedRef.current = true;
            void save("live", liveConfirm?.after ?? "close");
          }
        }}
      />
      {isDeal && detail.data ? (
        <p className="mb-2"><DealBadge product={detail.data.product} /></p>
      ) : null}
      <PlanMenuNote />
      {newIsDeal ? <DealsPlanNote /> : null}
      {restoredDraft && !savedNew ? (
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
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? (
        <div className="mb-4">
          <ErrorState message={err} />
          {attachFailed && createdRef.current ? (
            <span className="mt-2 flex flex-wrap gap-2">
              <Button variant="outline" disabled={busy || photoLinkPending} onClick={() => void save(pendingSaveRef.current.mode, pendingSaveRef.current.after)}>
                Try adding the extra choices again
              </Button>
              <Button
                variant="ghost"
                disabled={busy || photoLinkPending}
                onClick={() => {
                  // Save the current form first (save() pushes it
                  // before skipping the attach) — unsaved edits are
                  // never discarded or snapshot as saved.
                  continueWithoutRef.current = true;
                  void save(pendingSaveRef.current.mode, pendingSaveRef.current.after);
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
      <p className="mb-3 lg:hidden">
        <Button variant="outline" onClick={() => setPreviewOpen(true)}>
          <Eye className="h-4 w-4" aria-hidden /> Preview
        </Button>
      </p>
      <Dialog open={previewOpen} onClose={() => setPreviewOpen(false)} title="Customer preview">
        {previewCard}
        <Button className="mt-3 w-full" onClick={() => setPreviewOpen(false)}>
          Back to editing
        </Button>
      </Dialog>
      <div data-food-editor-grid className="lg:grid lg:grid-cols-[minmax(0,760px)_360px] lg:items-start lg:gap-5">
      <div className="min-w-0">
      <SectionCard ariaLabel="Food details" variant="stat" className="mb-3">
        <h2 className="mb-1 flex items-center gap-1.5 text-base font-bold">
          <span aria-hidden className="flex h-6 w-6 items-center justify-center rounded-full bg-brand text-xs font-bold text-white">1</span>
          {isDeal ? "Deal details" : "Food details"}
          <HelpPopover label="Food details" text="Name and group are required. Description and photo are optional and can be added later." />
        </h2>
        <p className="mb-3 text-sm text-muted">* Required. Everything else can be added later.</p>
        <Field label={`${isDeal ? "Deal name" : "Food name"} *`} htmlFor="pname" example={isDeal ? "Burger Deal" : "Chicken Burger"} helper={`${form.name.length} / ${CATALOG_LIMITS.productName}`}>
          <Input id="pname" className="w-full" maxLength={CATALOG_LIMITS.productName} value={form.name} onChange={set("name")} disabled={!canManage} aria-invalid={!!fieldErrors.name || undefined} aria-describedby={fieldErrors.name ? "pname-error" : undefined} />
          {fieldErrors.name ? <p id="pname-error" role="alert" className="mt-1 text-sm font-medium text-danger">{fieldErrors.name}</p> : null}
        </Field>
        {isNew ? (
          <Field label="Group *" htmlFor="pgroup" helper={`Every food needs a group on ${targetMenuName}. Customers find foods by group.`} error={fieldErrors.group}>
            <Select
              id="pgroup"
              value={newGroupName !== null ? "__new" : newGroupId}
              onChange={(e) => {
                if (e.target.value === "__new") { setNewGroupName(""); }
                else { setNewGroupName(null); setNewGroupId(e.target.value); }
              }}
              className="w-full"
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
                className="mt-2 w-full"
                disabled={!canManage}
              />
            ) : null}
            {defaultMenuDetail.isLoading ? (
              <p className="mt-1 text-sm text-muted" role="status">Loading groups on {targetMenuName}…</p>
            ) : defaultMenuDetail.isError ? (
              <span className="mt-1 flex flex-wrap items-center gap-2 text-sm font-medium text-warning" role="alert">
                Groups on {targetMenuName} could not be loaded.
                <Button size="sm" variant="outline" onClick={() => void defaultMenuDetail.refetch()}>Try again</Button>
              </span>
            ) : null}
            {newFoodGroups.length === 0 && !defaultMenuDetail.isLoading && !defaultMenuDetail.isError && newGroupName === null ? (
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
          <DescriptionField id="pdesc" value={form.description} onChange={(v) => setForm((f) => ({ ...f, description: v }))} error={fieldErrors.description} disabled={!canManage} />
          <div className="mb-1">
            <p className="mb-1 text-sm font-semibold text-ink">Photo <span className="font-normal text-muted">(optional)</span></p>
            <ImageUpload
              id="pimage"
              purpose="menu-item"
              value={form.imageUrl || null}
              onChange={(url) => setForm((f) => ({ ...f, imageUrl: url ?? "" }))}
              onUploadingChange={setPhotoUploading}
              onPendingLinkChange={setPhotoLinkPending}
              descriptiveName={form.name.trim() || undefined}
              entityKind={isDeal ? "deal" : "product"}
              entityId={isNew ? undefined : id}
              disabled={!canManage}
            />
            {photoLinkPending ? (
              <p className="mt-1 text-sm font-medium text-warning" role="alert">
                You pasted an image link but have not used it yet. Tap “Use this image” so we
                copy the picture into your shop, then save — or clear the link to keep the
                current photo. Saving is paused until then.
              </p>
            ) : null}
            {fieldErrors.imageUrl ? <p id="pimage-error" role="alert" className="mt-1 text-sm font-medium text-danger">{fieldErrors.imageUrl}</p> : null}
          </div>
      </SectionCard>

      <SectionCard ariaLabel="Price" variant="stat" className="mb-3">
        <h2 className="mb-2 flex items-center gap-1.5 text-base font-bold">
          <span aria-hidden className="flex h-6 w-6 items-center justify-center rounded-full bg-brand text-xs font-bold text-white">2</span>
          Price
          <HelpPopover label="Price" text="This is the price customers pay. Leave it empty only when sizes carry the prices. A discount comes off this price and size prices." />
        </h2>
        <Field label={plainPriceLabel(detail.data?.product.currency, isDeal)} htmlFor="pprice" example="450" helper={isDeal ? undefined : "Leave empty if sizes have the prices."}>
          <Input id="pprice" className="w-full" type="text" inputMode="decimal" min={0} step="0.01" value={form.basePrice} onChange={set("basePrice")} disabled={!canManage} aria-invalid={!!fieldErrors.basePrice || undefined} aria-describedby={fieldErrors.basePrice ? "pprice-error" : undefined} />
          {fieldErrors.basePrice ? <p id="pprice-error" role="alert" className="mt-1 text-sm font-medium text-danger">{fieldErrors.basePrice}</p> : null}
        </Field>
          <DiscountFields
            idPrefix="p"
            draft={discount}
            onChange={setDiscount}
            error={fieldErrors.discount}
            usualPrice={sizeLegs.length > 0 ? null : (() => { const v = parseMoney(form.basePrice, { allowEmpty: true }); return "error" in v ? null : v.value; })()}
            currency={detail.data?.product.currency}
            disabled={!canManage}
            legs={discountLegs}
          />
      </SectionCard>


      {!isDeal ? (
        <SummaryRow
          id="sizes"
          step={3}
          title="Sizes"
          value={sizeLegs.length ? sizeLegs.map((l) => l.label.replace(/^Size /, "")).join(", ") : "No sizes"}
          hint="Optional"
          defaultOpen={typeof window !== "undefined" && window.location.hash === "#sizes"}
        >
          {!isNew && detail.data ? (
            <VariantsEditor productId={id as string} variants={detail.data.variants} currency={detail.data.product.currency} canManage={canManage} onChanged={afterChangeVoid} />
          ) : null}

        {isNew && !isDeal ? (
          <div>
            <p className="mb-2 text-sm text-muted">
              Add sizes now, like Half and Full — they are created when you save this food.
              Customer pays the size price.
            </p>
            {fieldErrors.sizes ? (
              <p role="alert" className="mb-2 text-sm font-medium text-danger">{fieldErrors.sizes}</p>
            ) : null}
            <ul className="space-y-2">
              {pendingSizes.map((row, i) => (
                <li key={i} className="flex flex-wrap items-end gap-2">
                  <span className="min-w-0 flex-1 basis-32">
                    <label htmlFor={`pending-size-name-${i}`} className="mb-1 block text-sm font-semibold">Size name</label>
                    <Input
                      id={`pending-size-name-${i}`}
                      className="w-full"
                      maxLength={CATALOG_LIMITS.variantName}
                      value={row.name}
                      disabled={!canManage}
                      placeholder="e.g. Large"
                      onChange={(e) => setPendingSizes((rows) => rows.map((r, j) => j === i ? { ...r, name: e.target.value } : r))}
                    />
                  </span>
                  <span className="min-w-0 flex-1 basis-28">
                    <label htmlFor={`pending-size-price-${i}`} className="mb-1 block text-sm font-semibold">{plainPriceLabel(detail.data?.product.currency)}</label>
                    <Input
                      id={`pending-size-price-${i}`}
                      className="w-full"
                      type="text"
                      inputMode="decimal"
                      value={row.price}
                      disabled={!canManage}
                      placeholder="450"
                      onChange={(e) => setPendingSizes((rows) => rows.map((r, j) => j === i ? { ...r, price: e.target.value } : r))}
                    />
                  </span>
                  <span className="flex gap-1">
                    <Button type="button" size="compact" variant="ghost" disabled={!canManage || i === 0} aria-label={`Move size ${row.name || i + 1} up`}
                      onClick={() => setPendingSizes((rows) => { const next=[...rows]; [next[i-1],next[i]]=[next[i] as never,next[i-1] as never]; return next; })}>
                      <ArrowUp className="h-4 w-4" aria-hidden />
                    </Button>
                    <Button type="button" size="compact" variant="ghost" disabled={!canManage || i === pendingSizes.length - 1} aria-label={`Move size ${row.name || i + 1} down`}
                      onClick={() => setPendingSizes((rows) => { const next=[...rows]; [next[i+1],next[i]]=[next[i] as never,next[i+1] as never]; return next; })}>
                      <ArrowDown className="h-4 w-4" aria-hidden />
                    </Button>
                    <Button type="button" size="compact" variant="ghost" disabled={!canManage} aria-label={`Remove size ${row.name || i + 1}`}
                      onClick={() => setPendingSizes((rows) => rows.filter((_, j) => j !== i))}>
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </Button>
                  </span>
                  {row.name.trim() && row.price.trim() ? (
                    <span className="w-full text-sm text-muted">
                      Customer pays {(() => { const v=parseMoney(row.price,{allowEmpty:true}); return "error" in v || v.value==null ? "—" : money(discountedPreview(v.value, discount) ?? v.value, detail.data?.product.currency); })()} for {row.name.trim()}.
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            {canManage ? (
              <Button type="button" variant="outline" className="mt-2.5" onClick={() => setPendingSizes((rows) => [...rows, { name: "", price: "" }])}>
                <Plus className="h-4 w-4" aria-hidden /> {pendingSizes.length ? "Add another size" : "Add a size"}
              </Button>
            ) : null}
          </div>
        ) : null}

        </SummaryRow>
      ) : null}

      {!isDeal ? (
        <SummaryRow
          id="add-ons"
          step={4}
          title="Extra choices"
          value={extrasCount ? `${extrasCount} set${extrasCount === 1 ? "" : "s"} of choices` : "None"}
          hint="Optional"
          defaultOpen={typeof window !== "undefined" && window.location.hash === "#add-ons"}
        >
          {!isNew && detail.data ? (
            <ModifierGroupsEditor productId={id as string} groups={detail.data.modifierGroups} currency={detail.data.product.currency} canManage={canManage} onChanged={afterChangeVoid} />
          ) : null}
          {isNew ? (
            <>
          <h2 className="mb-1 text-base font-bold sm:text-base">Extra choices</h2>
          <p className="mb-2.5 text-sm text-muted">
            You can make extra choices now, before saving this food — like “Drink choice” with Coke and
            Sprite. They save straight away with their own button and go on this food when you save this food. Sizes above are added when you save too. If you leave without saving this food, extra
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
                      ? `“${picked[0]?.name}” will go on this food when you save.`
                      : `${picked.length} sets of extra choices will go on this food when you save.`,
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
                      `“${group.name}” is saved and will go on this food when you save. Your food details above are untouched.`,
                    );
                    setErr(null);
                  }}
                  onUseExisting={(existing) => {
                    setPendingGroups((gs) => (gs.some((x) => x.id === existing.id) ? gs : [...gs, existing]));
                    setMsg(`“${existing.name}” will go on this food when you save.`);
                    setErr(null);
                  }}
                />
              </div>
            </>
          ) : (
            <p className="text-sm text-muted">You can look here. Changing needs menu permission.</p>
          )}

            </>
          ) : null}
        </SummaryRow>
      ) : null}

      <SummaryRow
        step={5}
        title="Where sold"
        value={
          isNew
            ? `${branches.length > 1 ? "All branches" : branches[0]?.name ?? "Main branch"}${groupSummary ? ` · ${groupSummary}` : ""}`
            : placements.length
              ? placements.map((pl) => `${pl.menu.name}${pl.groupName ? ` · ${pl.groupName}` : ""}`).join(", ")
              : "Not on any menu yet"
        }
        hint={selling ? "Available" : "Not selling"}
      >
        {availabilityCards}
        {!isNew && detail.data ? (
          <div className="mt-3">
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
              onChanged={afterChangeVoid}
            />
          </div>
        ) : (
          <p className="mt-2 text-sm text-muted">
            This {isDeal ? "deal" : "food"} goes on {targetMenuName} in its group, sold at{" "}
            {branches.length > 1 ? "every branch at the same price" : "your branch"}. After saving,
            open Where sold here to change branches, branch prices or order ways.
          </p>
        )}
      </SummaryRow>

      <SummaryRow
        step={6}
        title="Kitchen note"
        value={form.prepNotes.trim() ? form.prepNotes.trim() : "None"}
        hint="Optional"
      >
          <Field label="Note for the kitchen" htmlFor="pprep" optional helper={`Staff only. ${form.prepNotes.length} / ${CATALOG_LIMITS.prepNotes}`}>
            <Input id="pprep" className="w-full" maxLength={CATALOG_LIMITS.prepNotes} value={form.prepNotes} onChange={set("prepNotes")} disabled={!canManage} placeholder="e.g. Always well done" aria-invalid={!!fieldErrors.prepNotes || undefined} aria-describedby={fieldErrors.prepNotes ? "pprep-error" : undefined} />
            {fieldErrors.prepNotes ? <p id="pprep-error" role="alert" className="mt-1 text-sm font-medium text-danger">{fieldErrors.prepNotes}</p> : null}
          </Field>

        <p className="text-sm text-muted">Staff only — customers never see this note.</p>
      </SummaryRow>


      {!isNew && detail.data ? (
        <SummaryRow step={7} title={`Copy or delete this ${isDeal ? "deal" : "food"}`} value={detail.data.product.name}>
          <p className="mb-2.5 text-sm text-muted">
            To stop selling for a while, use “Not selling” or take it off the menu in Where sold —
            do not delete. Deleting removes it for good; past orders keep their record.
            {usedInDeals.length > 0
              ? ` ${usedInDeals.map((d) => `“${d.name}”`).join(", ")} includes this food — the deal must be fixed or taken off before deleting can finish.`
              : ""}
          </p>
          {canManage ? (
            <span className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  void (async () => {
                    try {
                      const copy = await catalogApi.copyProduct(id as string);
                      await invalidateCatalogAndStorefront(queryClient);
                      navigate(`/app/menu/products/${copy.product.id}`, {
                        state: { savedNote: `Copy made — this is the new copy of “${detail.data?.product.name}”. The original is unchanged. Check its name, price and group, then choose Live now and save.` },
                      });
                    } catch (e) {
                      setErr(problemMessage(e));
                    }
                  })();
                }}
              >
                <Copy className="h-4 w-4" aria-hidden /> Copy this {isDeal ? "deal" : "food"}
              </Button>
              <Button variant="destructive" disabled={busy} onClick={() => setDeleteOpen(true)}>
                Delete {detail.data.product.name}
              </Button>
            </span>
          ) : (
            <p className="text-sm text-muted">You can look here. Changing needs menu permission.</p>
          )}
        </SummaryRow>
      ) : null}
      <DeleteProductDialog
        product={deleteOpen && detail.data ? detail.data.product : null}
        onClose={() => setDeleteOpen(false)}
        onDone={() => {
          clearFormDraft(draftKeyRef.current);
          loadedForm.current = JSON.stringify(form);
          loadedDiscount.current = JSON.stringify(discount);
          void invalidateCatalogAndStorefront(queryClient);
          navigate(backTo);
        }}
      />
      </div>
      <aside className="sticky top-4 hidden lg:block" aria-label="Customer preview and checklist">
        <div className="rounded-card border border-line bg-surface p-3.5">{previewCard}</div>
      </aside>
      </div>
      {canManage && !savedNew ? (
        // Owner FINAL action bar (2026-12-30 correction: STATIC
        // at the end of the form, normal flow — no sticky/fixed
        // flush bar; layout from prototype sticky-b-vstack):
        // bar = form container width/alignment
        // (inset="form", not full viewport); Live now / For later
        // inside the bar at the form's left part only (same grid
        // template as the form, so it tracks the left column at
        // lg and is full width on phones); Cancel soft-red at the
        // left edge (word on large screens, ✕ on small); Save
        // buttons compact at the right edge of that left part.
        <StickyActionBar
          label={isDeal ? "Save this deal" : "Save this food"}
          inset="form"
          sticky={false}
          status={
            <div className="w-full lg:grid lg:grid-cols-[minmax(0,760px)_360px] lg:gap-5">
              <fieldset className="min-w-0">
                <legend className="sr-only">When you save</legend>
                <div className="mb-1.5 flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                  <span
                    id="when-you-save-label"
                    data-when-you-save-label
                    className="text-[15px] font-bold leading-tight text-ink"
                  >
                    When you save
                  </span>
                  <span className="text-[13px] leading-tight text-muted sm:text-end">
                    {photoLinkPending && !busy ? (
                      <span className="font-semibold">Image link not used yet — saving paused</span>
                    ) : photoUploading && !busy ? (
                      <span className="font-semibold">Photo sending…</span>
                    ) : busy || dirty || !isNew ? (
                      <SaveStatus
                        state={busy ? "saving" : dirty ? "unsaved" : "saved"}
                        what={isDeal ? "Deal" : "Food"}
                      />
                    ) : (
                      statusWords
                    )}
                  </span>
                </div>
                <span
                  className="grid grid-cols-2 items-stretch gap-2"
                  role="radiogroup"
                  aria-labelledby="when-you-save-label"
                >
                  {([
                    { value: "live", title: "Live now", sub: "Customers see it" },
                    { value: "later", title: "For later", sub: "Save only" },
                  ] as const).map((opt) => (
                    <label
                      key={opt.value}
                      className={`relative flex min-h-[54px] min-w-0 cursor-pointer flex-col items-start justify-center gap-px rounded-control border-2 px-2.5 py-1.5 text-start transition sm:min-h-touch sm:flex-row sm:items-baseline sm:gap-2 sm:px-3 ${
                        publishChoice === opt.value ? "border-brand bg-brand-soft" : "border-line bg-surface"
                      } ${busy ? "cursor-not-allowed opacity-50" : ""}`}
                    >
                      <input
                        type="radio"
                        name="food-publish-choice"
                        checked={publishChoice === opt.value}
                        disabled={busy}
                        onChange={() => setPublishChoice(opt.value)}
                        className="peer sr-only"
                      />
                      <span className="block w-full truncate whitespace-nowrap text-[15px] font-bold leading-tight text-ink sm:w-auto">
                        {opt.title}
                      </span>
                      <span className="block w-full truncate whitespace-nowrap text-xs leading-tight text-muted sm:w-auto">
                        {opt.sub}
                      </span>
                      {publishChoice === opt.value ? (
                        <span aria-hidden className="absolute end-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-brand text-[10px] font-bold text-white">✓</span>
                      ) : null}
                      <span aria-hidden className="pointer-events-none absolute inset-0 rounded-control peer-focus-visible:ring-2 peer-focus-visible:ring-brand" />
                    </label>
                  ))}
                </span>
                <span className="mt-1 block text-xs text-muted">
                  {publishChoice === "live"
                    ? isNew
                      ? "Customers will see it in its group."
                      : isLive
                        ? "Customers see the change. Menus not live yet go live too."
                        : "Its menus go live, so customers will see it."
                    : isNew
                      ? "Saved in its group, not live yet."
                      : isLive
                        ? "Already-live menus still update — there is no private draft. Menus not live yet stay not live."
                        : "Saved only — customers do not see it yet."}
                </span>
              </fieldset>
            </div>
          }
        >
          <div className="grid w-full lg:grid-cols-[minmax(0,760px)_360px] lg:gap-5">
            <div data-food-save-actions className="flex min-w-0 items-stretch gap-1.5 sm:gap-2">
              <Button
                variant="softDanger"
                aria-label="Cancel"
                title="Cancel"
                className="h-auto min-h-[48px] w-11 shrink-0 px-0 text-[15px] font-semibold leading-tight sm:w-auto sm:px-3.5"
                disabled={busy}
                onClick={() => (dirty ? setLeaveConfirm(true) : navigate(backTo))}
              >
                <span className="hidden sm:inline">Cancel</span>
                <span aria-hidden className="text-xl leading-none sm:hidden">✕</span>
              </Button>
              <span aria-hidden className="min-w-0 flex-1" />
              <Button
                variant="outline"
                className="h-auto min-h-[48px] min-w-0 px-2 py-2 text-[13px] font-semibold leading-tight sm:px-3.5 sm:text-sm"
                onClick={() => void save(publishChoice, "new")}
                disabled={busy || photoUploading || photoLinkPending}
              >
                {busy && busyAction === "new"
                  ? publishChoice === "live" ? "Putting live…" : "Saving…"
                  : photoUploading ? "Photo sending…"
                  : publishChoice === "live" ? "Save live & new" : "Save & new"}
              </Button>
              <Button
                className="h-auto min-h-[48px] min-w-0 px-2 py-2 text-[13px] font-semibold leading-tight sm:px-3.5 sm:text-sm"
                onClick={() => void save(publishChoice, "close")}
                disabled={busy || photoUploading || photoLinkPending}
              >
                {busy && busyAction === "close"
                  ? publishChoice === "live" ? "Putting live…" : "Saving…"
                  : photoUploading ? "Photo sending…"
                  : publishChoice === "live" ? "Save live & close" : "Save & close"}
              </Button>
            </div>
          </div>
        </StickyActionBar>
      ) : null}
    </div>
  );
}


/** Concept A summary row: one compact line (title + current value)
 *  that opens the full editor for that part. Optional parts stay
 *  visible as rows — never hidden, never expanded by default. */
export function SummaryRow({
  id,
  step,
  title,
  value,
  hint,
  defaultOpen = false,
  children,
}: {
  id?: string;
  step: number;
  title: string;
  value: string;
  hint?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <details
      id={id}
      open={defaultOpen}
      className="group mb-3 scroll-mt-24 rounded-card border border-line bg-surface"
    >
      <summary className="flex min-h-touch cursor-pointer list-none items-center gap-2 px-3.5 py-2.5 lg:min-h-11">
        <span aria-hidden className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-bold text-brand-deep">
          {step}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-bold leading-tight">{title}</span>
          <span className="block truncate text-sm text-muted">
            {value}
            {hint ? <span> · {hint}</span> : null}
          </span>
        </span>
        <ChevronRight className="h-5 w-5 shrink-0 text-muted transition-transform group-open:rotate-90" aria-hidden />
      </summary>
      <div className="border-t border-line px-3.5 py-3">{children}</div>
    </details>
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
  const menus = Array.isArray(containing.data) ? containing.data : [];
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
    sections: { id: string; name: string; isActive: boolean }[];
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
        sections: q.data.sections,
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
  const [branchPriceDraft, setBranchPriceDraft] = useState<Record<string, string>>({});
  const [wordingDraft, setWordingDraft] = useState<Record<string, string>>({});
  const [wordingError, setWordingError] = useState<Record<string, string>>({});
  const [takeOffId, setTakeOffId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const branchList = Array.isArray(branches.data) ? branches.data : [];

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
      {placements.map(({ menuName, isPublished, groupName, branchIds, sections, item }, placementIdx) => {
        const overrides = Array.isArray(overrideQueries[placementIdx]?.data) ? overrideQueries[placementIdx].data : [];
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
            <div className="mb-3">
              <label htmlFor={`placement-desc-${item.id}`} className="mb-1 block text-sm font-semibold">
                Wording on {menuName} only <span className="font-normal text-muted">(optional)</span>
              </label>
              <Input
                id={`placement-desc-${item.id}`}
                className="w-full"
                maxLength={CATALOG_LIMITS.placementDescription}
                value={wordingDraft[item.id] ?? item.description ?? ""}
                disabled={!canManage || busy}
                placeholder="Shown on this menu instead of the description"
                aria-invalid={!!wordingError[item.id] || undefined}
                onChange={(e) => setWordingDraft((d) => ({ ...d, [item.id]: e.target.value }))}
              />
              <p className="mt-1 text-sm text-muted">
                Shown on {menuName} instead of the food description. Leave empty to use the description everywhere.
              </p>
              {wordingError[item.id] ? (
                <p role="alert" className="mt-1 text-sm font-medium text-danger">{wordingError[item.id]}</p>
              ) : null}
              {canManage && (wordingDraft[item.id] ?? item.description ?? "") !== (item.description ?? "") ? (
                <span className="mt-1.5 flex flex-wrap gap-2">
                  <Button
                    size="compact"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      const value = (wordingDraft[item.id] ?? "").trim();
                      if (value.length > CATALOG_LIMITS.placementDescription) {
                        setWordingError((e) => ({ ...e, [item.id]: `The wording on this menu is too long — please keep it under ${CATALOG_LIMITS.placementDescription} characters.` }));
                        return;
                      }
                      setWordingError((e) => ({ ...e, [item.id]: "" }));
                      void act(
                        () =>
                          catalogApi.updateItem(item.menuId, item.id, {
                            sectionId: item.sectionId ?? null,
                            price: item.price ?? null,
                            description: value || null,
                            displayOrder: item.displayOrder,
                            isAvailable: item.isAvailable,
                            dineIn: item.dineIn,
                            takeaway: item.takeaway,
                            whatsAppOrdering: item.whatsAppOrdering,
                            delivery: item.delivery,
                            concurrencyStamp: item.concurrencyStamp ?? null,
                          }),
                        value
                          ? `${productName} wording saved for ${menuName} only.`
                          : `${productName} now uses its description on ${menuName} too.`,
                      ).then((ok) => {
                        if (ok) setWordingDraft((d) => { const next = { ...d }; delete next[item.id]; return next; });
                      });
                    }}
                  >
                    Save wording for {menuName}
                  </Button>
                  <Button
                    size="compact"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setWordingDraft((d) => { const next = { ...d }; delete next[item.id]; return next; })}
                  >
                    Undo typing
                  </Button>
                </span>
              ) : null}
            </div>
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
                      onToggle={() => {
                        const onCount = channels.filter((c) => item[c.key]).length;
                        if (item[key] && onCount <= 1) {
                          setErr("Pick at least one order way, or take the food off the menu below.");
                          return;
                        }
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
                        );
                      }}
                    />
                  ) : (
                    <Badge tone={item[key] ? "success" : "neutral"}>{item[key] ? "On" : "Off"}</Badge>
                  )}
                </span>
              ))}
            </div>
            {canManage ? (
              <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-line pt-3">
                <Button
                  variant={item.isAvailable ? "outline" : "primary"}
                  disabled={busy}
                  onClick={() =>
                    void act(
                      () =>
                        catalogApi.updateItem(item.menuId, item.id, {
                          sectionId: item.sectionId ?? null,
                          price: item.price ?? null,
                          description: item.description ?? null,
                          displayOrder: item.displayOrder,
                          isAvailable: !item.isAvailable,
                          dineIn: item.dineIn,
                          takeaway: item.takeaway,
                          whatsAppOrdering: item.whatsAppOrdering,
                          delivery: item.delivery,
                          concurrencyStamp: item.concurrencyStamp ?? null,
                        }),
                      item.isAvailable
                        ? `${productName} is sold out now on ${menuName} — on a live menu customers see it but cannot order it; a menu that is not live yet stays not live.`
                        : `${productName} is available again on ${menuName}.`,
                    )
                  }
                >
                  {item.isAvailable ? `Sold out now on ${menuName}` : `Available again on ${menuName}`}
                </Button>
                <span className="min-w-0">
                  <label htmlFor={`group-move-${item.id}`} className="mb-1 block text-sm font-semibold">
                    Group on {menuName}
                  </label>
                  <Select
                    id={`group-move-${item.id}`}
                    value={item.sectionId ?? ""}
                    disabled={busy}
                    onChange={(e) => {
                      const sectionId = e.target.value || null;
                      if (sectionId === (item.sectionId ?? null)) return;
                      void act(
                        () =>
                          catalogApi.updateItem(item.menuId, item.id, {
                            sectionId,
                            price: item.price ?? null,
                            description: item.description ?? null,
                            displayOrder: item.displayOrder,
                            isAvailable: item.isAvailable,
                            dineIn: item.dineIn,
                            takeaway: item.takeaway,
                            whatsAppOrdering: item.whatsAppOrdering,
                            delivery: item.delivery,
                            concurrencyStamp: item.concurrencyStamp ?? null,
                          }),
                        `${productName} moved to ${sections.find((sec) => sec.id === sectionId)?.name ?? "no group"} on ${menuName}.`,
                      );
                    }}
                  >
                    <option value="">No group</option>
                    {sections.filter((sec) => sec.isActive).map((sec) => (
                      <option key={sec.id} value={sec.id}>{sec.name}</option>
                    ))}
                  </Select>
                </span>
                <Button variant="ghost" className="text-danger" disabled={busy} onClick={() => setTakeOffId(item.id)}>
                  Take off this menu
                </Button>
                <ConfirmDialog
                  open={takeOffId === item.id}
                  title={`Take ${productName} off ${menuName}?`}
                  body="Customers will no longer see it on this menu. The food itself is not deleted — you can put it back on a menu later."
                  confirmLabel="Yes, take it off"
                  destructive
                  onClose={() => setTakeOffId(null)}
                  onConfirm={() => {
                    setTakeOffId(null);
                    void act(
                      () => catalogApi.removeItem(item.menuId, item.id),
                      `${productName} taken off ${menuName}.`,
                    );
                  }}
                />
              </div>
            ) : null}
            {servedBranches.length > 1 || servedOverrides.length > 0 ? (
              <div className="mt-4 border-t border-line pt-3">
                <p className="flex flex-wrap items-center gap-2 text-base font-semibold">
                  Sold here / different price at a branch
                  {servedOverrides.filter((o) => overrideDiffers(o)).length > 0 ? (
                    <Badge tone="info">
                      {servedOverrides.filter((o) => overrideDiffers(o)).length} branch
                      {servedOverrides.filter((o) => overrideDiffers(o)).length === 1 ? "" : "es"} different
                    </Badge>
                  ) : null}
                </p>
                <ul className="mt-2 space-y-2">
                  {servedBranches.map((branch) => {
                    const override = overrides.find((o) => o.branchId === branch.id);
                    const soldHere = override?.isAvailable ?? true;
                    const draftKey = `${item.id}:${branch.id}`;
                    const draft = branchPriceDraft[draftKey] ?? (override?.price != null ? String(override.price) : "");
                    const saveBranch = (price: number | null, isAvailable: boolean, ok: string) =>
                      void act(async () => {
                        if (price == null && isAvailable) {
                          if (override) await catalogApi.clearBranchOverride(item.menuId, item.id, branch.id, override.concurrencyStamp);
                        } else {
                          await catalogApi.setBranchOverride(item.menuId, item.id, branch.id, {
                            price,
                            isAvailable,
                            concurrencyStamp: override?.concurrencyStamp ?? null,
                          });
                        }
                      }, ok);
                    return (
                      <li key={branch.id} className="rounded-control border border-line p-2.5">
                        <p className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold">{branch.name}</span>
                          {canManage ? (
                            <AvailabilitySwitch
                              checked={soldHere}
                              subject={`Sold here at ${branch.name} for ${productName}`}
                              onLabel="Sold here"
                              offLabel="Not sold here"
                              busy={busy}
                              onToggle={() =>
                                saveBranch(
                                  override?.price ?? null,
                                  !soldHere,
                                  soldHere
                                    ? `${productName} is not sold at ${branch.name} now.`
                                    : `${productName} is sold at ${branch.name} again.`,
                                )
                              }
                            />
                          ) : (
                            <Badge tone={soldHere ? "success" : "neutral"}>{soldHere ? "Sold here" : "Not sold here"}</Badge>
                          )}
                        </p>
                        {hasSizes ? (
                          <p className="mt-1 text-sm text-muted">
                            This food is priced by sizes, so each size has its own branch price in{" "}
                            <Link to={`/app/menu/branch-prices?menuId=${item.menuId}&q=${encodeURIComponent(productName)}`} className="font-semibold text-brand underline">
                              Prices
                            </Link>
                            .
                          </p>
                        ) : canManage ? (
                          <span className="mt-1.5 flex flex-wrap items-end gap-2">
                            <span className="min-w-0 flex-1 basis-40">
                              <label htmlFor={`branch-price-${draftKey}`} className="mb-1 block text-sm font-semibold">
                                Different price at {branch.name} (optional)
                              </label>
                              <Input
                                id={`branch-price-${draftKey}`}
                                className="w-full"
                                type="text"
                                inputMode="decimal"
                                value={draft}
                                placeholder={foodPrice != null ? `Same price: ${money(foodPrice, currency)}` : "Same as main price"}
                                onChange={(e) => setBranchPriceDraft((d) => ({ ...d, [draftKey]: e.target.value }))}
                              />
                            </span>
                            <Button
                              variant="outline"
                              disabled={busy}
                              onClick={() => {
                                const parsed = parseMoney(draft, { allowEmpty: true, label: "branch price" });
                                if ("error" in parsed) {
                                  setErr(parsed.error);
                                  return;
                                }
                                saveBranch(
                                  parsed.value,
                                  soldHere,
                                  parsed.value == null
                                    ? `${productName} uses the main price at ${branch.name}.`
                                    : `${productName} costs ${money(parsed.value, currency)} at ${branch.name}.`,
                                );
                              }}
                            >
                              Save branch price
                            </Button>
                            {override?.price != null ? (
                              <Button
                                variant="ghost"
                                disabled={busy}
                                onClick={() =>
                                  saveBranch(null, soldHere, `${productName} uses the menu price at ${branch.name}.`)
                                }
                              >
                                Use menu price
                              </Button>
                            ) : null}
                          </span>
                        ) : override?.price != null ? (
                          <p className="mt-1 text-sm text-muted">Different price here: {money(override.price, currency)}</p>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
                <p className="mb-1 mt-2 text-sm text-muted">
                  Sold here and branch price changes go live straight away on a live menu — even if
                  you choose For later for the rest of this food. Different branch prices for sizes
                  and extra choices are set in{" "}
                  <Link
                    to={`/app/menu/branch-prices?menuId=${item.menuId}&q=${encodeURIComponent(productName)}`}
                    className="font-semibold text-brand underline"
                  >
                    Prices
                  </Link>{" "}
                  — this page sets the main prices.
                </p>
              </div>
            ) : null}
          </SectionCard>
        );
      })}
    </div>
  );
}
