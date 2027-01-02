import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link, useNavigate } from "react-router-dom";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, ChevronRight, Clock, Map as MapIcon, MapPin, Copy, MoreHorizontal, Pause, Play, Plus, QrCode, Search, SlidersHorizontal, Store as StoreIcon, Tag, Truck, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, ErrorSummary, EmptyState, JourneyBar, problemMessage, SectionCard, ListCard } from "@/components/shared";
import { Sheet } from "@/components/ui/sheet";
import { Dialog } from "@/components/ui/dialog";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { usePlanGate } from "@/features/subscription/gate";
import { ordersApi } from "@/features/orders/api";
import { PAUSE_CHOICES, pauseUntil, type PauseChoice } from "@/features/orders/pauseOrders";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { qk } from "@/lib/api/queryKeys";
import { enumName } from "@/lib/utils";
import { usePermissions } from "@/lib/auth/useSession";
import { useBranch } from "@/lib/branch/BranchContext";
import { shopStatusWords } from "@/lib/shopStatus";
import { roleLabel } from "@/lib/rolePresentation";
import { storeApi, type BranchAddress, type BranchDto } from "./api";
import { useBusyGuard } from "@/features/catalog/catalogUi";
import { addressLengthError, branchCodeError, emailError, phoneError, slugifyBranchCode, whatsAppError } from "./validate";
import { deliveryApi } from "@/features/delivery/api";
import { branchChecklist } from "./completeness";
import { tablesApi } from "@/features/tables/api";
import { copyBranchSettings } from "./copyBranch";
import { canReadDeliverySettings } from "@/features/delivery/model";
import {
  FORM_DRAFT_TTL,
  clearFormDraft,
  formDraftKey,
  loadFormDraft,
  pickStringFields,
  saveFormDraft,
} from "@/features/onboarding/formDraft";

const MapEditorDialog = lazy(() =>
  import("@/components/shared/map-editor/MapEditorDialog").then((m) => ({
    default: m.MapEditorDialog,
  })),
);

const BRANCH_STATUS = ["Draft", "Active", "Suspended", "Closed"] as const;
const BRANCH_STEPS = ["Branch details", "Address & map", "Review"] as const;

/** D4g branch-add draft: shop setup facts only, kept on this device
 *  for the signed-in account (formDraft guardrail). */
interface BranchAddDraft {
  step: string;
  name: string;
  code: string;
  codeTouched: string;
  phone: string;
  whatsAppNumber: string;
  email: string;
  country: string;
  province: string;
  district: string;
  city: string;
  street: string;
  locality: string;
  building: string;
  landmark: string;
  postalCode: string;
  pinLat: string;
  pinLng: string;
  copyFromId: string;
}

const BRANCH_DRAFT_FIELDS = [
  "step", "name", "code", "codeTouched", "phone", "whatsAppNumber", "email",
  "country", "province", "district", "city", "street", "locality", "building",
  "landmark", "postalCode", "pinLat", "pinLng", "copyFromId",
] as const;

export default function BranchesPage({ embedded = false }: { embedded?: boolean } = {}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { busy, guard } = useBusyGuard();
  const { can, canTenant } = usePermissions();
  const canManage = canTenant(PERM.storeManage);
  const branchCtx = useBranch();
  const branches = useQuery({
    queryKey: qk.branches,
    queryFn: storeApi.listBranches,
    // Branch-only staff get their authorized branches from my-branches;
    // the whole-shop branch list is not theirs to read.
    enabled: branchCtx.hasTenantWideAccess,
  });
  const canReadDelivery = canReadDeliverySettings(can);
  const deliverySettings = useQueries({
    queries: (branches.data?.items ?? []).map((b) => ({
      queryKey: qk.deliverySettings(b.id),
      queryFn: () => deliveryApi.getSettings(b.id),
      enabled: canReadDelivery && canManage,
      retry: false,
    })),
  });
  // UX-010: an Active branch outside its hours must not badge "Open".
  const branchHours = useQueries({
    queries: (branches.data?.items ?? []).map((b) => ({
      queryKey: ["store", "hours", b.id],
      queryFn: () => storeApi.getHours(b.id),
      retry: false,
    })),
  });
  // Q-11: backend verdict per branch (hours + plan legs).
  const statusByBranch = new Map(
    (branches.data?.items ?? []).map((b, i) => [
      b.id,
      branchHours[i]?.isSuccess ? (branchHours[i].data.status ?? null) : null,
    ]),
  );
  // UX-SM-01 SM-02B readiness per branch from real facts only:
  // Needed item -> Needs setup; unknown fact -> Could not check;
  // never Ready on unread data (dine-in table fact included).
  const branchTables = useQueries({
    queries: (branches.data?.items ?? []).map((b) => ({
      queryKey: ["store", "tables", b.id],
      queryFn: () => tablesApi.listTables(b.id),
      enabled: canManage && b.dineInEnabled,
      retry: false,
    })),
  });
  const readinessByBranch = new Map(
    (branches.data?.items ?? []).map((b, i) => {
      const items = branchChecklist(
        undefined,
        b,
        branchHours[i]?.isSuccess ? branchHours[i].data : undefined,
        deliverySettings[i]?.isSuccess ? deliverySettings[i].data : null,
        { canRead: canReadDelivery, canManage },
        branchTables[i]?.isSuccess ? branchTables[i].data.some((t) => t.isActive) : null,
      );
      const word = items.some((x) => !x.done && !x.unknown)
        ? "Needs setup"
        : items.some((x) => x.unknown)
          ? "Could not check"
          : "Ready";
      return [b.id, word] as const;
    }),
  );
  const deliveryOn = new Map(
    (branches.data?.items ?? []).map((b, i) => [
      b.id,
      deliverySettings[i]?.isSuccess ? deliverySettings[i].data.enabled : null,
    ]),
  );
  const draftKeyRef = useRef(formDraftKey("branch-add"));
  const restoredRef = useRef<BranchAddDraft | null>(null);
  if (restoredRef.current === null) {
    const loaded = loadFormDraft(draftKeyRef.current, FORM_DRAFT_TTL.branchAdd, (raw) =>
      pickStringFields(raw, BRANCH_DRAFT_FIELDS),
    );
    restoredRef.current = loaded && (loaded.data.name || loaded.data.city) ? loaded.data : ({} as BranchAddDraft);
  }
  const restored = restoredRef.current;
  const [restoredDraft, setRestoredDraft] = useState(!!restored.name || !!restored.city);
  const [open, setOpen] = useState(false);
  const [showLimitNote, setShowLimitNote] = useState(false);
  const [step, setStep] = useState(() => Math.min(2, Math.max(0, Number(restored.step) || 0)));
  const [name, setName] = useState(restored.name ?? "");
  const [code, setCode] = useState(restored.code ?? "");
  const [codeTouched, setCodeTouched] = useState(restored.codeTouched === "1");
  const [phone, setPhone] = useState(restored.phone ?? "");
  const [whatsAppNumber, setWhatsAppNumber] = useState(restored.whatsAppNumber ?? "");
  const [email, setEmail] = useState(restored.email ?? "");
  const [address, setAddress] = useState<BranchAddress>({
    country: restored.country || "PK",
    province: restored.province ?? "",
    district: restored.district ?? "",
    city: restored.city ?? "",
    street: restored.street ?? "",
    locality: restored.locality ?? "",
    building: restored.building ?? "",
    landmark: restored.landmark ?? "",
    postalCode: restored.postalCode ?? "",
  });
  const [err, setErr] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  const [pin, setPin] = useState<{ latitude: number; longitude: number } | null>(
    restored.pinLat && restored.pinLng
      ? { latitude: Number(restored.pinLat), longitude: Number(restored.pinLng) }
      : null,
  );
  // MVP-03: copy hours/channels/delivery fee from an existing branch.
  // null = not chosen yet (defaults to the main branch); "" = blank.
  const [copyFromId, setCopyFromId] = useState<string | null>(restored.copyFromId ? restored.copyFromId : null);
  const [mapOpen, setMapOpen] = useState(false);
  const [createdBranch, setCreatedBranch] = useState<BranchDto | null>(null);
  const [branchQ, setBranchQ] = useState("");
  const [cityFilter, setCityFilter] = useState("all");
  const [sortBy, setSortBy] = useState("attention");
  const [statusFilter, setStatusFilter] = useState("all");
  const [shownCount, setShownCount] = useState(12);
  const [pauseFor, setPauseFor] = useState<BranchDto | null>(null);
  const [closeFor, setCloseFor] = useState<BranchDto | null>(null);
  const [closeOk, setCloseOk] = useState(false);
  const [moreFor, setMoreFor] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const planGate = usePlanGate(canTenant(PERM.subscriptionView));
  // Today live summary is sales-shaped: same canSeeSales gate as
  // Today (orders.view + billing/team), never tenant-wide alone —
  // no per-branch 403s for cashier/waiter/kitchen (review 2027-01-02).
  const canSeeSales =
    can(PERM.ordersView) && (can(PERM.billingView) || can(PERM.tenantsMembersRead));
  const todayByBranch = useQueries({
    queries: (branches.data?.items ?? []).slice(0, 30).map((b) => ({
      queryKey: ["orders", "today-live-summary", b.id],
      queryFn: () => ordersApi.todayLiveSummary(b.id),
      enabled:
        branchCtx.hasTenantWideAccess && canSeeSales && (branches.data?.items.length ?? 0) <= 30,
      retry: false,
    })),
  });

  // D4g: keep unsaved typing on this device (same account only,
  // expires — see formDraft). Once the branch exists the draft is
  // done and removed.
  useEffect(() => {
    if (createdBranch) {
      clearFormDraft(draftKeyRef.current);
      return;
    }
    const hasTyping = !!(name.trim() || address.city?.trim() || address.street?.trim() || phone.trim());
    if (!hasTyping) {
      // Emptying the form clears the kept draft too — otherwise
      // the erased typing resurrects on the next visit.
      clearFormDraft(draftKeyRef.current);
      return;
    }
    saveFormDraft<BranchAddDraft>(draftKeyRef.current, {
      step: String(step),
      name,
      code,
      codeTouched: codeTouched ? "1" : "",
      phone,
      whatsAppNumber,
      email,
      country: address.country ?? "PK",
      province: address.province ?? "",
      district: address.district ?? "",
      city: address.city ?? "",
      street: address.street ?? "",
      locality: address.locality ?? "",
      building: address.building ?? "",
      landmark: address.landmark ?? "",
      postalCode: address.postalCode ?? "",
      pinLat: pin ? String(pin.latitude) : "",
      pinLng: pin ? String(pin.longitude) : "",
      copyFromId: copyFromId ?? "",
    });
  }, [createdBranch, step, name, code, codeTouched, phone, whatsAppNumber, email, address, pin, copyFromId]);
  // Stale honesty: a restored "copy settings from" branch that no
  // longer exists falls back to the main branch, never a ghost.
  useEffect(() => {
    if (!copyFromId || !branches.data) return;
    if (!branches.data.items.some((b) => b.id === copyFromId)) setCopyFromId(null);
  }, [copyFromId, branches.data]);

  if (branchCtx.isBranchOnly || (!branchCtx.hasTenantWideAccess && branchCtx.branches.length > 0)) {
    return (
      <div>
        {/* Embedded in Shop, the workspace header above the tabs
            already says "Branches" + editing branch — no duplicate. */}
        {embedded ? null : (
          <PageHeader title="Branches" subtitle="Open a branch to view its details and staff." scope="Branches you can see — open one to edit it" />
        )}
          <p className="mb-2.5 inline-flex rounded-control border border-line bg-brand-soft px-2 py-0.5 text-label font-semibold leading-5 text-brand-deep">
            {branchCtx.branches.length === 1
              ? "Your branch"
              : `Your ${branchCtx.branches.length} assigned branches`}
          </p>
          <ul className="space-y-2">
          {branchCtx.branches.map((b) => {
            const words = shopStatusWords({ status: b.status, subject: "branch" });
            return (
              <ListCard key={b.branchId} as="li" divide={false} className="p-3 sm:p-3.5">
                <Link to={`/app/store/branches/${b.branchId}/team-equipment#part-people`} className="block">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-semibold text-ink">{b.name}</span>
                    {b.isMain ? <Badge tone="brand">Main branch</Badge> : null}
                    {b.status ? <Badge tone={words.tone}>{words.label}</Badge> : null}
                  </span>
                  {words.key !== "open-now" && words.key !== "open-hours-unknown" ? (
                    <span className="mt-1 block text-sm text-muted">{words.helper}</span>
                  ) : null}
                  {b.roles.length > 0 ? (
                    <span className="mt-1 block text-sm text-muted">
                      Your job here: {b.roles.map(roleLabel).join(", ")}
                    </span>
                  ) : null}
                </Link>
                <span className="mt-2 flex flex-wrap gap-2">
                  <Link
                    to={`/app/orders?branchId=${b.branchId}`}
                    className="inline-flex min-h-touch items-center gap-1 rounded-control border border-line px-3 text-sm font-semibold hover:bg-brand-soft/60 lg:min-h-[40px]"
                  >
                    <Clock className="h-4 w-4 text-brand" aria-hidden /> Today's orders
                  </Link>
                  {b.roles.some((r) => /manager|owner/i.test(r)) ? (
                  <Link
                    to={`/app/menu/branch-prices?branchId=${b.branchId}`}
                    className="inline-flex min-h-touch items-center gap-1 rounded-control border border-line px-3 text-sm font-semibold hover:bg-brand-soft/60 lg:min-h-[40px]"
                  >
                    <Tag className="h-4 w-4 text-brand" aria-hidden /> Prices here
                  </Link>
                  ) : null}
                </span>
              </ListCard>
            );
          })}
        </ul>
      </div>
    );
  }
  if (branches.isLoading) return <SkeletonPage />;
  if (branches.isError || !branches.data)
    return <ErrorState message={problemMessage(branches.error)} onRetry={() => void branches.refetch()} />;
  const data = branches.data;
  // M5: at/over the plan limit adding is guaranteed to be refused — say so
  // by disabling, not by letting the owner fill the form first.
  const atLimit = !data.isUnlimited && data.branchLimit != null && data.branchCount >= data.branchLimit;
  const suggestedCode = slugifyBranchCode(name);
  const effectiveCode = codeTouched ? code.trim().toLowerCase() : suggestedCode;
  const codeProblem = name.trim() ? branchCodeError(effectiveCode) : null;
  const defaultSourceId = data.items.find((b) => b.isMain)?.id ?? data.items[0]?.id ?? "";
  const resetWizard = () => {
    setStep(0);
    setName("");
    setCode("");
    setCodeTouched(false);
    setPhone("");
    setWhatsAppNumber("");
    setEmail("");
    setAddress({ country: "PK", province: "", district: "", city: "", street: "", locality: "", building: "", landmark: "", postalCode: "" });
    setErr(null);
    setFieldErr({});
    setPin(null);
    setCopyFromId(null);
    setCreatedBranch(null);
    setRestoredDraft(false);
    clearFormDraft(draftKeyRef.current);
  };
  const closeWizard = () => {
    setOpen(false);
    if (createdBranch) {
      navigate(`/app/store/branches/${createdBranch.id}/details`, { state: { branchCreated: true } });
      resetWizard();
    }
    if (!createdBranch && (name.trim() || address.city?.trim())) setRestoredDraft(true);
    // D4g: closing without finishing keeps the typing on this
    // device for the same account — reopening resumes it. Discard
    // is explicit (banner below), never a side effect of closing.
  };
  const addressProblems = (): Record<string, string> => {
    const errors: Record<string, string> = {};
    const country = (address.country ?? "").trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) errors.branchCountry = "Write the 2-letter country code, such as PK.";
    if (!address.province?.trim()) errors.branchProvince = "Write the province or region.";
    if (!address.district?.trim()) errors.branchDistrict = "Write the district.";
    if (!address.city?.trim()) errors.branchCity = "Write the city.";
    if (!address.street?.trim()) errors.branchStreet = "Write the street.";
    const length = addressLengthError({
      province: address.province ?? "", district: address.district ?? "", city: address.city ?? "",
      street: address.street ?? "", locality: address.locality ?? "", building: address.building ?? "",
      landmark: address.landmark ?? "", postalCode: address.postalCode ?? "",
    });
    if (length && Object.keys(errors).length === 0) errors.branchStreet = length;
    return errors;
  };
  const continueStep = () => {
    const errors: Record<string, string> = {};
    if (step === 0) {
      if (!name.trim()) errors.branchName = "Write a name for this branch.";
      else if (name.trim().length > 160) errors.branchName = "The branch name is too long — at most 160 letters.";
      if (codeProblem) errors.branchCode = codeProblem;
      const phoneP = phoneError("branch phone number", phone);
      if (phoneP) errors.branchPhone = phoneP;
      const waP = whatsAppError("branch WhatsApp number", whatsAppNumber);
      if (waP) errors.branchWhatsApp = waP;
      const emailP = emailError(email);
      if (emailP) errors.branchEmail = emailP;
    }
    if (step === 1) {
      Object.assign(errors, addressProblems());
      if (!pin) errors.branchPin = "Put a map pin on this branch. Customers and delivery areas use this place.";
    }
    setFieldErr(errors);
    if (Object.keys(errors).length > 0) return;
    setStep((current) => Math.min(current + 1, BRANCH_STEPS.length - 1));
  };
  const submitBranch = () => void guard(async () => {
    setErr(null);
    try {
      let created = createdBranch;
      if (!created) {
        created = await storeApi.createBranch({
          name: name.trim(), code: effectiveCode || null, phone: phone.trim() || null,
          whatsAppNumber: whatsAppNumber.trim() || null, email: email.trim() || null,
          address: null, latitude: null, longitude: null, timezone: "Asia/Karachi",
        });
        setCreatedBranch(created);
      }
      const updatedAddress = await storeApi.updateAddress(created.id, {
        country: (address.country ?? "PK").trim().toUpperCase(), province: address.province?.trim() || null,
        district: address.district?.trim() || null, city: address.city?.trim() || null,
        locality: address.locality?.trim() || null, street: address.street?.trim() || null,
        building: address.building?.trim() || null, landmark: address.landmark?.trim() || null,
        postalCode: address.postalCode?.trim() || null,
      }, created.concurrencyStamp ?? null);
      setCreatedBranch(updatedAddress);
      const withPin = await storeApi.updateLocation(created.id, pin?.latitude ?? null, pin?.longitude ?? null);
      setCreatedBranch(withPin);

      const sourceId = copyFromId ?? defaultSourceId;
      const source = data.items.find((branch) => branch.id === sourceId);
      let copyFailed: string[] = [];
      if (source) {
        const result = await copyBranchSettings(source, created.id, {
          getHours: storeApi.getHours,
          updateHours: storeApi.updateHours,
          updateChannels: storeApi.updateChannels,
          getDeliverySettings: deliveryApi.getSettings,
          updateDeliverySettings: deliveryApi.updateSettings,
        });
        copyFailed = result.failed;
      }
      await queryClient.invalidateQueries({ queryKey: qk.branches });
      setOpen(false);
      navigate(`/app/store/branches/${created.id}/details`, {
        state: {
          branchCreated: true,
          copiedFrom: source?.name ?? null,
          copyFailed,
        },
      });
      resetWizard();
    } catch (e) {
      setErr(problemMessage(e));
    }
  });

  const branchCountChip = data.isUnlimited
    ? `${data.branchCount} branch${data.branchCount === 1 ? "" : "es"} — no limit on your plan`
    : `${data.branchCount} of ${data.branchLimit ?? 0} branch${data.branchLimit === 1 ? "" : "es"} on your plan`;
  const addBranchAction = canManage ? (
    atLimit ? (
      // J-06: at-limit is tappable-to-explain, never a dead control.
      <Button
        variant="outline"
        aria-expanded={showLimitNote}
        onClick={() => setShowLimitNote((v) => !v)}
      >
        <Plus className="h-5 w-5" aria-hidden /> Add a branch
      </Button>
    ) : (
      <Button onClick={() => setOpen(true)}>
        <Plus className="h-5 w-5" aria-hidden /> Add a branch
      </Button>
    )
  ) : undefined;

  return (
    <div>
      {embedded ? (
        // The workspace header above the tabs carries the "Branches"
        // heading + "Editing branch: …" chip, like every other
        // section; the panel keeps only count + Add a branch.
        <div className="mb-2 flex min-h-[48px] flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="inline-flex flex-wrap items-center gap-1.5 rounded-control border border-line bg-brand-soft px-2 py-0.5 text-label font-semibold leading-5 text-brand-deep">
            {branchCountChip}
          </span>
          {addBranchAction ? (
            <div className="ms-auto flex flex-wrap items-center justify-end gap-1 max-lg:basis-full">{addBranchAction}</div>
          ) : null}
        </div>
      ) : (
        <PageHeader
          scope="Whole shop — every branch"
          title="Branches"
          chip={branchCountChip}
          action={addBranchAction}
        />
      )}
      <p className="mb-3 text-sm text-muted">Each branch has its own address, hours, contacts and order settings.</p>
      {canManage && restoredDraft && !createdBranch ? (
        <div className="mb-4 rounded-control bg-brand-soft px-3 py-2 text-sm text-ink" role="note">
          <p className="font-medium">
            Welcome back — we kept the branch you started on this device. Nothing is saved yet;
            check it before you add the branch.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" onClick={() => setOpen(true)}>Continue that branch</Button>
            <Button size="sm" variant="outline" onClick={resetWizard}>Discard it</Button>
          </div>
        </div>
      ) : null}
      {canManage && data.isOverLimit ? (
        <div className="mb-4 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="alert">
          Your plan now allows fewer branches than you have. Your branches keep working — nothing was deleted — but
          you cannot add more until you choose a bigger plan.{" "}
          <Link className="font-semibold underline" to="/app/subscription">
            See plans
          </Link>
        </div>
      ) : canManage && showLimitNote && !data.isUnlimited && data.branchLimit != null && data.branchCount >= data.branchLimit ? (
        <div className="mb-4 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          You have used all {data.branchLimit} branch{data.branchLimit === 1 ? "" : "es"} in your plan
          ({data.branchCount} of {data.branchLimit} used). Your branch, menu and orders stay as they
          are. To add another branch, move to a bigger plan — check each plan's branch limit
          before you choose.{" "}
          <Link className="font-semibold underline" to="/app/subscription">
            See plans
          </Link>
        </div>
      ) : null}
      {actionMsg ? (
        <div className="mb-3 rounded-control bg-success-soft px-3 py-2 text-sm font-medium text-success" role="status">
          {actionMsg}
        </div>
      ) : null}
      {planGate.state === "no-plan" || planGate.state === "pending-payment" || planGate.state === "suspended" || planGate.state === "ended" ? (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="alert">
          <AlertTriangle className="h-[18px] w-[18px]" aria-hidden />
          <span className="flex-1">No active plan — branches are saved, ordering is off.</span>
          {canManage ? (
            <Link to="/app/subscription" className="font-bold underline">Pay bill</Link>
          ) : (
            <span>Ask the owner.</span>
          )}
        </div>
      ) : null}
      {data.items.length === 0 ? (
        <EmptyState
          kind={atLimit ? "blocked" : "first-run"} title="No branches yet"
          body={atLimit ? "Your plan does not include a branch yet — see plans above." : "Add your first branch so customers can order."}
          action={
            atLimit ? (
              <Link to="/app/subscription" className="font-semibold text-brand underline">
                See plans in Plan &amp; bills
              </Link>
            ) : canManage ? (
              <Button onClick={() => setOpen(true)}>
                <Plus className="h-5 w-5" aria-hidden /> Add a branch
              </Button>
            ) : undefined
          }
        />
      ) : (() => {
        type RowState = "open" | "paused" | "setup" | "closed";
        const rowState = (b: BranchDto): RowState => {
          const status = enumName(b.status, BRANCH_STATUS);
          if (status === "Closed" || status === "Suspended") return "closed";
          if (b.pausedAtUtc) return "paused";
          if (status === "Draft" || readinessByBranch.get(b.id) === "Needs setup") return "setup";
          return "open";
        };
        const todayOf = (b: BranchDto) => {
          const i = data.items.findIndex((x) => x.id === b.id);
          return i >= 0 && i < 30 ? todayByBranch[i]?.data : undefined;
        };
        const counts = {
          all: data.items.length,
          open: data.items.filter((b) => rowState(b) === "open").length,
          paused: data.items.filter((b) => rowState(b) === "paused").length,
          setup: data.items.filter((b) => rowState(b) === "setup").length,
          closed: data.items.filter((b) => rowState(b) === "closed").length,
        };
        const waitingTotal = todayByBranch.reduce((n, q) => n + (q.data?.codOrderCount ?? 0), 0);
        const cities = [...new Set(data.items.map((b) => b.address?.city).filter(Boolean))] as string[];
        const needle = branchQ.trim().toLowerCase();
        const rank = (b: BranchDto) =>
          rowState(b) === "paused" ? 1 : rowState(b) === "setup" ? 2 : rowState(b) === "open" ? 3 : 4;
        const filtered = data.items
          .filter((b) => statusFilter === "all" || rowState(b) === statusFilter)
          .filter((b) => cityFilter === "all" || b.address?.city === cityFilter)
          .filter(
            (b) =>
              !needle ||
              `${b.name} ${b.address?.city ?? ""} ${b.code}`.toLowerCase().includes(needle),
          )
          .sort((a, b) =>
            sortBy === "name"
              ? a.name.localeCompare(b.name)
              : sortBy === "waiting"
                ? (todayOf(b)?.codOrderCount ?? 0) - (todayOf(a)?.codOrderCount ?? 0)
                : rank(a) - rank(b) || a.name.localeCompare(b.name),
          );
        const shown = filtered.slice(0, shownCount);
        const chipCls = (tone: string) =>
          cn(
            "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold",
            tone === "success" && "bg-success-soft text-success",
            tone === "warning" && "bg-warning-soft text-warning",
            tone === "neutral" && "bg-line/60 text-muted",
          );
        return (
          <>
            <section aria-label="Branches summary" className="mb-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-card border border-line bg-surface px-3 py-2 text-[13px] font-semibold">
              <span className="inline-flex items-center gap-1.5"><StoreIcon className="h-4 w-4 text-brand" aria-hidden />{counts.all} branch{counts.all === 1 ? "" : "es"}</span>
              <span className="inline-flex items-center gap-1.5"><Check className="h-4 w-4 text-brand" aria-hidden />{counts.open} open</span>
              {counts.paused ? <span className="inline-flex items-center gap-1.5 text-warning"><Pause className="h-4 w-4" aria-hidden />{counts.paused} paused</span> : null}
              {counts.setup ? <span className="inline-flex items-center gap-1.5 text-warning"><AlertTriangle className="h-4 w-4" aria-hidden />{counts.setup} needs setup</span> : null}
              {counts.closed ? <span className="inline-flex items-center gap-1.5 text-muted"><X className="h-4 w-4" aria-hidden />{counts.closed} closed</span> : null}
              {data.items.length <= 30 ? (
                <span className="inline-flex items-center gap-1.5"><Clock className="h-4 w-4 text-brand" aria-hidden />{waitingTotal} cash to collect</span>
              ) : null}
              <span className="ms-auto inline-flex items-center gap-2 text-xs text-muted">
                {planGate.subscription?.planName ? `${planGate.subscription.planName} plan · ` : ""}
                {data.isUnlimited ? "No branch limit" : `${data.branchCount} of ${data.branchLimit ?? "—"} branches`}
                {!data.isUnlimited && data.branchLimit ? (
                  <span className="h-1.5 w-20 overflow-hidden rounded-full bg-line/70" aria-hidden>
                    <span className="block h-full rounded-full bg-brand" style={{ width: `${Math.min(100, (data.branchCount / data.branchLimit) * 100)}%` }} />
                  </span>
                ) : null}
              </span>
            </section>

            <div className="mb-2 grid gap-2 sm:grid-cols-[1fr_200px_200px]">
              <div className="relative">
                <Search className="absolute start-3 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-brand" aria-hidden />
                <Input
                  aria-label="Search branches"
                  placeholder="Search branch, city or code"
                  value={branchQ}
                  onChange={(e) => { setBranchQ(e.target.value); setShownCount(12); }}
                  className="min-h-touch ps-10 lg:min-h-[42px]"
                />
              </div>
              <SearchableSelect
                id="branches-city"
                listLabel="City"
                value={cityFilter}
                onChange={(v) => { setCityFilter(v); setShownCount(12); }}
                placeholder="All cities"
                icon={MapPin}
                maxShown={30}
                moreNoun="cities"
                options={[
                  { value: "all", label: "All cities", sub: `${counts.all} branches` },
                  ...cities.map((c) => ({
                    value: c,
                    label: c,
                    sub: `${data.items.filter((b) => b.address?.city === c).length} branches`,
                  })),
                ]}
              />
              <SearchableSelect
                id="branches-sort"
                listLabel="Sort branches"
                value={sortBy}
                onChange={setSortBy}
                placeholder="Attention first"
                icon={SlidersHorizontal}
                options={[
                  { value: "attention", label: "Attention first" },
                  { value: "name", label: "Name A–Z" },
                  ...(data.items.length <= 30
                    ? [{ value: "waiting", label: "Most cash to collect" }]
                    : []),
                ]}
              />
            </div>
            <div className="mb-2 flex flex-wrap gap-1.5" role="group" aria-label="Filter branches">
              {(
                [
                  ["all", "All", counts.all],
                  ["open", "Open", counts.open],
                  ["paused", "Paused", counts.paused],
                  ["setup", "Needs setup", counts.setup],
                  ["closed", "Closed", counts.closed],
                ] as const
              )
                .filter(([v, , n]) => v === "all" || n > 0)
                .map(([v, label, n]) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={statusFilter === v}
                    onClick={() => { setStatusFilter(v); setShownCount(12); }}
                    className={cn(
                      "inline-flex min-h-touch items-center gap-1.5 rounded-control border px-3 text-sm font-semibold lg:min-h-[40px]",
                      statusFilter === v
                        ? "border-brand bg-brand-soft text-brand-deep"
                        : "border-strong/50 bg-surface hover:bg-brand-soft/60",
                    )}
                  >
                    {label} · {n}
                  </button>
                ))}
            </div>

            <section aria-label="Branch list" className="overflow-hidden rounded-card border border-line bg-surface">
              <div className="hidden grid-cols-[minmax(220px,1.4fr)_130px_minmax(170px,1fr)_120px_auto] gap-3 border-b border-line bg-[#DFECE3] px-3 py-2 text-[11px] font-extrabold uppercase tracking-wide text-brand-deep dark:bg-brand-soft lg:grid">
                <span>Branch</span><span>Status</span><span>Today</span><span>Setup</span>
                <span className="text-end">Actions</span>
              </div>
              {shown.length === 0 ? (
                <div className="px-4 py-8 text-center">
                  <p className="font-bold">No branch matches</p>
                  <p className="mt-1 text-sm text-muted">Try another search, city or filter.</p>
                  <Button
                    variant="outline"
                    className="mt-3 min-h-touch"
                    onClick={() => { setBranchQ(""); setCityFilter("all"); setStatusFilter("all"); }}
                  >
                    Clear search and filters
                  </Button>
                </div>
              ) : (
                <ul className="divide-y divide-line">
                  {shown.map((b) => {
                    const state = rowState(b);
                    const words = shopStatusWords({
                      status: b.status,
                      planPaused: statusByBranch.get(b.id)?.planPaused ?? undefined,
                      withinHours: statusByBranch.get(b.id)?.withinHours ?? null,
                      subject: "branch",
                    });
                    const today = todayOf(b);
                    const channels = [
                      deliveryOn.get(b.id) ? "Delivery" : null,
                      b.takeawayEnabled ? "Pickup" : null,
                      b.dineInEnabled ? "Dine-in" : null,
                    ].filter(Boolean).join(" · ");
                    return (
                      <li
                        key={b.id}
                        className={cn(
                          "grid gap-x-3 gap-y-1.5 px-3 py-2.5 lg:grid-cols-[minmax(220px,1.4fr)_130px_minmax(170px,1fr)_120px_auto] lg:items-center",
                          state === "setup" && "bg-warning-soft/40",
                          state === "closed" && "opacity-70",
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-control bg-brand text-white">
                            <StoreIcon className="h-[18px] w-[18px]" />
                          </span>
                          <div className="min-w-0">
                            <p className="flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-ink">{b.name}</span>
                              {b.isMain ? <Badge tone="brand">Main branch</Badge> : null}
                            </p>
                            <p className="truncate text-[13px] text-muted">
                              {[b.address?.city, b.code, channels || null].filter(Boolean).join(" · ")}
                            </p>
                          </div>
                        </div>
                        <div>
                          <span className={chipCls(state === "open" ? "success" : state === "closed" ? "neutral" : "warning")}>
                            {state === "open" ? <Check className="h-3.5 w-3.5" aria-hidden /> : state === "paused" ? <Pause className="h-3.5 w-3.5" aria-hidden /> : state === "setup" ? <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> : <X className="h-3.5 w-3.5" aria-hidden />}
                            {state === "open" ? words.label : state === "paused" ? "Paused" : state === "setup" ? "Not finished" : "Closed"}
                          </span>
                        </div>
                        <div className="text-sm">
                          {state === "open" ? (
                            today ? (
                              <>
                                <b>{today.codOrderCount ?? 0} cash to collect</b>
                                {(today.deliveryToSend ?? 0) > 0 ? <> · {today.deliveryToSend} delivery to send</> : null}
                                {today.activeValue != null ? (
                                  <span className="block text-[13px] text-muted">{money(today.activeValue)} active now</span>
                                ) : null}
                              </>
                            ) : (
                              <span className="text-muted">Open for orders</span>
                            )
                          ) : state === "paused" ? (
                            <><b>Orders paused</b><span className="block text-[13px] text-muted">Menu still visible</span></>
                          ) : state === "setup" ? (
                            <><b>Setup left</b><span className="block text-[13px] text-muted">{readinessByBranch.get(b.id)}</span></>
                          ) : (
                            <><b>Closed</b><span className="block text-[13px] text-muted">History kept</span></>
                          )}
                        </div>
                        <div>
                          <span className={chipCls(state === "setup" ? "warning" : "success")}>
                            {state === "setup" ? <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> : <Check className="h-3.5 w-3.5" aria-hidden />}
                            {readinessByBranch.get(b.id) ?? "Ready"}
                          </span>
                        </div>
                        <div className="relative flex flex-wrap items-center gap-1.5 lg:justify-end">
                          {state === "setup" && canManage ? (
                            <Link to={`/app/store/branches/${b.id}/details`} className="inline-flex min-h-touch items-center gap-1 rounded-control bg-brand px-3 text-sm font-bold text-on-brand lg:min-h-[40px]">
                              <Check className="h-4 w-4" aria-hidden /> Finish setup
                            </Link>
                          ) : (
                            <Link to={`/app/store/branches/${b.id}/details`} className="inline-flex min-h-touch items-center gap-0.5 rounded-control border border-line px-3 text-sm font-semibold hover:bg-brand-soft/60 lg:min-h-[40px]" aria-label={`Open ${b.name}`}>
                              Open <ChevronRight className="h-4 w-4" aria-hidden />
                            </Link>
                          )}
                          {canManage && state === "open" ? (
                            <Button variant="outline" className="min-h-touch lg:min-h-[40px]" onClick={() => setPauseFor(b)}>
                              <Pause className="h-4 w-4" aria-hidden /> Pause
                            </Button>
                          ) : null}
                          {canManage && state === "paused" ? (
                            <Button
                              className="min-h-touch lg:min-h-[40px]"
                              disabled={busy}
                              onClick={() => void guard(async () => {
                                await storeApi.resumeBranch(b.id);
                                setActionMsg(`${b.name} is open — customers can order now.`);
                                await queryClient.invalidateQueries({ queryKey: qk.branches });
                              })}
                            >
                              <Play className="h-4 w-4" aria-hidden /> Resume
                            </Button>
                          ) : null}
                          {canManage && state === "closed" ? (
                            <Button
                              className="min-h-touch lg:min-h-[40px]"
                              disabled={busy}
                              onClick={() => void guard(async () => {
                                await storeApi.branchLifecycle(b.id, "reactivate");
                                setActionMsg(`${b.name} reopened — check its hours and ordering switches.`);
                                await queryClient.invalidateQueries({ queryKey: qk.branches });
                              })}
                            >
                              <Play className="h-4 w-4" aria-hidden /> Reopen branch
                            </Button>
                          ) : null}
                          <button
                            type="button"
                            aria-label={`More actions for ${b.name}`}
                            aria-expanded={moreFor === b.id}
                            onClick={() => setMoreFor(moreFor === b.id ? null : b.id)}
                            className="inline-flex min-h-touch min-w-touch items-center justify-center rounded-control border border-line lg:min-h-[40px] lg:min-w-[40px]"
                          >
                            <MoreHorizontal className="h-5 w-5" aria-hidden />
                          </button>
                          {moreFor === b.id ? (
                            <div className="absolute end-0 top-full z-pop mt-1 w-64 rounded-card border border-line bg-surface p-1.5 shadow-pop" role="menu">
                              {[
                                { to: `/app/orders?branchId=${b.id}`, label: "Today's orders", icon: Clock },
                                { to: `/app/store?tab=delivery&branchId=${b.id}`, label: "Delivery areas", icon: Truck },
                                { to: `/app/store?tab=tables-qr&branchId=${b.id}`, label: "Tables & QR", icon: QrCode },
                                { to: `/app/menu/branch-prices?branchId=${b.id}`, label: "Prices here", icon: Tag },
                                { to: `/app/store/branches/${b.id}/team-equipment#part-people`, label: "Team here", icon: Users },
                              ].map((item) => (
                                <Link
                                  key={item.label}
                                  to={item.to}
                                  role="menuitem"
                                  onClick={() => setMoreFor(null)}
                                  className="flex min-h-touch items-center gap-2 rounded-control px-2.5 text-sm font-medium hover:bg-brand-soft/60 lg:min-h-[40px]"
                                >
                                  <item.icon className="h-4 w-4 text-brand" aria-hidden /> {item.label}
                                </Link>
                              ))}
                              {canManage && !atLimit ? (
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => { setMoreFor(null); setCopyFromId(b.id); setOpen(true); }}
                                  className="flex min-h-touch w-full items-center gap-2 rounded-control px-2.5 text-start text-sm font-medium hover:bg-brand-soft/60 lg:min-h-[40px]"
                                >
                                  <Copy className="h-4 w-4 text-brand" aria-hidden /> Copy settings to new branch
                                </button>
                              ) : null}
                              {canManage && state !== "closed" ? (
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => { setMoreFor(null); setCloseOk(false); setCloseFor(b); }}
                                  className="flex min-h-touch w-full items-center gap-2 rounded-control px-2.5 text-start text-sm font-semibold text-danger hover:bg-danger-soft/60 lg:min-h-[40px]"
                                >
                                  <X className="h-4 w-4" aria-hidden /> Close branch…
                                </button>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              <div className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2 text-[13px] text-muted">
                <span>Showing {shown.length} of {filtered.length} branch{filtered.length === 1 ? "" : "es"}</span>
                {filtered.length > shown.length ? (
                  <Button variant="outline" className="ms-auto min-h-touch lg:min-h-[40px]" onClick={() => setShownCount((n) => n + 12)}>
                    Show more branches
                  </Button>
                ) : null}
              </div>
            </section>
            <p className="mt-2 text-[12.5px] text-muted">
              Needs attention first: not finished, paused and late orders stay on top. Closed
              branches stay at the end and keep their history.
            </p>
          </>
        );
      })()}

      <Dialog
        open={!!pauseFor}
        onClose={() => setPauseFor(null)}
        title={pauseFor ? `Pause orders — ${pauseFor.name}` : "Pause orders"}
        mobileSheet
        footer={
          <Button variant="outline" size="lg" className="min-h-touch w-full" onClick={() => setPauseFor(null)}>
            Cancel
          </Button>
        }
      >
        <p className="text-sm text-muted">
          Menu stays visible. Existing orders keep going. Other branches stay open.
        </p>
        <div className="mt-3 grid gap-2">
          {PAUSE_CHOICES.map((choice) => (
            <button
              key={choice.id}
              type="button"
              disabled={busy}
              className="flex min-h-touch items-center gap-2 rounded-control border border-line px-3 py-2 text-start hover:bg-brand-soft/60"
              onClick={() => {
                if (!pauseFor) return;
                const branch = pauseFor;
                void guard(async () => {
                  await storeApi.pauseBranch(
                    branch.id,
                    pauseUntil(choice.id as PauseChoice, new Date(), branch.timezone || "Asia/Karachi")?.toISOString() ?? null,
                    null,
                  );
                  setActionMsg(`${branch.name} paused · ${choice.label}.`);
                  setPauseFor(null);
                  await queryClient.invalidateQueries({ queryKey: qk.branches });
                });
              }}
            >
              <Clock className="h-4 w-4 text-brand" aria-hidden />
              <span className="font-semibold">{choice.label}</span>
              <span className="ms-auto text-[13px] text-muted">{choice.hint}</span>
            </button>
          ))}
        </div>
      </Dialog>

      <Dialog
        open={!!closeFor}
        onClose={() => setCloseFor(null)}
        title={closeFor ? `Close ${closeFor.name}?` : "Close branch?"}
        mobileSheet
        footer={
          <div className="grid gap-2">
            <Button
              variant="destructive"
              size="lg"
              className="min-h-touch w-full"
              disabled={!closeOk || busy}
              onClick={() => {
                if (!closeFor) return;
                const branch = closeFor;
                void guard(async () => {
                  await storeApi.branchLifecycle(branch.id, "close");
                  setActionMsg(`${branch.name} closed — history kept, reopen any time.`);
                  setCloseFor(null);
                  await queryClient.invalidateQueries({ queryKey: qk.branches });
                });
              }}
            >
              Close branch
            </Button>
            <Button variant="outline" size="lg" className="min-h-touch w-full" onClick={() => setCloseFor(null)}>
              Keep branch open
            </Button>
          </div>
        }
      >
        <p className="text-sm text-muted">
          Customers will not see this branch. Orders, bills and history stay saved. You can
          reopen it later.
        </p>
        <label className="mt-4 flex min-h-touch cursor-pointer items-start gap-2.5 text-sm font-semibold">
          <input
            type="checkbox"
            className="mt-0.5 h-5 w-5 accent-[rgb(var(--color-brand))]"
            checked={closeOk}
            onChange={(e) => setCloseOk(e.target.checked)}
          />
          I understand customers cannot order from this branch.
        </label>
      </Dialog>

      <Sheet
        open={open}
        onClose={closeWizard}
        title="Add a branch"
        size="lg"
        footer={
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
            <div className="flex gap-2">
              <Button variant="outline" disabled={busy} onClick={closeWizard}>Close</Button>
              {step > 0 ? (
                <Button variant="outline" disabled={busy} onClick={() => { setErr(null); setFieldErr({}); setStep((current) => current - 1); }}>
                  Back
                </Button>
              ) : null}
            </div>
            {step < BRANCH_STEPS.length - 1 ? (
              <Button disabled={busy} onClick={continueStep}>Continue</Button>
            ) : (
              <Button disabled={busy} onClick={submitBranch}>
                {busy ? "Adding branch…" : createdBranch ? "Retry and finish setup" : "Add branch"}
              </Button>
            )}
          </div>
        }
      >
        <p className="mb-2 text-sm text-muted">Add the branch details and location. You can copy shared settings before finishing setup.</p>
        <JourneyBar label="Add a branch steps" steps={BRANCH_STEPS} current={step} />
        <p className="mb-3 text-sm font-semibold text-ink">Step {step + 1} of {BRANCH_STEPS.length}: {BRANCH_STEPS[step]}{step < BRANCH_STEPS.length - 1 ? ` · Next: ${BRANCH_STEPS[step + 1]}` : " · Next: Add branch"}</p>
        {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
        <ErrorSummary errors={Object.entries(fieldErr).map(([fieldId, message]) => ({ fieldId, message }))} />

        {step === 0 ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Branch name" htmlFor="branchName" helper="Example: Main Branch or DHA Phase 2." error={fieldErr.branchName}>
              <Input id="branchName" value={name} onChange={(e) => setName(e.target.value)} placeholder="Main Branch" required />
            </Field>
            <Field label="Branch code" htmlFor="branchCode" helper="Suggested from the name. Use a unique code." error={codeTouched && codeProblem ? codeProblem : undefined}>
              <Input id="branchCode" value={codeTouched ? code : suggestedCode} onChange={(e) => { setCodeTouched(true); setCode(e.target.value); }} placeholder="main-branch" autoComplete="off" required />
            </Field>
            <Field label="Branch phone" htmlFor="branchPhone" optional helper="Required before opening." error={fieldErr.branchPhone}>
              <Input id="branchPhone" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+92 300 1234567" />
            </Field>
            <Field label="WhatsApp number" htmlFor="branchWhatsApp" optional helper="Customers send orders to this branch on WhatsApp." error={fieldErr.branchWhatsApp}>
              <Input id="branchWhatsApp" type="tel" inputMode="tel" value={whatsAppNumber} onChange={(e) => setWhatsAppNumber(e.target.value)} placeholder="0300 1234567" />
            </Field>
            <Field label="Branch email" htmlFor="branchEmail" optional helper="Customers can email this branch here." error={fieldErr.branchEmail}>
              <Input id="branchEmail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="branch@example.com" />
            </Field>
          </div>
        ) : null}

        {step === 1 ? (
          <>
            <div className="mb-3 grid gap-3 sm:grid-cols-2">
              <Field label="Country code" htmlFor="branchCountry" helper="Required. Two letters, such as PK." error={fieldErr.branchCountry}>
                <Input id="branchCountry" value={address.country ?? "PK"} onChange={(e) => setAddress((current) => ({ ...current, country: e.target.value }))} maxLength={2} required />
              </Field>
              <Field label="Province / Region" htmlFor="branchProvince" helper="Required." error={fieldErr.branchProvince}><Input id="branchProvince" value={address.province ?? ""} onChange={(e) => setAddress((current) => ({ ...current, province: e.target.value }))} placeholder="Punjab or AJK" required /></Field>
              <Field label="District" htmlFor="branchDistrict" helper="Required." error={fieldErr.branchDistrict}><Input id="branchDistrict" value={address.district ?? ""} onChange={(e) => setAddress((current) => ({ ...current, district: e.target.value }))} required /></Field>
              <Field label="City" htmlFor="branchCity" helper="Required. Customers pick their city first, then your branch." error={fieldErr.branchCity}><Input id="branchCity" value={address.city ?? ""} onChange={(e) => setAddress((current) => ({ ...current, city: e.target.value }))} required /></Field>
              <Field label="Street" htmlFor="branchStreet" helper="Required." error={fieldErr.branchStreet}><Input id="branchStreet" value={address.street ?? ""} onChange={(e) => setAddress((current) => ({ ...current, street: e.target.value }))} required /></Field>
              <Field label="Area / Locality" htmlFor="branchLocality" optional><Input id="branchLocality" placeholder="e.g. DHA Phase 2" value={address.locality ?? ""} onChange={(e) => setAddress((current) => ({ ...current, locality: e.target.value }))} /></Field>
              <Field label="Building" htmlFor="branchBuilding" optional><Input id="branchBuilding" placeholder="e.g. Plaza 12, Ground floor" value={address.building ?? ""} onChange={(e) => setAddress((current) => ({ ...current, building: e.target.value }))} /></Field>
              <Field label="Landmark" htmlFor="branchLandmark" optional helper="A nearby place riders can recognize."><Input id="branchLandmark" value={address.landmark ?? ""} onChange={(e) => setAddress((current) => ({ ...current, landmark: e.target.value }))} /></Field>
              <Field label="Postal code" htmlFor="branchPostal" optional><Input id="branchPostal" inputMode="numeric" placeholder="e.g. 54000" value={address.postalCode ?? ""} onChange={(e) => setAddress((current) => ({ ...current, postalCode: e.target.value }))} /></Field>
            </div>
            <SectionCard variant="stat" className="mb-0">
              <p className="text-sm text-muted">Required before opening. Delivery distance starts here.</p>
              <p className="mt-1 text-sm font-medium" role="status">{pin ? "Map pin set for this branch." : "No map pin selected yet."}</p>
              <Button id="branchPin" variant="outline" className="mt-2" onClick={() => setMapOpen(true)}><MapIcon className="h-4 w-4" aria-hidden /> Choose map place</Button>
            </SectionCard>
            {mapOpen ? (
              <Suspense fallback={null}>
                <MapEditorDialog open mode="branch-location" saveLabel="Use this place" title={name.trim() ? `Where is ${name.trim()}?` : "Where is this branch?"} initial={{ point: pin ? { lat: pin.latitude, lng: pin.longitude } : null }} onClose={() => setMapOpen(false)} onSave={(result) => { if (result.kind === "location") setPin({ latitude: result.latitude, longitude: result.longitude }); }} />
              </Suspense>
            ) : null}
          </>
        ) : null}

        {step === 2 ? (
          <>
            {data.items.length > 0 ? (
              <Field label="Copy shared settings from" htmlFor="branchCopyFrom" helper="Already filled in with your main branch — change it if you want. Copies hours, order options and delivery fee. Address, pin, delivery area and table QR codes stay separate.">
                <Select id="branchCopyFrom" value={copyFromId ?? defaultSourceId} onChange={(e) => setCopyFromId(e.target.value)}>
                  {data.items.map((b) => <option key={b.id} value={b.id}>{b.name}{b.isMain ? " (main branch)" : ""}</option>)}
                  <option value="">Start without copied settings</option>
                </Select>
              </Field>
            ) : (
              <p className="mb-3 rounded-control bg-brand-soft/60 px-3 py-2 text-sm text-ink">This is your first branch. Add opening hours and choose how customers can order after saving.</p>
            )}
            <SectionCard ariaLabel="Branch summary" variant="stat" className="mt-3 mb-0">
              <h3 className="mb-2 font-semibold">Check these details</h3>
              <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
                <div><dt className="text-muted">Branch</dt><dd className="font-medium">{name.trim()} · {effectiveCode}</dd></div>
                <div><dt className="text-muted">Contact</dt><dd className="font-medium">{phone.trim() || "Phone still needed before opening"}</dd></div>
                <div><dt className="text-muted">Address</dt><dd className="font-medium">{[address.street, address.city, address.district, address.province].filter(Boolean).join(", ")}</dd></div>
                <div><dt className="text-muted">Map</dt><dd className="font-medium">{pin ? "Pin selected" : "No pin"}</dd></div>
                <div><dt className="text-muted">Shared settings</dt><dd className="font-medium">{(copyFromId ?? defaultSourceId) ? data.items.find((b) => b.id === (copyFromId ?? defaultSourceId))?.name : "Set up after saving"}</dd></div>
              </dl>
            </SectionCard>
            <p className="mt-3 text-sm text-muted">The branch stays closed until setup is complete. Use its checklist after saving.</p>
          </>
        ) : null}
      </Sheet>
    </div>
  );
}
