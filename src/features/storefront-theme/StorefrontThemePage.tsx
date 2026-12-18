import { useEffect, useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Clock,
  CreditCard,
  FileText,
  LayoutTemplate,
  Lock,
  MapPin,
  Palette,
  Rows3,
  Save,
  Send,
  SlidersHorizontal,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, SkeletonPage, Switch } from "@/components/ui/misc";
import { ErrorState, PageHeader, ScopeBanner, SuccessNote, problemMessage } from "@/components/shared";
import { useUnsavedGuard } from "@/components/shared/unsavedGuard";
import { ApiProblem } from "@/lib/api/problem";
import { usePermissions } from "@/lib/auth/useSession";
import { storeApi } from "@/features/store-admin/api";
import { usePlanEntitlements } from "@/features/store-admin/planEntitlements";
import {
  getStorefrontConfig,
  isNotEntitled,
  publishStorefront,
  saveStorefrontDraft,
  storefrontConfigSchema,
} from "./api";
import {
  DEFAULT_STOREFRONT_CONFIG,
  SECTION_LABELS,
  THEME_COLOR_LABELS,
  THEME_COLOR_NAMES,
  colorSwatch,
  moveSection,
  themeTokens,
  type StorefrontConfig,
  type ThemeColorName,
} from "./theme";
import { ThemePreview } from "./ThemePreview";
import type { StoreTabPageProps } from "@/features/store-admin/storeTabs";
import { ShowMeHow } from "@/features/tutorials/Tutorials";

const CONFIG_KEY = ["store", "storefront-config"] as const;

function sameConfig(a: StorefrontConfig | null, b: StorefrontConfig | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export default function StorefrontThemePage({ embedded = false, onDirtyChange }: StoreTabPageProps = {}) {
  const queryClient = useQueryClient();
  const { canTenant } = usePermissions();
  const canManage = canTenant(PERM.storeManage);
  const configQuery = useQuery({ queryKey: CONFIG_KEY, queryFn: getStorefrontConfig });
  const plan = usePlanEntitlements();
  // M8: writes 403 without storefront.customization - say so up front
  // (when the plan can be read) instead of after the owner edits and saves.
  const notInPlan = plan.known && !plan.has("storefront.customization");
  const storeQuery = useQuery({ queryKey: ["store"], queryFn: storeApi.getStore });

  const [draft, setDraft] = useState<StorefrontConfig | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);

  // Start editing from the saved draft, else what is live, else the default.
  useEffect(() => {
    if (configQuery.data && draft === null) {
      setDraft(
        configQuery.data.draft ?? configQuery.data.published ?? { ...DEFAULT_STOREFRONT_CONFIG },
      );
    }
  }, [configQuery.data, draft]);

  const publishedEarly = configQuery.data?.published ?? null;
  const unsavedEarly = draft !== null && !sameConfig(draft, configQuery.data?.draft ?? publishedEarly);
  const unsavedDialog = useUnsavedGuard(unsavedEarly && !busy, !embedded);
  useEffect(() => {
    onDirtyChange?.(unsavedEarly);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- report value only
  }, [unsavedEarly]);
  // Cover visibility is edited with the picture (Details & pictures) and
  // publishes this same resource; it is not editable here. When that
  // switch publishes, merge ONLY showCover from the fresh config into
  // this tab's draft — clean or dirty — so a later Save/Publish here
  // can never silently revert it, and unsaved look edits here are kept.
  // (No cover toggle = fresh showCover equals the draft's, a no-op.)
  useEffect(() => {
    if (!configQuery.data || draft === null) return;
    const fresh = configQuery.data.draft ?? configQuery.data.published;
    if (!fresh) return;
    if (!unsavedEarly) {
      if (!sameConfig(draft, fresh))
        setDraft({ ...fresh, sectionOrder: [...fresh.sectionOrder] });
    } else if (draft.showCover !== fresh.showCover) {
      setDraft((d) => (d ? { ...d, showCover: fresh.showCover } : d));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fresh-config sync only
  }, [configQuery.data]);

  if (configQuery.isLoading || draft === null) {
    if (configQuery.isError) {
      if (isNotEntitled(configQuery.error) || blocked) return <NotInPlan />;
      return (
        <ErrorState
          message={problemMessage(configQuery.error)}
          onRetry={() => void configQuery.refetch()}
        />
      );
    }
    return <SkeletonPage />;
  }

  if (blocked || notInPlan) return <NotInPlan />;

  const published = configQuery.data?.published ?? null;
  const unsaved = unsavedEarly;
  const unpublished = !sameConfig(draft, published);

  const patch = (p: Partial<StorefrontConfig>) => {
    setMsg(null);
    setErr(null);
    setDraft((d) => (d ? { ...d, ...p } : d));
  };

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setErr(null);
    setMsg(null);
    setBusy(true);
    try {
      await fn();
      setMsg(ok);
      await queryClient.invalidateQueries({ queryKey: CONFIG_KEY });
    } catch (e) {
      if (isNotEntitled(e)) {
        setBlocked(true);
        return;
      }
      setErr(
        e instanceof ApiProblem && e.isForbidden
          ? "You do not have permission to change the shop look."
          : problemMessage(e),
      );
    } finally {
      setBusy(false);
    }
  };

  const validate = (): boolean => {
    if (storefrontConfigSchema.safeParse(draft).success) return true;
    setErr("Some choices are not right. Please check them and try again.");
    return false;
  };

  const saveDraft = () => {
    if (!validate()) return;
    void run(() => saveStorefrontDraft(draft), "Draft saved. Customers still see the old look until you publish.");
  };

  const publish = () => {
    if (!validate()) return;
    // Save first, then publish — what the owner sees in the preview is
    // exactly what goes live. If publishing fails after the draft saved,
    // say the draft was kept (it was) instead of implying all was lost.
    void (async () => {
      setErr(null);
      setMsg(null);
      setBusy(true);
      try {
        await saveStorefrontDraft(draft);
      } catch (e) {
        if (isNotEntitled(e)) setBlocked(true);
        else setErr(problemMessage(e));
        setBusy(false);
        return;
      }
      try {
        await publishStorefront();
        setMsg("Published! Customers now see the new look.");
      } catch (e) {
        if (isNotEntitled(e)) setBlocked(true);
        else
          setErr(
            `Your draft was saved, but publishing did not work: ${problemMessage(e)} Press Publish again to make it live.`,
          );
      } finally {
        setBusy(false);
        await queryClient.invalidateQueries({ queryKey: CONFIG_KEY });
      }
    })();
  };

  return (
    <div>
      {embedded ? null : (
      <PageHeader
        title="Shop look & colours"
        subtitle="Change your shop colours and choose how your online shop looks to customers."
        action={
          published ? (
            <Badge tone="success">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Live now
            </Badge>
          ) : (
            <Badge tone="neutral">Standard look is live</Badge>
          )
        }
      />
      )}
      <ShowMeHow section="storefront-settings" />
      {embedded ? null : <ScopeBanner scope="shop" />}
      <p className="mb-4 text-sm text-muted">
        The cover picture and whether it shows are with your pictures in{" "}
        <Link className="font-semibold text-brand" to="/app/store?tab=details">
          Details &amp; pictures
        </Link>
        .
      </p>
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      {!canManage ? (
        <p className="mb-4 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          You can look at these settings, but only someone with permission to manage the shop can change them.
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          {/* 1 — Template */}
          <section className="rounded-card border border-line bg-surface p-4" aria-label="Shop style">
            <h2 className="mb-1 flex items-center gap-2 text-base font-semibold">
              <LayoutTemplate className="h-5 w-5 text-brand" aria-hidden /> Shop style
            </h2>
            <p className="mb-3 text-sm text-muted">Pick the style you like. Tap one.</p>
            <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Shop style">
              <TemplateCard
                selected={draft.template === "classic"}
                disabled={!canManage}
                name="Classic"
                blurb="Cover photo strip on top, your shop name centred under it, menu in one column."
                tokens={themeTokens(draft)}
                modern={false}
                onSelect={() => patch({ template: "classic" })}
              />
              <TemplateCard
                selected={draft.template === "modern"}
                disabled={!canManage}
                name="Modern"
                blurb="Your shop name in big letters over the cover photo; menu cards spread out on wide screens."
                tokens={themeTokens(draft)}
                modern
                onSelect={() => patch({ template: "modern" })}
              />
            </div>
          </section>

          {/* 2 — Colours */}
          <section className="rounded-card border border-line bg-surface p-4" aria-label="Colours">
            <h2 className="mb-1 flex items-center gap-2 text-base font-semibold">
              <Palette className="h-5 w-5 text-brand" aria-hidden /> Colours
            </h2>
            <p className="mb-3 text-sm text-muted">Tap a colour to try it. Watch the picture change.</p>
            <ColorPicker
              legend="Main colour — headings and buttons"
              value={draft.primaryColor}
              disabled={!canManage}
              onChange={(c) => patch({ primaryColor: c })}
            />
            <ColorPicker
              legend="Highlight colour — small touches: the line under the shop name, category marks and the item-count badge"
              value={draft.accentColor}
              disabled={!canManage}
              onChange={(c) => patch({ accentColor: c })}
            />
          </section>

          {/* 3 — Show / hide */}
          <section className="rounded-card border border-line bg-surface p-4" aria-label="What customers see">
            <h2 className="mb-3 flex items-center gap-2 text-base font-semibold">
              <SlidersHorizontal className="h-5 w-5 text-brand" aria-hidden /> What customers see
            </h2>
            <div>
              <SwitchRow
                icon={<FileText className="h-5 w-5 text-brand" aria-hidden />}
                label="About — the story of your shop"
                checked={draft.showAbout}
                disabled={!canManage}
                onChange={(v) => patch({ showAbout: v })}
              />
              <SwitchRow
                icon={<Clock className="h-5 w-5 text-brand" aria-hidden />}
                label="Opening hours timetable — customers still see open or closed, always"
                checked={draft.showHours}
                disabled={!canManage}
                onChange={(v) => patch({ showHours: v })}
              />
              <SwitchRow
                icon={<MapPin className="h-5 w-5 text-brand" aria-hidden />}
                label="Branch list section — customers can always pick their branch above the menu"
                checked={draft.showBranches}
                disabled={!canManage}
                onChange={(v) => patch({ showBranches: v })}
              />
            </div>
          </section>

          {/* 4 — Section order */}
          <section className="rounded-card border border-line bg-surface p-4" aria-label="Order of information cards">
            <h2 className="mb-1 flex items-center gap-2 text-base font-semibold">
              <Rows3 className="h-5 w-5 text-brand" aria-hidden /> Order of information cards
            </h2>
            <p className="mb-3 text-sm text-muted">
              The delivery/pickup choices always sit above the menu. Use the
              up and down arrows to order the information cards around the
              menu — cards above “Menu” in this list show before the food,
              cards below it show after.
            </p>
            <ul className="space-y-2">
              {draft.sectionOrder.map((key, idx) => (
                <li
                  key={key}
                  className="flex items-center justify-between gap-2 rounded-control border border-line px-3 py-1.5"
                >
                  <span className="text-base font-medium text-ink">{SECTION_LABELS[key]}</span>
                  <span className="flex gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      className="min-h-touch sm:min-h-[38px]"
                      disabled={!canManage || idx === 0}
                      aria-label={`Move ${SECTION_LABELS[key]} up`}
                      onClick={() => patch({ sectionOrder: moveSection(draft.sectionOrder, key, "up") })}
                    >
                      <ArrowUp className="h-4 w-4" aria-hidden /> Up
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="min-h-touch sm:min-h-[38px]"
                      disabled={!canManage || idx === draft.sectionOrder.length - 1}
                      aria-label={`Move ${SECTION_LABELS[key]} down`}
                      onClick={() => patch({ sectionOrder: moveSection(draft.sectionOrder, key, "down") })}
                    >
                      <ArrowDown className="h-4 w-4" aria-hidden /> Down
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          </section>

          {/* Actions */}
          <section className="rounded-card border border-line bg-surface p-4" aria-label="Save and publish">
            <p className="mb-3 text-sm text-muted" role="status">
              {published
                ? unpublished
                  ? "You have changes that customers cannot see yet. Publish to make them live."
                  : "Customers see exactly this look right now."
                : "Nothing published yet — customers see the standard look. Publish to use your look."}
              {unsaved && !unpublished ? " Your draft is not saved yet." : ""}
              {configQuery.isFetching
                ? " Checking the latest saved look — Save and Publish wait a moment so nothing is overwritten."
                : ""}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="lg" disabled={!canManage || busy || configQuery.isFetching} onClick={saveDraft}>
                <Save className="h-5 w-5" aria-hidden /> Save draft
              </Button>
              <Button size="lg" disabled={!canManage || busy || configQuery.isFetching} onClick={publish}>
                <Send className="h-5 w-5" aria-hidden /> {busy ? "Please wait…" : "Publish — make it live"}
              </Button>
              {published && unpublished ? (
                <Button
                  variant="ghost"
                  size="lg"
                  disabled={!canManage || busy}
                  onClick={() => {
                    setDraft({ ...published, sectionOrder: [...published.sectionOrder] });
                    setMsg("Back to the look customers see now. Save draft or publish to keep any new changes.");
                    setErr(null);
                  }}
                >
                  Undo my changes — back to live look
                </Button>
              ) : null}
            </div>
          </section>
        </div>

        {/* Live preview — sticky on desktop, stacked on mobile */}
        <div className="lg:sticky lg:top-5 lg:self-start">
          <ThemePreview config={draft} storeName={storeQuery.data?.name ?? "Your shop"} />
        </div>
      </div>
      {unsavedDialog}
    </div>
  );
}

function NotInPlan() {
  return (
    <div className="mx-auto max-w-md py-10 text-center">
      <Lock className="mx-auto mb-3 h-10 w-10 text-muted" aria-hidden />
      <h1 className="mb-2 text-xl font-semibold text-ink">This feature is not in your plan</h1>
      <p className="mb-5 text-base text-muted">
        Changing how your shop looks is part of a bigger plan. Your shop keeps its standard look —
        nothing is broken.
      </p>
      <Link to="/app/subscription">
        <Button size="lg">
          <CreditCard className="h-5 w-5" aria-hidden /> See plans
        </Button>
      </Link>
    </div>
  );
}

function TemplateCard({
  selected,
  disabled,
  name,
  blurb,
  tokens,
  modern,
  onSelect,
}: {
  selected: boolean;
  disabled?: boolean;
  name: string;
  blurb: string;
  tokens: ReturnType<typeof themeTokens>;
  modern: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onSelect}
      className={`min-h-touch sm:min-h-[38px] rounded-card border-2 p-3 text-start disabled:opacity-60 ${
        selected ? "border-brand bg-brand-soft/50" : "border-line bg-surface"
      }`}
    >
      <span className="mb-2 block overflow-hidden rounded-control border border-line" aria-hidden>
        {modern ? (
          <>
            <span className="block px-2 py-1.5 text-[11px] font-bold text-white" style={{ backgroundColor: tokens.primary }}>
              Your shop
            </span>
            <span className="block space-y-1 px-2 py-1.5">
              <span className="block h-1.5 w-3/4 rounded bg-line" />
              <span className="block h-1.5 w-1/2 rounded bg-line" />
            </span>
          </>
        ) : (
          <>
            <span className="block h-6" style={{ backgroundColor: tokens.soft }} />
            <span className="block px-2 py-1.5">
              <span className="block text-[11px] font-bold" style={{ color: tokens.deep }}>
                Your shop
              </span>
              <span className="mt-1 block h-1.5 w-1/2 rounded bg-line" />
            </span>
          </>
        )}
      </span>
      <span className="flex items-center gap-2 text-base font-semibold text-ink">
        {name}
        {selected ? <CheckCircle2 className="h-4 w-4 text-brand" aria-hidden /> : null}
      </span>
      <span className="mt-0.5 block text-sm text-muted">{blurb}</span>
    </button>
  );
}

function ColorPicker({
  legend,
  value,
  disabled,
  onChange,
}: {
  legend: string;
  value: ThemeColorName;
  disabled?: boolean;
  onChange: (c: ThemeColorName) => void;
}) {
  return (
    <fieldset className="mb-4">
      <legend className="mb-2 text-sm font-medium text-ink">{legend}</legend>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={legend}>
        {THEME_COLOR_NAMES.map((name) => {
          const selected = value === name;
          return (
            <button
              key={name}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={() => onChange(name)}
              className={`flex min-h-touch sm:min-h-[38px] items-center gap-2 rounded-control border-2 py-1.5 pe-4 ps-1.5 disabled:opacity-60 ${
                selected ? "border-brand bg-brand-soft/50" : "border-line bg-surface"
              }`}
            >
              <span
                className="h-8 w-8 shrink-0 rounded-full border border-line"
                style={{ backgroundColor: colorSwatch(name) }}
                aria-hidden
              />
              <span className="text-sm font-semibold text-ink">{THEME_COLOR_LABELS[name]}</span>
              {selected ? <CheckCircle2 className="h-4 w-4 text-brand" aria-hidden /> : null}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

function SwitchRow({
  icon,
  label,
  checked,
  disabled,
  onChange,
}: {
  icon: React.ReactNode;
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="shrink-0">{icon}</span>
      <div className="flex-1">
        <Switch checked={checked} onChange={onChange} label={label} disabled={disabled} />
      </div>
    </div>
  );
}
