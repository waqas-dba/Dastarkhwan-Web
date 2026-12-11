import { useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Archive,
  Check,
  Eye,
  EyeOff,
  PauseCircle,
  Pencil,
  Plus,
  Rocket,
  Settings2,
  Star,
} from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ConfirmDialog, EmptyState, ErrorState, Field, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Badge, Skeleton, Switch } from "@/components/ui/misc";
import { formatDate } from "@/lib/format";
import { money } from "@/features/subscription/model";
import { featureLabel } from "@/features/subscription/entitlements";
import {
  createPlan,
  createPlanDraft,
  listFeatures,
  listPlanVersions,
  listPlans,
  publishPlan,
  setPlanStatus,
  updatePlanDraft,
} from "./api";
import {
  createPlanBody,
  emptyPlanForm,
  featureTypeName,
  formFromPlan,
  hasErrors,
  planStatusName,
  planVisibilityName,
  suggestCode,
  updateDraftBody,
  validatePlanBasics,
  validatePlanChoices,
  validatePlanPricing,
  type EntitlementChoice,
  type FeatureDto,
  type PlanDto,
  type PlanForm,
  type PlanFormErrors,
} from "./planContract";
import { Card, Feedback, TableShell, errText, tdCls, thCls } from "./shared";

const STEPS = ["Plan basics", "Price & trial", "Features & limits", "Check & save"] as const;

/**
 * Remote mandatory-feature helpers, carried locally: planContract.ts in
 * this tree does not export them yet. Semantics match the remote
 * planContract versions exactly — a Boolean mandatory feature must be
 * switched on, a Numeric one must carry a limit or unlimited.
 */
function mandatoryFeatures(features: FeatureDto[]): FeatureDto[] {
  return features.filter((f) => f.active && f.mandatory === true);
}

function missingMandatoryKeys(form: PlanForm, features: FeatureDto[]): string[] {
  const missing: string[] = [];
  for (const f of mandatoryFeatures(features)) {
    const choice = form.choices[f.key];
    const hasChoice =
      !!choice &&
      (featureTypeName(f.type) === "Numeric"
        ? choice.unlimited || choice.limit.trim().length > 0
        : choice.included === true);
    if (!hasChoice) missing.push(f.key);
  }
  return missing;
}

type WizardMode = { kind: "create" } | { kind: "edit"; plan: PlanDto };

/**
 * Subscription plans. The form mirrors the backend contract exactly
 * (planContract.ts): creating makes a draft version 1; publishing needs an
 * effective date; published versions never change — edits go through a new
 * draft version; status can only be set to Inactive/Archived.
 */
export default function PlansPage() {
  const qc = useQueryClient();
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string>("");
  const [wizard, setWizard] = useState<WizardMode | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; body: string; label: string; run: () => void } | null>(null);

  const plans = useQuery({ queryKey: ["platform", "plans"], queryFn: listPlans });
  const features = useQuery({ queryKey: ["platform", "features"], queryFn: listFeatures });
  const versions = useQuery({
    queryKey: ["platform", "plans", selected, "versions"],
    queryFn: () => listPlanVersions(selected),
    enabled: !!selected,
  });

  function done(msg: string) {
    setSuccess(msg);
    setError(null);
    setConfirm(null);
    setWizard(null);
    void qc.invalidateQueries({ queryKey: ["platform", "plans"] });
  }
  function failed(err: unknown) {
    setError(errText(err));
    setConfirm(null);
  }

  const [publishDate, setPublishDate] = useState("");
  const todayStr = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD local
  const publishDatePast = !!publishDate && publishDate < todayStr;
  const publishMut = useMutation({
    mutationFn: (planId: string) =>
      // Backend refuses an effective date in the past: a future date means
      // local midnight that day; today (or empty) means right now, never
      // today's already-past midnight.
      publishPlan(planId, publishDate && publishDate > todayStr
        ? new Date(`${publishDate}T00:00:00`).toISOString()
        : new Date().toISOString()),
    onSuccess: () =>
      done(publishDate ? `Plan published. It goes live on ${publishDate}.` : "Plan published. It is live now."),
    onError: failed,
  });
  const statusMut = useMutation({
    mutationFn: (args: { planId: string; status: "Inactive" | "Archived" }) =>
      setPlanStatus(args.planId, args.status),
    onSuccess: (_d, args) =>
      done(args.status === "Archived" ? "Plan archived." : "Plan paused. New shops cannot choose it; shops already on it keep renewing."),
    onError: failed,
  });
  const newDraftMut = useMutation({
    mutationFn: (plan: PlanDto) => createPlanDraft(plan.id),
    onSuccess: (plan) => {
      void qc.invalidateQueries({ queryKey: ["platform", "plans"] });
      setWizard({ kind: "edit", plan });
    },
    onError: failed,
  });

  const selectedPlan = (plans.data?.items ?? []).find((p) => p.id === selected);
  const selectedStatus = selectedPlan ? planStatusName(selectedPlan.status) : null;
  const hasDraft = !!selectedPlan?.draftVersion;
  const newestPublished = (versions.data ?? []).find((v) => planStatusName(v.status) === "Published");
  const liveFrom = newestPublished?.effectiveAtUtc ? new Date(newestPublished.effectiveAtUtc) : null;
  const notYetLive = !!liveFrom && liveFrom.getTime() > Date.now();

  return (
    <div className="space-y-4">
      <PageHeader
        title="Plans"
        subtitle="The subscription plans shops can buy. A plan is the offer; each published version fixes its price and features until the next version. Changes are prepared as a draft version, then published."
        action={
          <Button className="w-full sm:w-auto" onClick={() => setWizard({ kind: "create" })}>
            <Plus className="h-4 w-4" aria-hidden /> New plan
          </Button>
        }
      />
      <Feedback success={success} error={error} />

      {plans.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : plans.isError ? (
        <ErrorState message="Plans could not be loaded." onRetry={() => void plans.refetch()} />
      ) : (plans.data?.items ?? []).length === 0 ? (
        <EmptyState title="No plans yet" body="Create the first subscription plan with the New plan button." />
      ) : (
        <TableShell>
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>Plan</th>
              <th className={thCls}>Price</th>
              <th className={thCls}>Status</th>
              <th className={thCls}>Manage</th>
            </tr>
          </thead>
          <tbody>
            {(plans.data?.items ?? []).map((p) => {
              const status = planStatusName(p.status);
              return (
                <tr key={p.id} className="border-b border-line/60 last:border-0">
                  <td className={tdCls}>
                    <span className="font-medium">{p.name}</span>
                    {p.recommended ? (
                      <Badge tone="warning" className="ms-2">
                        <Star className="me-1 inline h-3 w-3" aria-hidden />
                        Recommended
                      </Badge>
                    ) : null}
                    <span className="block text-xs text-muted">
                      {p.code} · {p.category} ·{" "}
                      {planVisibilityName(p.visibility) === "Public" ? "Shown to everyone" : "Hidden (private)"}
                      {p.draftVersion ? ` · draft v${p.draftVersion.versionNumber} not published` : ""}
                    </span>
                  </td>
                  <td className={tdCls}>
                    {p.monthlyPrice != null ? (
                      <>
                        {money(p.monthlyPrice, p.currency)}
                        <span className="block text-xs text-muted">
                          / month · {money(p.annualPrice, p.currency)} / year
                        </span>
                        {p.draftVersion ? (
                          <span className="block text-xs text-muted">
                            Draft v{p.draftVersion.versionNumber}: {money(p.draftVersion.monthlyPrice, p.draftVersion.currency)} / month (not live)
                          </span>
                        ) : null}
                      </>
                    ) : p.draftVersion ? (
                      <>
                        {money(p.draftVersion.monthlyPrice, p.draftVersion.currency)}
                        <span className="block text-xs text-muted">
                          / month · draft v{p.draftVersion.versionNumber}, not published yet
                        </span>
                      </>
                    ) : (
                      <span className="text-muted">Not published yet</span>
                    )}
                  </td>
                  <td className={tdCls}>
                    <Badge tone={status === "Published" ? "success" : status === "Draft" ? "info" : "neutral"}>
                      {status}
                    </Badge>
                  </td>
                  <td className={tdCls}>
                    <Button
                      size="sm"
                      variant={selected === p.id ? "primary" : "outline"}
                      onClick={() => { setSelected(selected === p.id ? "" : p.id); setPublishDate(""); }}
                    >
                      <Settings2 className="h-4 w-4" aria-hidden /> {selected === p.id ? "Selected" : "Manage"}
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TableShell>
      )}

      {selectedPlan ? (
        <Card title={`Manage: ${selectedPlan.name}`}>
          <p className="mb-3 text-sm text-muted">
            {hasDraft
              ? `Draft version ${selectedPlan.draftVersion?.versionNumber} is being prepared and is not live yet. Publishing makes it the version new shops buy; shops already subscribed move to the new terms at renewal.`
              : selectedStatus === "Published" && notYetLive
                ? `Published, but not live yet — version ${newestPublished?.versionNumber} starts on ${formatDate(newestPublished?.effectiveAtUtc)}. Until then shops cannot buy this version.`
                : selectedStatus === "Published"
                  ? "This plan is live. Published versions never change — start a new version to change price or features."
                  : selectedStatus === "Inactive"
                    ? "This plan is paused: new shops cannot choose it, but shops already on it keep it and renew normally. Publish a new version to offer it again."
                    : selectedStatus === "Archived"
                      ? "This plan is archived and cannot be bought. It can be brought back: start a new version and publish it."
                      : "This plan is not live. Start a new version, then publish it to make it live."}
          </p>
          <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            {hasDraft ? (
              <>
                <Button className="w-full sm:w-auto" onClick={() => setWizard({ kind: "edit", plan: selectedPlan })}>
                  <Pencil className="h-4 w-4" aria-hidden /> Edit draft
                </Button>
                <span className="flex w-full flex-col gap-1 sm:w-auto">
                  <Button
                    variant="outline"
                    className="w-full sm:w-auto"
                    disabled={publishDatePast}
                    onClick={() =>
                      setConfirm({
                        title: publishDate ? `Publish from ${publishDate}?` : "Publish this plan now?",
                        body: publishDate
                          ? "The draft is published but shops cannot buy it until that date. Shops already subscribed pick up the new terms at renewal after it goes live."
                          : "The draft becomes the live version straight away. Shops already subscribed pick up the new terms at renewal.",
                        label: publishDate ? "Publish from that date" : "Publish now",
                        run: () => publishMut.mutate(selectedPlan.id),
                      })
                    }
                  >
                    <Rocket className="h-4 w-4" aria-hidden /> Publish draft
                  </Button>
                  <label className="flex items-center gap-2 text-xs text-muted">
                    Go live on (optional)
                    <Input
                      type="date"
                      aria-label="Publish effective date"
                      className="w-auto"
                      min={todayStr}
                      value={publishDate}
                      onChange={(e) => setPublishDate(e.target.value)}
                    />
                  </label>
                  {publishDatePast ? (
                    <span role="alert" className="text-xs font-medium text-danger">
                      That date is in the past — publishing cannot start before today.
                    </span>
                  ) : null}
                </span>
              </>
            ) : (
              <Button
                className="w-full sm:w-auto"
                disabled={newDraftMut.isPending}
                onClick={() => newDraftMut.mutate(selectedPlan)}
              >
                <Plus className="h-4 w-4" aria-hidden />{" "}
                {newDraftMut.isPending ? "Starting…" : "Start new version"}
              </Button>
            )}
            {selectedStatus === "Published" ? (
              <Button
                variant="outline"
                className="w-full sm:w-auto"
                onClick={() =>
                  setConfirm({
                    title: "Pause this plan?",
                    body: "New shops will not be able to choose it. Shops already on it keep it and renew normally.",
                    label: "Pause plan",
                    run: () => statusMut.mutate({ planId: selectedPlan.id, status: "Inactive" }),
                  })
                }
              >
                <PauseCircle className="h-4 w-4" aria-hidden /> Pause plan
              </Button>
            ) : null}
            {selectedStatus !== "Archived" ? (
              <Button
                variant="outline"
                className="w-full sm:w-auto"
                onClick={() =>
                  setConfirm({
                    title: "Archive this plan?",
                    body: "Archiving is refused while shops still have current subscriptions on this plan. An archived plan can be brought back later by publishing a new version.",
                    label: "Archive plan",
                    run: () => statusMut.mutate({ planId: selectedPlan.id, status: "Archived" }),
                  })
                }
              >
                <Archive className="h-4 w-4" aria-hidden /> Archive
              </Button>
            ) : null}
          </div>

          <h3 className="mb-2 text-sm font-semibold text-ink">Versions</h3>
          {versions.isLoading ? (
            <Skeleton className="h-16 w-full" />
          ) : versions.isError ? (
            <p className="text-sm text-muted">Versions could not be loaded.</p>
          ) : (versions.data ?? []).length === 0 ? (
            <EmptyState title="No versions yet" />
          ) : (
            <TableShell>
              <thead>
                <tr className="border-b border-line">
                  <th className={thCls}>Version</th><th className={thCls}>Features</th>
                  <th className={thCls}>Price</th>
                  <th className={thCls}>Trial / grace</th>
                  <th className={thCls}>Status</th>
                  <th className={thCls}>Live from</th>
                </tr>
              </thead>
              <tbody>
                {(versions.data ?? []).map((v) => (
                  <tr key={v.id} className="border-b border-line/60 last:border-0">
                    <td className={tdCls}>v{v.versionNumber}<span className="block text-xs text-muted">{v.name}</span></td>
                    <td className={tdCls}>{v.entitlements?.length ?? 0} included</td>
                    <td className={tdCls}>
                      {money(v.monthlyPrice, v.currency)} / month
                      <span className="block text-xs text-muted">{money(v.annualPrice, v.currency)} / year</span>
                    </td>
                    <td className={tdCls}>
                      {v.trialDays} days trial
                      <span className="block text-xs text-muted">{v.gracePeriodDays} days grace</span>
                    </td>
                    <td className={tdCls}>
                      <Badge tone={planStatusName(v.status) === "Published" ? "success" : "info"}>
                        {planStatusName(v.status)}
                      </Badge>
                    </td>
                    <td className={tdCls}>{v.effectiveAtUtc ? formatDate(v.effectiveAtUtc) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
          )}
        </Card>
      ) : null}

      {wizard ? (
        <PlanWizard
          key={wizard.kind === "create" ? "create" : `edit-${wizard.plan.id}-${wizard.plan.draftVersion?.id ?? ""}`}
          mode={wizard}
          features={features.data?.items ?? []}
          featuresLoading={features.isLoading}
          onClose={() => setWizard(null)}
          onDone={done}
          onError={(msg) => setError(msg)}
        />
      ) : null}

      <ConfirmDialog
        open={!!confirm}
        title={confirm?.title ?? ""}
        body={confirm?.body ?? ""}
        confirmLabel={confirm?.label ?? "Confirm"}
        busy={publishMut.isPending || statusMut.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => confirm?.run()}
      />
    </div>
  );
}

function PlanWizard({
  mode,
  features,
  featuresLoading,
  onClose,
  onDone,
  onError,
}: {
  mode: WizardMode;
  features: FeatureDto[];
  featuresLoading: boolean;
  onClose: () => void;
  onDone: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const isCreate = mode.kind === "create";
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<PlanForm>(() => {
    const base = isCreate ? emptyPlanForm() : formFromPlan(mode.plan);
    // Pre-populate mandatory features: Boolean features switched on,
    // Numeric features left for the owner to set a limit on.
    if (isCreate) {
      const mand = mandatoryFeatures(features);
      for (const f of mand) {
        if (featureTypeName(f.type) === "Boolean") {
          base.choices[f.key] = { included: true, limit: "", unlimited: false };
        }
      }
    }
    return base;
  });
  const [codeTouched, setCodeTouched] = useState(!isCreate);
  const [errors, setErrors] = useState<PlanFormErrors>({});
  const [publishNow, setPublishNow] = useState(isCreate);
  const activeFeatures = useMemo(() => features.filter((f) => f.active), [features]);
  const inactiveInDraft = useMemo(
    () => features.filter((f) => {
      const c = form.choices[f.key];
      return !f.active && !!c && (c.included || c.unlimited || !!c.limit.trim());
    }),
    [features, form.choices],
  );

  const set = <K extends keyof PlanForm>(key: K, value: PlanForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };
  const setChoice = (key: string, patch: Partial<EntitlementChoice>) => {
    setForm((f) => ({
      ...f,
      choices: {
        ...f.choices,
        [key]: { included: false, limit: "", unlimited: false, ...f.choices[key], ...patch },
      },
    }));
    setErrors((e) => ({ ...e, choices: { ...e.choices, [key]: "" } }));
  };

  function validateStep(s: number): boolean {
    const errs =
      s === 0
        ? validatePlanBasics(form, isCreate)
        : s === 1
          ? validatePlanPricing(form)
          : s === 2
            ? validatePlanChoices(form, activeFeatures)
            : {};
    setErrors(errs);
    return !hasErrors(errs);
  }

  const saveMut = useMutation({
    mutationFn: async () => {
      const plan = isCreate
        ? await createPlan(createPlanBody(form, activeFeatures))
        : await updatePlanDraft(mode.plan.id, updateDraftBody(form, activeFeatures));
      if (publishNow) {
        try {
          await publishPlan(plan.id, new Date().toISOString());
        } catch (err) {
          throw new Error(
            `The plan was saved as a draft, but publishing failed: ${errText(err)} ` +
              "Fix the problem and publish from Manage — do not create the plan again.",
          );
        }
      }
      return plan;
    },
    onSuccess: () =>
      onDone(
        publishNow
          ? `Plan "${form.name.trim()}" published. It is live now.`
          : isCreate
            ? `Plan "${form.name.trim()}" saved as a draft. Publish it when ready.`
            : "Draft saved. Publish it when ready.",
      ),
    onError: (err) => onError(errText(err)),
  });

  const includedCount = activeFeatures.filter((f) => {
    const c = form.choices[f.key];
    if (!c) return false;
    return featureTypeName(f.type) === "Boolean" ? c.included : c.unlimited || !!c.limit.trim();
  }).length;

  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title={isCreate ? "New plan" : `Edit draft: ${mode.plan.name}`}
    >
      <ol className="mb-4 flex flex-wrap gap-1" aria-label="Plan steps">
        {STEPS.map((label, i) => (
          <li key={label}>
            <span
              aria-current={i === step ? "step" : undefined}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${
                i === step ? "bg-brand text-on-brand" : i < step ? "bg-success/10 text-success" : "bg-line/60 text-muted"
              }`}
            >
              {i < step ? <Check className="h-3 w-3" aria-hidden /> : null}
              {i + 1}. {label}
            </span>
          </li>
        ))}
      </ol>

      {step === 0 ? (
        <div>
          <Field label="Plan name" htmlFor="pw-name" error={errors.name} helper="What shops read, for example Growth.">
            <Input
              id="pw-name"
              value={form.name}
              maxLength={160}
              onChange={(e) => {
                set("name", e.target.value);
                if (!codeTouched) set("code", suggestCode(e.target.value));
              }}
            />
          </Field>
          <div className="grid gap-2 sm:grid-cols-2">
            <Field
              label="Plan code"
              htmlFor="pw-code"
              error={errors.code}
              helper={isCreate ? "Permanent short name. Cannot be changed later." : "Permanent — cannot be changed."}
            >
              <Input
                id="pw-code"
                value={form.code}
                maxLength={80}
                disabled={!isCreate}
                onChange={(e) => {
                  setCodeTouched(true);
                  set("code", e.target.value.toUpperCase());
                }}
              />
            </Field>
            <Field label="Category" htmlFor="pw-category" error={errors.category} helper="Your own grouping label for this list. Shops do not see it.">
              <Input id="pw-category" value={form.category} maxLength={40} onChange={(e) => set("category", e.target.value)} />
            </Field>
          </div>
          <Field label="Description" htmlFor="pw-desc" optional helper="One short line shops read on the pricing page.">
            <Textarea id="pw-desc" rows={2} maxLength={2000} value={form.description} onChange={(e) => set("description", e.target.value)} />
          </Field>
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="Who can see this plan?" htmlFor="pw-visibility">
              <Select
                id="pw-visibility"
                value={form.visibility}
                onChange={(e) => set("visibility", e.target.value as PlanForm["visibility"])}
              >
                <option value="Public">Everyone (on the pricing page)</option>
                <option value="Private">Hidden — only staff can assign it</option>
              </Select>
            </Field>
            <Field
              label="Show order"
              htmlFor="pw-order"
              optional
              error={errors.displayOrder}
              helper="Smaller numbers show first."
            >
              <Input
                id="pw-order"
                type="number"
                min="0"
                inputMode="numeric"
                value={form.displayOrder}
                onChange={(e) => set("displayOrder", e.target.value)}
              />
            </Field>
          </div>
          <div className="mb-1 flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2">
            <span className="text-sm">
              <Star className="me-1 inline h-4 w-4" aria-hidden /> Mark as recommended
            </span>
            <Switch checked={form.recommended} onChange={(v) => set("recommended", v)} label="Recommended" />
          </div>
        </div>
      ) : null}

      {step === 1 ? (
        <div>
          <div className="grid gap-2 sm:grid-cols-3">
            <Field label="Monthly price" htmlFor="pw-monthly" error={errors.monthlyPrice}>
              <Input
                id="pw-monthly"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={form.monthlyPrice}
                onChange={(e) => set("monthlyPrice", e.target.value)}
              />
            </Field>
            <Field label="Yearly price" htmlFor="pw-annual" error={errors.annualPrice}>
              <Input
                id="pw-annual"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={form.annualPrice}
                onChange={(e) => set("annualPrice", e.target.value)}
              />
            </Field>
            <Field label="Currency" htmlFor="pw-currency" error={errors.currency}>
              <Input
                id="pw-currency"
                value={form.currency}
                maxLength={3}
                onChange={(e) => set("currency", e.target.value.toUpperCase())}
              />
            </Field>
          </div>
          {form.monthlyPrice.trim() && Number.isFinite(Number(form.monthlyPrice)) ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mb-3"
              onClick={() => set("annualPrice", String(Number(form.monthlyPrice) * 12))}
            >
              Set yearly price to 12 × monthly ({money(Number(form.monthlyPrice) * 12, form.currency)})
            </Button>
          ) : null}
          <div className="grid gap-2 sm:grid-cols-2">
            <Field
              label="Free trial days"
              htmlFor="pw-trial"
              error={errors.trialDays}
              helper="Days free before the first bill. A shop gets a trial only once, ever. 0 = no trial."
            >
              <Input
                id="pw-trial"
                type="number"
                min="0"
                max="365"
                inputMode="numeric"
                value={form.trialDays}
                onChange={(e) => set("trialDays", e.target.value)}
              />
            </Field>
            <Field
              label="Grace days"
              htmlFor="pw-grace"
              error={errors.gracePeriodDays}
              helper="Extra days after a bill is due before the plan ends for non-payment. These days are inside the new paid period, not added to it."
            >
              <Input
                id="pw-grace"
                type="number"
                min="0"
                max="90"
                inputMode="numeric"
                value={form.gracePeriodDays}
                onChange={(e) => set("gracePeriodDays", e.target.value)}
              />
            </Field>
          </div>
        </div>
      ) : null}

      {step === 2 ? (
        <div>
          <p className="mb-3 text-sm text-muted">
            Switch on what this plan includes. For a limit, type the number — leave it empty if the plan does not
            include it. Features come from the Features page; only features marked “shown on pricing” appear on
            the public pricing page.
          </p>
          {inactiveInDraft.length > 0 ? (
            <p role="alert" className="mb-3 rounded-lg border border-warning/50 bg-warning/10 px-3 py-2 text-sm">
              This draft includes deactivated feature(s): {inactiveInDraft.map((f) => f.name || f.key).join(", ")}.
              Publishing is refused while a draft references a deactivated feature, and saving this draft removes
              them. Reactivate the feature on the Features page first if the plan should keep it.
            </p>
          ) : null}
          {featuresLoading ? (
            <Skeleton className="h-20 w-full" />
          ) : activeFeatures.length === 0 ? (
            <EmptyState
              title="No features in the catalogue yet"
              body="Add features on the Features page first, then they can be included in plans. You can still save this plan without features."
            />
          ) : (
            <>
              {missingMandatoryKeys(form, activeFeatures).length > 0 ? (
                <p role="alert" className="mb-3 rounded-lg border border-danger/50 bg-danger/5 px-3 py-2 text-sm">
                  Required feature(s) not yet included:
                  {" "}
                  {missingMandatoryKeys(form, activeFeatures)
                    .map((k) => activeFeatures.find((f) => f.key === k)?.name || k)
                    .join(", ")}. Switch them on before continuing.
                </p>
              ) : null}
              <ul className="space-y-2">
                {activeFeatures.map((f) => {
                  const choice = form.choices[f.key] ?? { included: false, limit: "", unlimited: false };
                  const isBoolean = featureTypeName(f.type) === "Boolean";
                  const isMandatory = f.mandatory === true;
                  return (
                    <li key={f.key} className="rounded-lg border border-line px-3 py-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0">
                          <span className="block text-sm font-medium text-ink">
                            {f.name || featureLabel(f.key)}
                            {isMandatory ? (
                              <Badge tone="brand" className="ml-2 text-[10px]">Required</Badge>
                            ) : null}
                          </span>
                          <span className="block break-all font-mono text-xs text-muted">{f.key}</span>
                          <span className="block text-xs text-muted">
                            {f.publiclyDisplayed ? "Shown on pricing page" : "Not shown on pricing page"}
                            {f.description ? ` · ${f.description}` : ""}
                          </span>
                        </span>
                        {isBoolean ? (
                          <Switch
                            checked={choice.included}
                            disabled={isMandatory}
                            onChange={isMandatory ? () => {} : (v) => setChoice(f.key, { included: v })}
                            label={choice.included ? "Included" : "Not included"}
                          />
                        ) : (
                          <span className="flex items-center gap-2">
                            {f.unlimitedAllowed ? (
                              <Switch
                                checked={choice.unlimited}
                                onChange={(v) => setChoice(f.key, { unlimited: v })}
                                label="Unlimited"
                              />
                            ) : null}
                            <Input
                              aria-label={`Limit for ${f.name || f.key}${f.unit ? ` (${f.unit})` : ""}`}
                              className="w-28"
                              type="number"
                              min="0"
                              inputMode="decimal"
                              placeholder={f.unit ? `Max ${f.unit}` : "Max"}
                              disabled={choice.unlimited}
                              value={choice.limit}
                              onChange={(e) => setChoice(f.key, { limit: e.target.value })}
                            />
                          </span>
                        )}
                      </div>
                      {errors.choices?.[f.key] ? (
                        <p className="mt-1 text-sm font-medium text-danger" role="alert">
                          {errors.choices[f.key]}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      ) : null}

      {step === 3 ? (
        <div className="space-y-3">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            {[
              ["Plan", `${form.name.trim()} (${form.code.trim().toUpperCase()})`],
              ["Category", form.category.trim()],
              ["Visibility", form.visibility === "Public" ? "Everyone can see it" : "Hidden — staff assign only"],
              ["Price", `${money(Number(form.monthlyPrice) || 0, form.currency)} / month (30 days) · ${money(Number(form.annualPrice) || 0, form.currency)} / year (365 days)`],
              ["Free trial", `${form.trialDays || 0} days`],
              ["Grace period", `${form.gracePeriodDays || 0} days`],
              ["Features included", `${includedCount} of ${activeFeatures.length}`],
              ["Mandatory included", `${mandatoryFeatures(activeFeatures).filter((f) => {
    const c = form.choices[f.key];
    return !!c && (featureTypeName(f.type) === "Boolean" ? c.included : c.unlimited || !!c.limit.trim());
  }).length} of ${mandatoryFeatures(activeFeatures).length}`],
              ["Recommended", form.recommended ? "Yes" : "No"],
            ].map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-3 border-b border-line/60 pb-1">
                <dt className="text-sm text-muted">{k}</dt>
                <dd className="text-end text-sm font-medium text-ink">{v}</dd>
              </div>
            ))}
          </dl>
          <div className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2">
            <span className="text-sm">
              {publishNow ? (
                <>
                  <Eye className="me-1 inline h-4 w-4" aria-hidden /> Publish straight away — shops can buy it today.
                </>
              ) : (
                <>
                  <EyeOff className="me-1 inline h-4 w-4" aria-hidden /> Save as draft only — publish later from Manage.
                </>
              )}
            </span>
            <Switch checked={publishNow} onChange={setPublishNow} label="Publish straight away" />
          </div>
        </div>
      ) : null}

      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
        <Button
          type="button"
          variant="outline"
          className="w-full sm:w-auto"
          disabled={saveMut.isPending}
          onClick={() => (step === 0 ? onClose() : setStep(step - 1))}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden /> {step === 0 ? "Cancel" : "Back"}
        </Button>
        {step < STEPS.length - 1 ? (
          <Button
            type="button"
            className="w-full sm:w-auto"
            disabled={
              step === 2 && missingMandatoryKeys(form, activeFeatures).length > 0
            }
            onClick={() => {
              if (validateStep(step)) setStep(step + 1);
            }}
          >
            Next: {STEPS[step + 1]} <ArrowRight className="h-4 w-4" aria-hidden />
          </Button>
        ) : (
          <Button
            type="button"
            className="w-full sm:w-auto"
            disabled={saveMut.isPending}
            onClick={() => {
              const ok = [validateStep(0), validateStep(1), validateStep(2)];
              const firstBad = ok.findIndex((v) => !v);
              if (firstBad === -1) saveMut.mutate();
              else setStep(firstBad);
            }}
          >
            {publishNow ? <Rocket className="h-4 w-4" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}
            {saveMut.isPending ? "Saving…" : publishNow ? "Save & publish" : "Save draft"}
          </Button>
        )}
      </div>
    </Dialog>
  );
}
