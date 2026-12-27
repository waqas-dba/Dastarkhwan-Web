import { lazy, Suspense, useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link, useNavigate } from "react-router-dom";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Map as MapIcon, MapPin, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, EmptyState, JourneyBar, problemMessage } from "@/components/shared";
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
import { copyBranchSettings } from "./copyBranch";
import { canReadDeliverySettings } from "@/features/delivery/model";

const MapEditorDialog = lazy(() =>
  import("@/components/shared/map-editor/MapEditorDialog").then((m) => ({
    default: m.MapEditorDialog,
  })),
);

const BRANCH_STATUS = ["Draft", "Active", "Suspended", "Closed"] as const;
const BRANCH_STEPS = ["Branch details", "Address & map", "Review"] as const;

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
  const deliveryOn = new Map(
    (branches.data?.items ?? []).map((b, i) => [
      b.id,
      deliverySettings[i]?.isSuccess ? deliverySettings[i].data.enabled : null,
    ]),
  );
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [codeTouched, setCodeTouched] = useState(false);
  const [phone, setPhone] = useState("");
  const [whatsAppNumber, setWhatsAppNumber] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState<BranchAddress>({ country: "PK", province: "", district: "", city: "", street: "", locality: "", building: "", landmark: "", postalCode: "" });
  const [err, setErr] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<string | null>(null);
  const [pin, setPin] = useState<{ latitude: number; longitude: number } | null>(null);
  // MVP-03: copy hours/channels/delivery fee from an existing branch.
  // null = not chosen yet (defaults to the main branch); "" = blank.
  const [copyFromId, setCopyFromId] = useState<string | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const [createdBranch, setCreatedBranch] = useState<BranchDto | null>(null);

  if (branchCtx.isBranchOnly || (!branchCtx.hasTenantWideAccess && branchCtx.branches.length > 0)) {
    return (
      <div>
        <PageHeader embedded={embedded} title="Branches" subtitle="Open a branch to view its details and staff." scope={embedded ? undefined : "Branches you can see — open one to edit it"} />
          <ul className="space-y-2">
          {branchCtx.branches.map((b) => {
            const words = shopStatusWords({ status: b.status, subject: "branch" });
            return (
              <li key={b.branchId} className="rounded-card border border-line bg-surface p-3 sm:p-3.5">
                <Link to={`/app/store/branches/${b.branchId}/people`} className="block">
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
              </li>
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
    setFieldErr(null);
    setPin(null);
    setCopyFromId(null);
    setCreatedBranch(null);
  };
  const closeWizard = () => {
    setOpen(false);
    if (createdBranch)
      navigate(`/app/store/branches/${createdBranch.id}/basics`, { state: { branchCreated: true } });
    resetWizard();
  };
  const addressProblem = () => {
    const country = (address.country ?? "").trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) return "Write the 2-letter country code, such as PK.";
    if (!address.province?.trim()) return "Write the province or region.";
    if (!address.district?.trim()) return "Write the district.";
    if (!address.city?.trim()) return "Write the city.";
    if (!address.street?.trim()) return "Write the street.";
    return addressLengthError({
      province: address.province ?? "", district: address.district ?? "", city: address.city ?? "",
      street: address.street ?? "", locality: address.locality ?? "", building: address.building ?? "",
      landmark: address.landmark ?? "", postalCode: address.postalCode ?? "",
    });
  };
  const continueStep = () => {
    setFieldErr(null);
    if (step === 0) {
      if (!name.trim()) return setFieldErr("Write a name for this branch.");
      if (name.trim().length > 160) return setFieldErr("The branch name is too long — at most 160 letters.");
      if (codeProblem) return setFieldErr(codeProblem);
      const contactProblem = phoneError("branch phone number", phone) ??
        whatsAppError("branch WhatsApp number", whatsAppNumber) ?? emailError(email);
      if (contactProblem) return setFieldErr(contactProblem);
    }
    if (step === 1) {
      const problem = addressProblem();
      if (problem) return setFieldErr(problem);
      if (!pin) return setFieldErr("Put a map pin on this branch. Customers and delivery areas use this place.");
    }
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
      navigate(`/app/store/branches/${created.id}/basics`, {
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

  return (
    <div>
      <PageHeader
        embedded={embedded}
        scope={embedded ? undefined : "Whole shop — every branch"}
        title="Branches"
        subtitle={
          data.isUnlimited
            ? `${data.branchCount} branches — no limit on your plan`
            : `${data.branchCount} of ${data.branchLimit ?? 0} branches on your plan`
        }
        action={
          canManage && !atLimit ? (
            <Button onClick={() => setOpen(true)}>
              <Plus className="h-5 w-5" aria-hidden /> Add a branch
            </Button>
          ) : undefined
        }
      />
      <p className="-mt-2 mb-3 text-sm text-muted">Each branch has its own address, hours, contacts and order settings.</p>
      {canManage && data.isOverLimit ? (
        <div className="mb-4 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="alert">
          Your plan now allows fewer branches than you have. Your branches keep working — nothing was deleted — but
          you cannot add more until you choose a bigger plan.{" "}
          <Link className="font-semibold underline" to="/app/subscription">
            See plans
          </Link>
        </div>
      ) : canManage && !data.isUnlimited && data.branchLimit != null && data.branchCount >= data.branchLimit ? (
        <div className="mb-4 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          You have used all {data.branchLimit} branch{data.branchLimit === 1 ? "" : "es"} in your plan. To add
          another branch, move to a bigger plan.{" "}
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
              <li key={b.id} className="rounded-card border border-line bg-surface p-3 sm:p-3.5">
                <Link to={`/app/store/branches/${b.id}/basics`} className="block">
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
                </Link>
                {/* Settings editing is store.manage-only; orders.view
                    staff may read settings but must not be sent to an
                    editor they cannot use. */}
                {canManage ? (
                  <Link
                    to={`/app/store?tab=delivery&branchId=${b.id}`}
                    className="mt-1 inline-flex min-h-touch lg:min-h-control items-center font-semibold text-brand"
                  >
                    Delivery settings for this branch
                  </Link>
                ) : null}
              </li>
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
              <Button variant="outline" disabled={busy} onClick={closeWizard}>Cancel</Button>
              {step > 0 ? (
                <Button variant="outline" disabled={busy} onClick={() => { setErr(null); setFieldErr(null); setStep((current) => current - 1); }}>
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
        <p className="mb-3 text-sm font-semibold text-ink">Step {step + 1} of {BRANCH_STEPS.length}: {BRANCH_STEPS[step]}</p>
        {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
        {fieldErr ? <p className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="alert">{fieldErr}</p> : null}

        {step === 0 ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Branch name" htmlFor="branchName" helper="Example: Main Branch or DHA Phase 2.">
              <Input id="branchName" value={name} onChange={(e) => setName(e.target.value)} placeholder="Main Branch" required />
            </Field>
            <Field label="Branch code" htmlFor="branchCode" helper="Suggested from the name. Use a unique code." error={codeTouched && codeProblem ? codeProblem : undefined}>
              <Input id="branchCode" value={codeTouched ? code : suggestedCode} onChange={(e) => { setCodeTouched(true); setCode(e.target.value); }} placeholder="main-branch" autoComplete="off" required />
            </Field>
            <Field label="Branch phone" htmlFor="branchPhone" optional helper="Required before opening.">
              <Input id="branchPhone" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+92 300 1234567" />
            </Field>
            <Field label="WhatsApp number" htmlFor="branchWhatsApp" optional helper="Customers send orders to this branch on WhatsApp.">
              <Input id="branchWhatsApp" type="tel" inputMode="tel" value={whatsAppNumber} onChange={(e) => setWhatsAppNumber(e.target.value)} placeholder="0300 1234567" />
            </Field>
            <Field label="Branch email" htmlFor="branchEmail" optional helper="Customers can email this branch here.">
              <Input id="branchEmail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="branch@example.com" />
            </Field>
          </div>
        ) : null}

        {step === 1 ? (
          <>
            <div className="mb-3 grid gap-3 sm:grid-cols-2">
              <Field label="Country code" htmlFor="branchCountry" helper="Required. Two letters, such as PK.">
                <Input id="branchCountry" value={address.country ?? "PK"} onChange={(e) => setAddress((current) => ({ ...current, country: e.target.value }))} maxLength={2} required />
              </Field>
              <Field label="Province / Region" htmlFor="branchProvince" helper="Required."><Input id="branchProvince" value={address.province ?? ""} onChange={(e) => setAddress((current) => ({ ...current, province: e.target.value }))} placeholder="Punjab or AJK" required /></Field>
              <Field label="District" htmlFor="branchDistrict" helper="Required."><Input id="branchDistrict" value={address.district ?? ""} onChange={(e) => setAddress((current) => ({ ...current, district: e.target.value }))} required /></Field>
              <Field label="City" htmlFor="branchCity" helper="Required. Customers pick their city first, then your branch."><Input id="branchCity" value={address.city ?? ""} onChange={(e) => setAddress((current) => ({ ...current, city: e.target.value }))} required /></Field>
              <Field label="Street" htmlFor="branchStreet" helper="Required."><Input id="branchStreet" value={address.street ?? ""} onChange={(e) => setAddress((current) => ({ ...current, street: e.target.value }))} required /></Field>
              <Field label="Area / Locality" htmlFor="branchLocality" optional><Input id="branchLocality" placeholder="e.g. DHA Phase 2" value={address.locality ?? ""} onChange={(e) => setAddress((current) => ({ ...current, locality: e.target.value }))} /></Field>
              <Field label="Building" htmlFor="branchBuilding" optional><Input id="branchBuilding" placeholder="e.g. Plaza 12, Ground floor" value={address.building ?? ""} onChange={(e) => setAddress((current) => ({ ...current, building: e.target.value }))} /></Field>
              <Field label="Landmark" htmlFor="branchLandmark" optional helper="A nearby place riders can recognize."><Input id="branchLandmark" value={address.landmark ?? ""} onChange={(e) => setAddress((current) => ({ ...current, landmark: e.target.value }))} /></Field>
              <Field label="Postal code" htmlFor="branchPostal" optional><Input id="branchPostal" inputMode="numeric" placeholder="e.g. 54000" value={address.postalCode ?? ""} onChange={(e) => setAddress((current) => ({ ...current, postalCode: e.target.value }))} /></Field>
            </div>
            <div className="rounded-card border border-line bg-surface p-3">
              <p className="text-sm text-muted">Required before opening. Delivery distance starts here.</p>
              <p className="mt-1 text-sm font-medium" role="status">{pin ? "Map pin set for this branch." : "No map pin selected yet."}</p>
              <Button variant="outline" className="mt-2" onClick={() => setMapOpen(true)}><MapIcon className="h-4 w-4" aria-hidden /> Choose map place</Button>
            </div>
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
              <Field label="Copy shared settings from" htmlFor="branchCopyFrom" helper="Copies hours, order options and delivery fee. Address, pin, delivery area and table QR codes stay separate.">
                <Select id="branchCopyFrom" value={copyFromId ?? defaultSourceId} onChange={(e) => setCopyFromId(e.target.value)}>
                  {data.items.map((b) => <option key={b.id} value={b.id}>{b.name}{b.isMain ? " (main branch)" : ""}</option>)}
                  <option value="">Start without copied settings</option>
                </Select>
              </Field>
            ) : (
              <p className="mb-3 rounded-control bg-brand-soft/60 px-3 py-2 text-sm text-ink">This is your first branch. Add opening hours and choose how customers can order after saving.</p>
            )}
            <section className="mt-3 rounded-card border border-line bg-surface p-3" aria-label="Branch summary">
              <h3 className="mb-2 font-semibold">Check these details</h3>
              <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
                <div><dt className="text-muted">Branch</dt><dd className="font-medium">{name.trim()} · {effectiveCode}</dd></div>
                <div><dt className="text-muted">Contact</dt><dd className="font-medium">{phone.trim() || "Phone still needed before opening"}</dd></div>
                <div><dt className="text-muted">Address</dt><dd className="font-medium">{[address.street, address.city, address.district, address.province].filter(Boolean).join(", ")}</dd></div>
                <div><dt className="text-muted">Map</dt><dd className="font-medium">{pin ? "Pin selected" : "No pin"}</dd></div>
                <div><dt className="text-muted">Shared settings</dt><dd className="font-medium">{(copyFromId ?? defaultSourceId) ? data.items.find((b) => b.id === (copyFromId ?? defaultSourceId))?.name : "Set up after saving"}</dd></div>
              </dl>
            </section>
            <p className="mt-3 text-sm text-muted">The branch stays closed until setup is complete. Use its checklist after saving.</p>
          </>
        ) : null}
      </Sheet>
    </div>
  );
}
