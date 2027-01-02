import { useEffect, useMemo, useRef, useState } from "react";
import { ConfirmDialog, EmptyState, ErrorState, Field, PageHeader, Pager, TableShell, tdCls, thCls, SectionCard } from "@/components/shared";
import { Link } from "react-router-dom";
import {
  ChevronLeft,
  ArrowRight,
  Archive,
  Check,
  Eye,
  EyeOff,
  PauseCircle,
  Pencil,
  Plus,
  Rocket,
  Search,
  Settings2,
  Star, Layers } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Badge, Skeleton, Switch } from "@/components/ui/misc";
import { formatDate } from "@/lib/format";
import { money } from "@/features/subscription/model";
import { featureLabel } from "@/features/subscription/entitlements";
import { ApiProblem } from "@/lib/api/problem";
import {
  createPlan,
  createPlanDraft,
  listFeatures,
  listPlanPinnedCounts,
  listPlanVersions,
  listPlans,
  listPlansPage,
  publishPlan,
  setPlanStatus,
  updatePlanDraft,
} from "./api";
import {
  choiceIncludes,
  createPlanBody,
  deactivatedMandatoryFeatures,
  emptyPlanForm,
  featureTypeName,
  formFromPlan,
  hasErrors,
  mandatoryCustomFeatures,
  mandatoryFeatures,
  missingEntitlementFeatures,
  missingMandatoryKeys,
  planStatusName,
  planVisibilityName,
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
import { FeatureFormDialog } from "./FeatureFormDialog";
import { featureKindLabel } from "./featureKeys";
import { Feedback, errText } from "./shared";
import { P, usePlatformAccess } from "./platformAccess";
import { checkRateInput, commissionErrText, formatRatePercent, rateExample } from "./commission";
import { CommissionRateCard } from "./CommissionShared";
import { DefaultPlanCard, useDefaultPlan } from "./DefaultPlanCard";

const PLANS_PAGE_SIZE = 20;

const STEPS = ["Plan basics", "Price & trial", "Features & limits", "Check & save"] as const;

type WizardMode = { kind: "create" } | { kind: "edit"; plan: PlanDto };

/** J-07 publish completeness: name every plan setting with no value,
 *  in plain words. Publishing requires complete explicit values —
 *  there is no "publish anyway" acknowledgement; an unset setting is
 *  refused for every shop on the plan, so each one must be set
 *  (on, off, a number, or unlimited) before publishing. */
export function IncompletePublishNotice({
  missingNames,
  refusal,
}: {
  missingNames: string[];
  /** The server's plan_incomplete refusal, when it named keys the
   *  catalogue mirror could not see. */
  refusal?: string | null;
}) {
  if (missingNames.length === 0 && !refusal) return null;
  return (
    <div className="mt-3 rounded-control bg-warning/10 px-3 py-2 text-sm text-ink" role="alert">
      <p className="font-semibold">Some plan settings have no value yet — this plan cannot be published yet.</p>
      {missingNames.length > 0 ? (
        <p className="mt-1">
          Not set: {missingNames.join(", ")}. Set each one — on, off, a number, or unlimited —
          then publish. Every plan setting needs an explicit value, including Kitchen board
          (on or off). A setting left unset is refused for every shop on this plan.
        </p>
      ) : null}
      {refusal ? <p className="mt-1">{refusal}</p> : null}
    </div>
  );
}

/**
 * Subscription plans. The form mirrors the backend contract exactly
 * (planContract.ts): creating makes a draft version 1; publishing needs an
 * effective date; published versions never change — edits go through a new
 * draft version; status can only be set to Inactive/Archived.
 */
export default function PlansPage() {
  const { can } = usePlatformAccess();
  const qc = useQueryClient();
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string>("");
  const [wizard, setWizard] = useState<WizardMode | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; body: string; label: string; run: () => void } | null>(null);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [expandedVersion, setExpandedVersion] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  // Server-searched, server-paged list. The status filter has no backend
  // parameter, so choosing one pages through every search match and
  // filters over the full set (total shown) rather than one page only.
  const filteringByStatus = statusFilter !== "all";
  const plans = useQuery({
    queryKey: ["platform", "plans", "list", debouncedSearch, filteringByStatus ? "all" : page],
    queryFn: () =>
      filteringByStatus
        ? listPlans(debouncedSearch || undefined)
        : listPlansPage({ page, pageSize: PLANS_PAGE_SIZE, search: debouncedSearch || undefined }),
  });
  // The wizard needs the WHOLE feature catalogue (a required feature must
  // never hide on page 2), so this pages through all of it — no 100 cap.
  const features = useQuery({
    queryKey: ["platform", "features", "all"],
    queryFn: () => listFeatures(),
  });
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
  // J-07: publish gets its own confirm so missing settings can be
  // named in it. publishRefusal holds the server's plan_incomplete
  // words when it names keys the catalogue mirror could not see.
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);
  const [publishRefusal, setPublishRefusal] = useState<string | null>(null);
  const publishMut = useMutation({
    mutationFn: (args: { planId: string }) =>
      // Backend refuses an effective date in the past: a future date means
      // local midnight that day; today (or empty) means right now, never
      // today's already-past midnight.
      publishPlan(
        args.planId,
        publishDate && publishDate > todayStr
          ? new Date(`${publishDate}T00:00:00`).toISOString()
          : new Date().toISOString(),
      ),
    onSuccess: () => {
      setPublishConfirmOpen(false);
      setPublishRefusal(null);
      done(publishDate ? `Plan published. It goes live on ${publishDate}.` : "Plan published. It is live now.");
    },
    onError: (err) => {
      if (err instanceof ApiProblem && err.code === "subscription.plan_incomplete") {
        setPublishRefusal(errText(err));
        setPublishConfirmOpen(true);
        setError(null);
        return;
      }
      setPublishConfirmOpen(false);
      failed(err);
    },
  });
  // J-07 pinned counts for the selected plan (platform admin only —
  // same permission as the rest of this page's plan reads).
  const pinnedCounts = useQuery({
    queryKey: ["platform", "plans", selected, "pinned-counts"],
    queryFn: () => listPlanPinnedCounts(selected),
    enabled: !!selected,
  });
  const defaultPlan = useDefaultPlan(can(P.subscriptionsManage));
  const defaultPlanId = defaultPlan.data?.current?.planId ?? null;
  const defaultVersionId = defaultPlan.data?.current?.versionId ?? null;
  const statusMut = useMutation({
    mutationFn: (args: { planId: string; status: "Inactive" | "Archived" }) =>
      setPlanStatus(args.planId, args.status),
    onSuccess: (_d, args) =>
      done(args.status === "Archived" ? "Plan archived." : "Plan paused. New shops cannot be given it; shops already on it keep renewing."),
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

  const shownPlans = (plans.data?.items ?? []).filter(
    (p) => statusFilter === "all" || planStatusName(p.status) === statusFilter,
  );
  const plansTotal = plans.data?.totalCount ?? 0;
  useEffect(() => {
    if (!filteringByStatus && plansTotal > 0 && page > Math.ceil(plansTotal / PLANS_PAGE_SIZE))
      setPage(Math.ceil(plansTotal / PLANS_PAGE_SIZE));
  }, [filteringByStatus, plansTotal, page]);
  const featureNameByKey = new Map((features.data?.items ?? []).map((f) => [f.key, f.name]));
  const selectedPlan = (plans.data?.items ?? []).find((p) => p.id === selected);
  const selectedStatus = selectedPlan ? planStatusName(selectedPlan.status) : null;
  const hasDraft = !!selectedPlan?.draftVersion;
  // J-07: draft settings with no explicit value, named plainly before
  // publishing is attempted (server refusal remains the authority).
  const draftMissingNames = selectedPlan?.draftVersion
    ? missingEntitlementFeatures(
        selectedPlan.draftVersion.entitlements,
        features.data?.items ?? [],
      ).map((f) => f.name || featureLabel(f.key))
    : [];
  const pinnedByVersion = new Map(
    (pinnedCounts.data ?? []).map((c) => [c.planVersionId, c]),
  );
  const newestPublished = (versions.data ?? []).find((v) => planStatusName(v.status) === "Published");
  const liveFrom = newestPublished?.effectiveAtUtc ? new Date(newestPublished.effectiveAtUtc) : null;
  const notYetLive = !!liveFrom && liveFrom.getTime() > Date.now();

  return (
    <div className="space-y-4">
      <PageHeader icon={<Layers />}
        title="Plans"
        subtitle="The subscription plans shops can buy. A plan is the offer; each published version fixes its price and features until the next version. Changes are prepared as a draft version, then published."
        action={
          <Button className="w-full sm:w-auto" onClick={() => setWizard({ kind: "create" })}>
            <Plus className="h-4 w-4" aria-hidden /> New plan
          </Button>
        }
      />
      <p className="text-sm text-muted">
        A plan includes features from the catalogue.{" "}
        <Link to="/platform/plans?view=features" className="font-medium text-brand underline">
          Go to Features
        </Link>{" "}
        to see or create them — or create one from inside the plan designer, on the Features &amp;
        limits step, without losing your place.
      </p>
      <Feedback success={success} error={error} />

      {can(P.subscriptionsManage) ? <DefaultPlanCard /> : null}

      <CommissionRateCard
        scope={{ kind: "platform" }}
        title="Standard commission rate (all shops)"
        emptyText="Shops whose plan, shop and branch set no rate have nothing to fall back to — their completed orders wait in Money → Commission until a rate is set. A plan can set its own rate in the plan designer; a shop or branch rate is set on that shop's Subscription tab."
        canWrite={can(P.commissionManage)}
      />

      {plans.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : plans.isError ? (
        <ErrorState message="Plans could not be loaded." onRetry={() => void plans.refetch()} />
      ) : plansTotal === 0 && !debouncedSearch && !filteringByStatus ? (
        <EmptyState kind="first-run" title="No plans yet" body="Create the first subscription plan with the New plan button." />
      ) : (
        <>
          <div className="grid gap-2 sm:grid-cols-[1fr_220px]">
            <Field label="Search plans" htmlFor="plans-search">
              <span className="relative block">
                <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
                <Input id="plans-search" className="ps-9" placeholder="Search by name or code…" value={search} onChange={(e) => setSearch(e.target.value)} />
              </span>
            </Field>
            <Field label="Show" htmlFor="plans-filter">
              <Select id="plans-filter" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
                <option value="all">All plans</option>
                <option value="Published">Published</option>
                <option value="Draft">Draft</option>
                <option value="Inactive">Paused (inactive)</option>
                <option value="Archived">Archived</option>
              </Select>
            </Field>
          </div>
          {shownPlans.length === 0 ? (
            <EmptyState kind="filtered" title="No plans match" body="Clear the search and filter to see every plan." action={<Button variant="outline" onClick={() => { setSearch(""); setStatusFilter("all"); setPage(1); }}>Clear filters</Button>} />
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
            {shownPlans.map((p) => {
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
                    {defaultPlanId === p.id ? (
                      <Badge tone="success" className="ms-2">Default for new shops</Badge>
                    ) : null}
                    <span className="block text-xs text-muted">
                      {p.code} ·{" "}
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
                        {p.commissionRatePercent != null ? (
                          <span className="block text-xs text-muted">
                            Commission {formatRatePercent(p.commissionRatePercent)} on each completed order
                            {p.commissionRatePercent === 0 ? " (free on this plan)" : ""}
                          </span>
                        ) : null}
                        {p.draftVersion && p.draftVersion.commissionRatePercent !== p.commissionRatePercent ? (
                          <span className="block text-xs text-muted">
                            Draft commission:{" "}
                            {p.draftVersion.commissionRatePercent != null
                              ? formatRatePercent(p.draftVersion.commissionRatePercent)
                              : "no plan rate (standard rate applies)"}{" "}
                            — shops move to it only at renewal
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
                      onClick={() => { setSelected(selected === p.id ? "" : p.id); setPublishDate(""); setPublishRefusal(null); }}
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
          {filteringByStatus ? (
            <p className="text-sm text-muted" role="status">
              Showing {shownPlans.length} of {plansTotal} plan{plansTotal === 1 ? "" : "s"}
              {debouncedSearch ? ` matching “${debouncedSearch}”` : ""} — the filter checks every
              match, not just one page.
            </p>
          ) : (
            <Pager page={page} pageSize={PLANS_PAGE_SIZE} totalCount={plansTotal} onPage={setPage} noun="plans" />
          )}
        </>
      )}

      {selectedPlan ? (
        <SectionCard title={`Manage: ${selectedPlan.name}`}>
          <p className="mb-3 text-sm text-muted">
            {hasDraft
              ? `Draft version ${selectedPlan.draftVersion?.versionNumber} is being prepared and is not live yet. Publishing makes it a live version renewals move to — it does not by itself make it the default for new shops: new shops keep getting the version set in “Default plan for new shops” above until you change it there. Shops already subscribed keep their current features and limits and move to the new terms only at renewal. To change one shop now, set a custom override on that business's Subscription tab.`
              : selectedStatus === "Published" && notYetLive
                ? `Published, but not live yet — version ${newestPublished?.versionNumber} starts on ${formatDate(newestPublished?.effectiveAtUtc)}. Until then new shops cannot be given this version.`
                : selectedStatus === "Published"
                  ? "This plan is live. Published versions never change — start a new version to change price or features."
                  : selectedStatus === "Inactive"
                    ? "This plan is paused: new shops cannot be given it, but shops already on it keep it and renew normally. Publish a new version to offer it again."
                    : selectedStatus === "Archived"
                      ? "This plan is archived and cannot be given to new shops. It can be brought back: start a new version and publish it."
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
                    onClick={() => { setPublishRefusal(null); setPublishConfirmOpen(true); }}
                  >
                    <Rocket className="h-4 w-4" aria-hidden /> Publish draft
                  </Button>
                  <label className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    Go live on (optional)
                    <Input
                      type="date"
                      aria-label="Publish effective date"
                      className="w-full sm:w-auto"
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
                    body:
                      defaultPlanId === selectedPlan.id
                        ? "This is the default plan for new shops. Pausing it may be refused — if it is allowed, new shops cannot be given a plan until another default is set above. Shops already on it keep it and renew normally."
                        : "New shops will not be able to be given it. Shops already on it keep it and renew normally.",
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
                    body:
                      defaultPlanId === selectedPlan.id
                        ? "This is the default plan for new shops. Archiving it may be refused — set another default plan above first. Archiving is also refused while shops still have current subscriptions on this plan."
                        : "Archiving is refused while shops still have current subscriptions on this plan. An archived plan can be brought back later by publishing a new version.",
                    label: "Archive plan",
                    run: () => statusMut.mutate({ planId: selectedPlan.id, status: "Archived" }),
                  })
                }
              >
                <Archive className="h-4 w-4" aria-hidden /> Archive
              </Button>
            ) : null}
          </div>

          {hasDraft && draftMissingNames.length > 0 ? (
            <p className="mb-4 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="note">
              This draft has plan settings with no value yet: {draftMissingNames.join(", ")}.
              Publishing will be refused until each one is set (on, off, a number, or unlimited).
              Edit the draft and set every one, then publish.
            </p>
          ) : null}

          <h3 className="mb-2 text-sm font-semibold text-ink">Versions</h3>
          <p className="mb-2 text-sm text-muted">
            “Shops on this version” counts current subscriptions pinned to each published
            version. Publishing a new version does not move those shops — they move at renewal,
            or sooner only by a custom override on the business.
            {pinnedCounts.isError
              ? " The counts could not be loaded just now."
              : pinnedCounts.isLoading
                ? " Loading the counts…"
                : ""}
          </p>
          {versions.isLoading ? (
            <Skeleton className="h-16 w-full" />
          ) : versions.isError ? (
            <p className="text-sm text-muted">Versions could not be loaded.</p>
          ) : (versions.data ?? []).length === 0 ? (
            <EmptyState kind="waiting" title="No versions yet" body="Create a draft version above; published versions will be listed here." />
          ) : (
            <TableShell>
              <thead>
                <tr className="border-b border-line">
                  <th className={thCls}>Version</th><th className={thCls}>Features</th>
                  <th className={thCls}>Price</th>
                  <th className={thCls}>Trial / grace</th>
                  <th className={thCls}>Status</th>
                  <th className={thCls}>Live from</th>
                  <th className={thCls}>Shops on this version</th>
                </tr>
              </thead>
              <tbody>
                {(versions.data ?? []).flatMap((v) => [
                  <tr key={v.id} className="border-b border-line/60 last:border-0">
                    <td className={tdCls}>v{v.versionNumber}<span className="block text-xs text-muted">{v.name}</span></td>
                    <td className={tdCls}>
                      <button
                        type="button"
                        className="font-medium text-brand underline"
                        aria-expanded={expandedVersion === v.id}
                        onClick={() => setExpandedVersion(expandedVersion === v.id ? null : v.id)}
                      >
                        {(v.entitlements ?? []).filter(
                          (e) =>
                            e.unlimited ||
                            e.booleanValue === true ||
                            (e.numericValue != null && e.numericValue > 0),
                        ).length}{" "}
                        included — {expandedVersion === v.id ? "hide" : "see which"}
                      </button>
                    </td>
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
                    <td className={tdCls}>
                      {planStatusName(v.status) !== "Published" ? (
                        <span className="text-muted">—</span>
                      ) : pinnedCounts.isLoading ? (
                        <span className="text-muted">Loading…</span>
                      ) : pinnedCounts.isError ? (
                        <span className="text-muted">Could not load</span>
                      ) : (
                        <>
                          <span className="font-medium">
                            {pinnedByVersion.get(v.id)?.subscriptionCount ?? 0}
                          </span>
                          {pinnedByVersion.get(v.id)?.isCurrentEffective ? (
                            <span className="block text-xs text-muted">
                              Renewals use this version
                            </span>
                          ) : null}
                          {defaultVersionId === v.id ? (
                            <span className="block text-xs font-medium text-success">
                              Default for new shops
                            </span>
                          ) : null}
                        </>
                      )}
                    </td>
                  </tr>,
                  ...(expandedVersion === v.id
                    ? [
                        <tr key={`${v.id}-features`} className="border-b border-line/60 bg-brand-soft/30">
                          <td className={tdCls} colSpan={7}>
                            {(v.entitlements ?? []).length === 0 ? (
                              <span className="text-muted">This version includes no features.</span>
                            ) : (
                              <ul className="space-y-1">
                                {(v.entitlements ?? []).map((e) => (
                                  <li key={e.featureKey} className="text-sm">
                                    <span className="font-medium">
                                      {e.featureName || featureNameByKey.get(e.featureKey) || featureLabel(e.featureKey)}
                                    </span>{" "}
                                    <span className="font-mono text-xs text-muted">{e.featureKey}</span>
                                    {" — "}
                                    {e.unlimited
                                      ? "unlimited"
                                      : e.numericValue != null
                                        ? `up to ${e.numericValue}`
                                        : e.booleanValue
                                          ? "included"
                                          : "not included"}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </td>
                        </tr>,
                      ]
                    : []),
                ])}
              </tbody>
            </TableShell>
          )}
        </SectionCard>
      ) : null}

      {wizard ? (
        <PlanWizard
          key={wizard.kind === "create" ? "create" : `edit-${wizard.plan.id}-${wizard.plan.draftVersion?.id ?? ""}`}
          mode={wizard}
          features={features.data?.items ?? []}
          featuresLoading={features.isLoading}
          featuresError={features.isError}
          onRetryFeatures={() => void features.refetch()}
          onClose={() => setWizard(null)}
          onDone={done}
        />
      ) : null}

      <ConfirmDialog
        open={publishConfirmOpen && !!selectedPlan}
        title={publishDate ? `Publish from ${publishDate}?` : "Publish this plan now?"}
        body={
          publishDate
            ? "The draft is published but does not go live until that date, and publishing does not make it the default for new shops — new shops keep getting the version set above until you change it there. Shops already subscribed keep their current features and limits and pick up the new terms only at renewal after it goes live. To change one shop now, set a custom override on that business's Subscription tab."
            : "The draft becomes a live version straight away, but publishing does not make it the default for new shops — new shops keep getting the version set in “Default plan for new shops” above until you change it there. Shops already subscribed keep their current features and limits and pick up the new terms only at renewal — publishing does not change them today. To change one shop now, set a custom override on that business's Subscription tab."
        }
        confirmLabel={publishDate ? "Publish from that date" : "Publish now"}
        busy={publishMut.isPending}
        confirmDisabled={draftMissingNames.length > 0 || !!publishRefusal}
        onClose={() => { setPublishConfirmOpen(false); setPublishRefusal(null); }}
        onConfirm={() =>
          selectedPlan && publishMut.mutate({ planId: selectedPlan.id })
        }
      >
        <IncompletePublishNotice
          missingNames={draftMissingNames}
          refusal={publishRefusal}
        />
      </ConfirmDialog>
      <ConfirmDialog
        open={!!confirm}
        title={confirm?.title ?? ""}
        body={confirm?.body ?? ""}
        confirmLabel={confirm?.label ?? "Confirm"}
        busy={statusMut.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => confirm?.run()}
      />
    </div>
  );
}

export function PlanWizard({
  mode,
  features,
  featuresLoading,
  featuresError = false,
  onRetryFeatures,
  onClose,
  onDone,
  canCommission: canCommissionProp,
}: {
  mode: WizardMode;
  features: FeatureDto[];
  featuresLoading: boolean;
  featuresError?: boolean;
  onRetryFeatures?: () => void;
  onClose: () => void;
  onDone: (msg: string) => void;
  /** Test seam; normally read from the signed-in staff member's keys. */
  canCommission?: boolean;
}) {
  const { can } = usePlatformAccess();
  const canCommission = canCommissionProp ?? can(P.commissionManage);
  const isCreate = mode.kind === "create";
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<PlanForm>(() =>
    isCreate ? emptyPlanForm() : formFromPlan(mode.plan),
  );
  const [errors, setErrors] = useState<PlanFormErrors>({});
  const [publishNow, setPublishNow] = useState(isCreate);
  // J-07: on/off features always save an explicit on/off now, so
  // only numeric limits left empty can still be unset at publish
  // time — and publishing is blocked until each one is set.
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [dialogSuccess, setDialogSuccess] = useState<string | null>(null);
  const [newFeatureOpen, setNewFeatureOpen] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const activeFeatures = useMemo(() => features.filter((f) => f.active), [features]);
  const inactiveInDraft = useMemo(
    () => features.filter((f) => {
      const c = form.choices[f.key];
      return !f.active && !!c && (c.included || c.unlimited || !!c.limit.trim());
    }),
    [features, form.choices],
  );
  const deactivatedMandatory = useMemo(
    () => deactivatedMandatoryFeatures(features),
    [features],
  );
  // Legacy custom keys flagged Required: no plan can include them, so
  // they never join missingMandatory (that banner tells the admin to
  // include them — impossible here). They get their own banner naming
  // the actual fix, and Next stays tappable so validation can say the
  // same at the row instead of a disabled-button dead end (R2-FE-01).
  const mandatoryCustom = useMemo(
    () => mandatoryCustomFeatures(features),
    [features],
  );
  const missingMandatory = useMemo(
    () => missingMandatoryKeys(form, activeFeatures),
    [form, activeFeatures],
  );
  // The features step cannot be passed until the catalogue is known:
  // while it loads or fails, "no required features" would be a guess.
  const featuresBlocked = featuresLoading || featuresError;
  const step3Blocked = featuresBlocked || missingMandatory.length > 0;

  // Required on/off features are always included. Pre-check them whenever
  // the catalogue arrives (the wizard may open before it loads, or a
  // required feature may be created mid-plan) — including when editing a
  // draft that predates the requirement. The switch stays usable to turn
  // one on; it only refuses to turn a required feature off.
  useEffect(() => {
    const toSwitchOn = mandatoryFeatures(features).filter(
      (f) => featureTypeName(f.type) === "Boolean",
    );
    if (toSwitchOn.length === 0) return;
    setForm((f) => {
      const missing = toSwitchOn.filter((feat) => f.choices[feat.key]?.included !== true);
      if (missing.length === 0) return f;
      const choices = { ...f.choices };
      for (const feat of missing)
        choices[feat.key] = { included: true, limit: "", unlimited: false };
      return { ...f, choices };
    });
  }, [features]);

  // Dirty = anything typed differs from how the wizard opened.
  // Pre-checked required on/off features are not the owner's typing,
  // so they are left out of both sides of the comparison.
  const initialFormRef = useRef<PlanForm | null>(null);
  if (initialFormRef.current === null)
    initialFormRef.current = isCreate ? emptyPlanForm() : formFromPlan(mode.plan);
  const withoutPrechecked = (f: PlanForm): string => {
    const prechecked = new Set(
      mandatoryFeatures(features)
        .filter((feat) => featureTypeName(feat.type) === "Boolean")
        .map((feat) => feat.key),
    );
    return JSON.stringify({
      ...f,
      choices: Object.fromEntries(
        Object.entries(f.choices).filter(([k]) => !prechecked.has(k)),
      ),
    });
  };
  const dirty = withoutPrechecked(form) !== withoutPrechecked(initialFormRef.current);

  function requestClose() {
    // A nested dialog (new feature / discard confirm) owns Escape and the
    // backdrop while it is open; the wizard must not close underneath it.
    if (newFeatureOpen || confirmClose) return;
    if (dirty) setConfirmClose(true);
    else onClose();
  }

  const set = <K extends keyof PlanForm>(key: K, value: PlanForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
    setDialogError(null);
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
    setDialogError(null);
  };

  function stepErrors(s: number): PlanFormErrors {
    return s === 0
      ? validatePlanBasics(form)
      : s === 1
        ? validatePlanPricing(form)
        : s === 2
          ? validatePlanChoices(form, activeFeatures)
          : {};
  }

  function validateStep(s: number): boolean {
    if (s === 2 && featuresBlocked) return false;
    const errs = stepErrors(s);
    setErrors(errs);
    return !hasErrors(errs);
  }

  /** Step pills: go back freely; go forward only through valid steps. */
  function goToStep(target: number) {
    if (target === step) return;
    if (target < step) {
      setStep(target);
      return;
    }
    for (let s = step; s < target; s++) {
      if (!validateStep(s)) {
        setStep(s);
        return;
      }
    }
    setStep(target);
  }

  const [confirmCommission, setConfirmCommission] = useState(false);
  const commissionCheck = checkRateInput(form.commissionRatePercent);
  const storedCommission = isCreate
    ? ""
    : mode.plan.draftVersion?.commissionRatePercent != null
      ? String(mode.plan.draftVersion.commissionRatePercent)
      : "";
  // Unknown draft rate (no draft, or an older payload without the
  // field): update-draft omits it and the stored rate is kept, so the
  // field must be disabled with that explanation — typing here would
  // otherwise be silently dropped on save.
  const commissionKnown = isCreate || form.commissionRateKnown;
  const commissionChanged =
    commissionKnown &&
    form.commissionRatePercent.trim() !== storedCommission.trim() &&
    !(form.commissionRatePercent.trim() !== "" &&
      storedCommission.trim() !== "" &&
      Number(form.commissionRatePercent) === Number(storedCommission));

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
    onError: (err) =>
      setDialogError(
        commissionChanged ? commissionErrText(err) : errText(err),
      ),
  });
  const includedCount = activeFeatures.filter(
    (f) => f.isKnownKey !== false && choiceIncludes(f, form.choices[f.key]),
  ).length;
  // J-07: settings that would still have no value in the saved draft.
  const wizardMissingNames = missingEntitlementFeatures(
    // The exact list the save will send, so this can never drift.
    createPlanBody(form, activeFeatures).entitlements,
    activeFeatures,
  ).map((f) => f.name || featureLabel(f.key));

  return (
    <Dialog
      open
      wide
      onClose={requestClose}
      title={isCreate ? "New plan" : `Edit draft: ${mode.plan.name}`}
    >
      <Feedback success={dialogSuccess} error={dialogError} />
      <ol className="mb-4 flex flex-wrap gap-1" aria-label="Plan steps">
        {STEPS.map((label, i) => (
          <li key={label}>
            <button
              type="button"
              aria-current={i === step ? "step" : undefined}
              onClick={() => goToStep(i)}
              className={`inline-flex min-h-touch items-center gap-1 rounded-control px-2.5 py-1 text-xs font-medium ${
                i === step ? "bg-brand text-on-brand" : i < step ? "bg-success/10 text-success" : "bg-line/60 text-muted"
              }`}
            >
              {i < step ? <Check className="h-3 w-3" aria-hidden /> : null}
              {i + 1}. {label}
            </button>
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
              onChange={(e) => set("name", e.target.value)}
            />
          </Field>
          {/* Plan code is system-generated, never typed (owner directive
              2026-12-13): read-only display only, no editable textbox. */}
          <div className="mb-3 rounded-control border border-line px-3 py-2">
            <span className="block text-sm font-medium text-ink">Plan code</span>
            <span className="block text-sm text-muted">
              {isCreate
                ? "Generated when you save, from the plan name. It is permanent and cannot be changed later — renaming the plan will not change it."
                : `${form.code} — permanent, cannot be changed. Renaming the plan does not change it.`}
            </span>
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
          <div className="mb-1 flex items-center justify-between gap-3 rounded-control border border-line px-3 py-2">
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
                type="text"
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
                type="text"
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
          <Field
            label="Commission percent on each completed order"
            htmlFor="pw-commission"
            optional
            error={errors.commissionRatePercent}
            helper={
              !commissionKnown
                ? "The saved draft commission rate was not shown to this screen, so it cannot be changed here. Saving keeps it exactly as it is — it is not cleared or replaced — and you can still save the rest of the plan."
                : canCommission
                  ? "Type the percent itself: 3 means 3% (Rs 30 on a Rs 1,000 order). Leave empty if this plan sets no rate — the standard rate then applies. 0 means free on purpose for shops on this plan. Shops already on this plan keep their current rate and move to a new one only at renewal."
                  : "Changing the commission rate needs the commission permission (platform.commission.manage), which your role does not hold. The saved rate is shown and kept exactly as it is — you can still save the rest of the plan."
            }
          >
            <Input
              id="pw-commission"
              type="text" inputMode="decimal"
              min="0"
              max="100"
              step="0.0001"
              placeholder={commissionKnown ? "Empty = standard rate applies" : "Saved rate not shown — kept as it is"}
              disabled={!canCommission || !commissionKnown}
              value={form.commissionRatePercent}
              onChange={(e) => set("commissionRatePercent", e.target.value)}
            />
          </Field>
          {!commissionKnown ? (
            <p className="text-sm text-muted" role="status">
              Commission rate not shown: the draft rate on file stays exactly as it is when you
              save. This empty box does not mean “no plan rate”.
            </p>
          ) : commissionCheck.value != null && !commissionCheck.error ? (
            <p className="text-sm text-muted" role="status">
              {rateExample(commissionCheck.value)}.
              {commissionChanged && !isCreate
                ? " This changes the draft rate — shops already subscribed move to it only at renewal, not today."
                : ""}
            </p>
          ) : form.commissionRatePercent.trim() === "" ? (
            <p className="text-sm text-muted" role="status">
              No plan rate: the standard Dastarkhwan rate applies to shops on this plan (unless a
              shop or branch rate is set). Empty is not 0% — type 0 only for a free-commission plan.
            </p>
          ) : null}
          {commissionCheck.warning && canCommission && commissionKnown ? (
            <p className="rounded-control border border-warning/50 bg-warning/10 px-3 py-2 text-sm" role="alert">
              {commissionCheck.warning}
            </p>
          ) : null}
        </div>
      ) : null}

      {step === 2 ? (
        <div>
          {!isCreate ? (
            <p className="mb-3 rounded-control border border-warning/50 bg-warning/10 px-3 py-2 text-sm">
              You are editing a draft. Shops already on this plan keep their current features and
              limits — even after you publish, they move to these new terms only at renewal. If a
              shop needs a new limit today (for example employees per branch), set it under{" "}
              <strong>Custom feature overrides for this business</strong> on that business&apos;s
              Subscription tab instead.
            </p>
          ) : null}
          <p className="mb-3 text-sm text-muted">
            Switch on what this plan includes. For a limit, type the number — leave it empty if the
            plan does not include it. Only features marked “shown on pricing” appear on the public
            pricing page. Need a feature that is not here? Create it now and you will come straight
            back to this step — or see the whole catalogue on the{" "}
            <Link to="/platform/plans?view=features" className="font-medium text-brand underline">
              Features page
            </Link>
            .
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mb-3"
            onClick={() => setNewFeatureOpen(true)}
          >
            <Plus className="h-4 w-4" aria-hidden /> New feature
          </Button>
          {inactiveInDraft.length > 0 ? (
            <p role="alert" className="mb-3 rounded-control border border-warning/50 bg-warning/10 px-3 py-2 text-sm">
              This draft includes deactivated feature(s): {inactiveInDraft.map((f) => f.name || f.key).join(", ")}.
              Publishing is refused while a draft references a deactivated feature, and saving this draft removes
              them. Reactivate the feature on the Features page first if the plan should keep it.
            </p>
          ) : null}
          {deactivatedMandatory.length > 0 ? (
            <p role="alert" className="mb-3 rounded-control border border-warning/50 bg-warning/10 px-3 py-2 text-sm">
              Required feature(s) switched off in the catalogue:{" "}
              {deactivatedMandatory.map((f) => f.name || f.key).join(", ")}. A required feature
              cannot be included while it is off, so this plan cannot meet the requirement until it
              is switched back on on the Features page.
            </p>
          ) : null}
          {mandatoryCustom.length > 0 ? (
            <p role="alert" className="mb-3 rounded-control border border-warning/50 bg-warning/10 px-3 py-2 text-sm">
              Custom feature(s) still marked Required:{" "}
              {mandatoryCustom.map((f) => f.name || f.key).join(", ")}. The system does not read
              custom keys, so they cannot be put on this plan or any plan — entering a limit here
              cannot fix it. Switch off “Required in every plan” for{" "}
              {mandatoryCustom.length === 1 ? "it" : "them"} on the{" "}
              <Link to="/platform/plans?view=features" className="font-medium text-brand underline">
                Features page
              </Link>{" "}
              (or delete the feature), then come back. Until then this plan cannot be saved.
            </p>
          ) : null}
          {featuresLoading ? (
            <>
              <Skeleton className="h-20 w-full" />
              <p className="mt-2 text-sm text-muted" role="status">
                Loading features… You can continue once they are loaded, so required features are
                not missed.
              </p>
            </>
          ) : featuresError ? (
            <div role="alert" className="rounded-control border border-danger/50 bg-danger/5 px-3 py-2 text-sm">
              <p className="mb-2">
                Features could not be loaded, so this step cannot be checked — a required feature
                might be missing. Try again before continuing.
              </p>
              <Button type="button" size="sm" variant="outline" onClick={() => onRetryFeatures?.()}>
                Try loading features again
              </Button>
            </div>
          ) : activeFeatures.length === 0 ? (
            <EmptyState
              kind="first-run" title="No features in the catalogue yet"
              body={
                features.length === 0
                  ? "There are no features to include yet. Use New feature above to create the first one from the list of keys the system reads — for example Delivery ordering or Branches — then include it here. A plan saved with no features gives shops none of these abilities."
                  : "Every feature in the catalogue is switched off, so none can be included. Switch one back on on the Features page, or create a new feature above."
              }
            />
          ) : (
            <>
              {missingMandatory.length > 0 ? (
                <p role="alert" className="mb-3 rounded-control border border-danger/50 bg-danger/5 px-3 py-2 text-sm">
                  Required feature(s) not yet included:{" "}
                  {missingMandatory
                    .map((k) => activeFeatures.find((f) => f.key === k)?.name || k)
                    .join(", ")}
                  . Include them before continuing — a plan cannot be saved without them. For a
                  limit, enter 1 or more (0 gives shops none of it).
                </p>
              ) : null}
              <ul className="space-y-2">
                {activeFeatures.map((f) => {
                  const choice = form.choices[f.key] ?? { included: false, limit: "", unlimited: false };
                  const isBoolean = featureTypeName(f.type) === "Boolean";
                  const isMandatory = f.mandatory === true;
                  // Existing custom key: display-only (system does not read
                  // it) and cannot be put on a plan at all — the backend
                  // refuses the whole save (T6-02). Always read-only here;
                  // a mandatory custom key must have "Required" switched
                  // off in Features before this plan can publish.
                  const isCustom = f.isKnownKey === false;
                  const customReadOnly = isCustom;
                  const mandatoryZero =
                    isMandatory &&
                    !isCustom &&
                    !isBoolean &&
                    !choice.unlimited &&
                    choice.limit.trim() !== "" &&
                    Number(choice.limit) === 0;
                  return (
                    <li key={f.key} className="rounded-control border border-line px-3 py-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0">
                          <span className="block text-sm font-medium text-ink">
                            {f.name || featureLabel(f.key)}
                            <Badge tone="info" className="ms-2">
                              {featureKindLabel(featureTypeName(f.type))}
                            </Badge>
                            {isMandatory ? (
                              <Badge tone="brand" className="ms-2">Required</Badge>
                            ) : null}
                            {isCustom ? (
                              <Badge tone="warning" className="ms-2">
                                Custom key — display only
                              </Badge>
                            ) : null}
                          </span>
                          <span className="block break-all font-mono text-xs text-muted">{f.key}</span>
                          <span className="block text-xs text-muted">
                            {isCustom
                              ? "Not shown on pricing page (custom key)"
                              : f.publiclyDisplayed
                                ? "Shown on pricing page"
                                : "Not shown on pricing page"}
                            {f.description ? ` · ${f.description}` : ""}
                            {isMandatory && !isCustom && isBoolean ? " · Required — always included" : ""}
                            {isMandatory && !isCustom && !isBoolean ? " · Required — enter a limit of 1 or more, or unlimited" : ""}
                            {isCustom
                              ? " · The system does not read this key, so it cannot be put on a plan — it switches nothing on and limits nothing for shops."
                              : ""}
                            {isCustom && isMandatory
                              ? " It is still marked Required, which no plan can satisfy: switch off “Required in every plan” for it on the Features page (or delete it) before saving this plan."
                              : ""}
                          </span>
                        </span>
                        {isBoolean ? (
                          <Switch
                            checked={!isCustom && choice.included}
                            disabled={customReadOnly || (isMandatory && choice.included)}
                            onChange={(v) => {
                              // Required features can always be switched ON;
                              // they only refuse to be switched off.
                              if (isMandatory && !v) return;
                              setChoice(f.key, { included: v });
                            }}
                            label={!isCustom && choice.included ? "Included" : "Not included"}
                          />
                        ) : (
                          <span className="flex items-center gap-2">
                            {f.unlimitedAllowed ? (
                              <Switch
                                checked={!isCustom && choice.unlimited}
                                disabled={customReadOnly}
                                onChange={(v) => setChoice(f.key, { unlimited: v })}
                                label="Unlimited"
                              />
                            ) : null}
                            <Input
                              aria-label={`Limit for ${f.name || f.key}${f.unit ? ` (${f.unit})` : ""}`}
                              className="w-28"
                              type="number"
                              min={isMandatory ? "1" : "0"}
                              inputMode="decimal"
                              placeholder={f.unit ? `Max ${f.unit}` : "Max"}
                              disabled={choice.unlimited || customReadOnly}
                              value={isCustom ? "" : choice.limit}
                              onChange={(e) => setChoice(f.key, { limit: e.target.value })}
                            />
                          </span>
                        )}
                      </div>
                      {mandatoryZero ? (
                        <p className="mt-1 text-sm font-medium text-danger" role="alert">
                          A limit of 0 gives shops none of this, so this required feature does not
                          count as included. Enter 1 or more, or mark it unlimited.
                        </p>
                      ) : errors.choices?.[f.key] ? (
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
              [
                "Plan",
                isCreate
                  ? `${form.name.trim()} (code generated when you save)`
                  : `${form.name.trim()} (${form.code})`,
              ],
              ["Visibility", form.visibility === "Public" ? "Everyone can see it" : "Hidden — staff assign only"],
              ["Price", `${money(Number(form.monthlyPrice) || 0, form.currency)} / month (30 days) · ${money(Number(form.annualPrice) || 0, form.currency)} / year (365 days)`],
              ["Free trial", `${form.trialDays || 0} days`],
              ["Grace period", `${form.gracePeriodDays || 0} days`],
              [
                "Commission",
                !commissionKnown
                  ? "Saved draft rate not shown — kept exactly as it is on save"
                  : form.commissionRatePercent.trim()
                  ? `${formatRatePercent(Number(form.commissionRatePercent))} on each completed order${Number(form.commissionRatePercent) === 0 ? " (free on this plan)" : ""}${commissionChanged && !isCreate ? " — existing shops move to it only at renewal" : ""}`
                  : "No plan rate — the standard rate applies",
              ],
              ["Features included", `${includedCount} of ${activeFeatures.filter((f) => f.isKnownKey !== false).length}`],
              ["Required features included", `${mandatoryFeatures(activeFeatures).filter((f) => choiceIncludes(f, form.choices[f.key])).length} of ${mandatoryFeatures(activeFeatures).length}`],
              ["Recommended", form.recommended ? "Yes" : "No"],
            ].map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-3 border-b border-line/60 pb-1">
                <dt className="text-sm text-muted">{k}</dt>
                <dd className="text-end text-sm font-medium text-ink">{v}</dd>
              </div>
            ))}
          </dl>
          <div className="flex items-center justify-between gap-3 rounded-control border border-line px-3 py-2">
            <span className="text-sm">
              {publishNow ? (
                <>
                  <Eye className="me-1 inline h-4 w-4" aria-hidden /> Publish straight away — it becomes a live version today. New shops get it only if you set this version as the default above.
                </>
              ) : (
                <>
                  <EyeOff className="me-1 inline h-4 w-4" aria-hidden /> Save as draft only — publish later from Manage.
                </>
              )}
            </span>
            <Switch checked={publishNow} onChange={setPublishNow} label="Publish straight away" />
          </div>
          {publishNow ? (
            <IncompletePublishNotice missingNames={wizardMissingNames} />
          ) : wizardMissingNames.length > 0 ? (
            <p className="rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="note">
              This draft has plan settings with no value yet: {wizardMissingNames.join(", ")}.
              It can be saved as a draft, but publishing will be refused until each one is set.
            </p>
          ) : null}
          {!isCreate ? (
            <p className="text-sm text-muted">
              Either way, shops already on this plan keep their current features and limits until
              renewal. Publishing changes what renewals move to; it does not change the default
              version new shops are given — that is set separately above.
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
        <Button
          type="button"
          variant="outline"
          className={step === 0 ? "w-full sm:w-auto" : "w-11 shrink-0 px-0"}
          disabled={saveMut.isPending}
          aria-label={step === 0 ? undefined : "Back"}
          title={step === 0 ? undefined : "Back"}
          onClick={() => (step === 0 ? requestClose() : setStep(step - 1))}
        >
          {step === 0 ? "Cancel" : <ChevronLeft className="h-5 w-5" aria-hidden />}
        </Button>
        {step < STEPS.length - 1 ? (
          <Button
            type="button"
            className="w-full sm:w-auto"
            disabled={step === 2 && step3Blocked}
            title={
              step === 2 && featuresBlocked
                ? "Wait for features to load first"
                : step === 2 && missingMandatory.length > 0
                  ? "Include the required features first"
                  : undefined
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
            disabled={
              saveMut.isPending ||
              featuresBlocked ||
              (publishNow && wizardMissingNames.length > 0)
            }
            title={
              featuresBlocked
                ? "Wait for features to load first"
                : publishNow && wizardMissingNames.length > 0
                  ? "Set every missing plan setting first, or save as a draft only"
                  : undefined
            }
            onClick={() => {
              const ok = [validateStep(0), validateStep(1), validateStep(2)];
              const firstBad = ok.findIndex((v) => !v);
              if (firstBad !== -1) setStep(firstBad);
              else if (commissionChanged && commissionCheck.needsConfirm && !confirmCommission)
                setConfirmCommission(true);
              else saveMut.mutate();
            }}
          >
            {publishNow ? <Rocket className="h-4 w-4" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}
            {saveMut.isPending ? "Saving…" : publishNow ? "Save & publish" : "Save draft"}
          </Button>
        )}
      </div>

      {newFeatureOpen ? (
        <FeatureFormDialog
          existingFeatures={features}
          onClose={() => setNewFeatureOpen(false)}
          onSaved={(feature) => {
            setNewFeatureOpen(false);
            // Back to this step with the plan untouched; the refreshed
            // catalogue now lists the new feature. A required on/off
            // feature is switched on automatically (effect above, and
            // here too in case the list refresh lags).
            if (feature.mandatory === true && featureTypeName(feature.type) === "Boolean")
              setChoice(feature.key, { included: true });
            setDialogSuccess(
              `Feature "${feature.name}" created and added to the list below${
                feature.mandatory === true
                  ? featureTypeName(feature.type) === "Boolean"
                    ? " — it is required, so it is switched on for this plan"
                    : " — it is required, so enter its limit before continuing"
                  : ""
              }. Your plan details are unchanged.`,
            );
          }}
        />
      ) : null}
      <ConfirmDialog
        open={confirmCommission}
        title={`Set commission to ${formatRatePercent(commissionCheck.value)}?`}
        body={`${commissionCheck.warning ?? ""} ${commissionCheck.value != null ? rateExample(commissionCheck.value) + "." : ""} Shops already on this plan move to the new rate only at renewal.`}
        confirmLabel={`Yes, ${formatRatePercent(commissionCheck.value)}`}
        onClose={() => setConfirmCommission(false)}
        onConfirm={() => {
          setConfirmCommission(false);
          saveMut.mutate();
        }}
      />
      <ConfirmDialog
        open={confirmClose}
        title="Discard this plan?"
        body="You have typed plan details that are not saved yet. Closing now throws them away."
        confirmLabel="Discard plan details"
        destructive
        onClose={() => setConfirmClose(false)}
        onConfirm={() => {
          setConfirmClose(false);
          onClose();
        }}
      />
    </Dialog>
  );
}
