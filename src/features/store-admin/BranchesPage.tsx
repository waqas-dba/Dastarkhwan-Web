import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link, useNavigate } from "react-router-dom";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Map as MapIcon, MapPin, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, ErrorSummary, EmptyState, JourneyBar, problemMessage, SectionCard, ListCard } from "@/components/shared";
import { Sheet } from "@/components/ui/sheet";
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
      ) : (
        <ul className="space-y-2">
          {[...data.items].sort((a, b2) => Number(enumName(a.status, BRANCH_STATUS) === "Closed") - Number(enumName(b2.status, BRANCH_STATUS) === "Closed")).map((b) => {
            const status = enumName(b.status, BRANCH_STATUS);
            const words = shopStatusWords({
              status: b.status,
              planPaused: statusByBranch.get(b.id)?.planPaused ?? undefined,
              withinHours: statusByBranch.get(b.id)?.withinHours ?? null,
              subject: "branch",
            });
            return (
              <ListCard key={b.id} as="li" divide={false} className="p-3 sm:p-3.5">
                <Link to={`/app/store/branches/${b.id}/details`} className="block">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-semibold text-ink">{b.name}</span>
                    {b.isMain ? <Badge tone="brand">Main branch</Badge> : null}
                    <Badge tone={words.tone}>{words.label}</Badge>
                  </div>
                  {words.key !== "open-now" && words.key !== "open-hours-unknown" ? (
                    <p className="mt-1 text-sm text-muted">{words.helper}</p>
                  ) : null}
                  <p className="mt-1 flex items-center gap-1 text-sm text-muted">
                    <MapPin className="h-4 w-4" aria-hidden />
                    {[b.address?.city, b.address?.district].filter(Boolean).join(", ") || "No address yet"} · Code: <bdi>{b.code}</bdi>
                  </p>
                  <p className="mt-1 text-sm text-muted">{b.phone ?? b.whatsAppNumber ?? "No branch number yet — add one before opening"}</p>
                  <p className="mt-1 text-sm text-muted">
                    {[b.takeawayEnabled ? "Takeaway" : null, deliveryOn.get(b.id) ? "Delivery" : null, b.dineInEnabled ? "Dine-in" : null, b.whatsAppOrderingEnabled ? "WhatsApp" : null].filter(Boolean).join(" · ") || (deliveryOn.get(b.id) === null && canReadDelivery && canManage ? "Ways to order could not be checked yet" : "No ways to order yet — open the branch to set them up")}
                    {status === "Draft" ? " · Not finished yet" : ""}
                  </p>
                  <p className="mt-1 text-sm font-semibold text-ink">
                    {readinessByBranch.get(b.id)} <span aria-hidden className="text-muted">›</span>
                  </p>
                </Link>
              </ListCard>
            );
          })}
        </ul>
      )}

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
