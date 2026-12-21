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
  Palette,
  Rows3,
  Save,
  Send,
  SlidersHorizontal,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, SkeletonPage, Switch } from "@/components/ui/misc";
import { ErrorState, PageHeader, SuccessNote, problemMessage } from "@/components/shared";
import { useUnsavedGuard } from "@/components/shared/unsavedGuard";
import { ApiProblem } from "@/lib/api/problem";
import { usePermissions } from "@/lib/auth/useSession";
import { storeApi } from "@/features/store-admin/api";
import { usePlanEntitlements } from "@/features/store-admin/planEntitlements";
import {
  getStorefrontConfig,
  isConcurrencyConflict,
  isNotEntitled,
  publishStorefront,
  saveStorefrontDraft,
  storefrontConfigSchema,
} from "./api";
import {
  DEFAULT_STOREFRONT_CONFIG,
  THEME_COLOR_NAMES,
  colorSwatch,
  moveSection,
  themeTokens,
  type StorefrontConfig,
  type ThemeColorName,
} from "./theme";
import { ThemePreview } from "./ThemePreview";
import { LOOK_PACKS, SECTION_LABELS, THEME_COLOR_LABELS, applyLookPack } from "./lookPacks";
import { getMenu } from "@/features/storefront/api";
import type { StoreTabPageProps } from "@/features/store-admin/storeTabs";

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
  // Real menu foods for the preview (public read; a hidden shop simply
  // previews without foods and says so — never sample items).
  const menuQuery = useQuery({
    queryKey: ["store", "preview-menu", storeQuery.data?.slug],
    queryFn: () => getMenu(storeQuery.data!.slug),
    enabled: !!storeQuery.data?.slug,
    retry: false,
  });

  const [draft, setDraft] = useState<StorefrontConfig | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [conflict, setConflict] = useState(false);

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

  const lookLocked = blocked || notInPlan;
  const canEdit = canManage && !lookLocked;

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
      if (isConcurrencyConflict(e)) {
        setConflict(true);
        return;
      }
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

  const expected = {
    updatedAtUtc: configQuery.data?.updatedAtUtc ?? null,
    concurrencyStamp: configQuery.data?.concurrencyStamp ?? null,
  };
  const saveDraft = () => {
    if (!validate()) return;
    void run(() => saveStorefrontDraft(draft, expected), "Draft saved. Customers still see the old look until you publish.");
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
        await saveStorefrontDraft(draft, expected);
      } catch (e) {
        if (isConcurrencyConflict(e)) setConflict(true);
        else if (isNotEntitled(e)) setBlocked(true);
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
      <p className="mb-4 text-sm text-muted">
        Cover picture:{" "}
        <strong className="text-ink">
          {storeQuery.data?.showCover !== false
            ? storeQuery.data?.coverUrl
              ? "showing at the top of your shop page"
              : "set to show, but no cover picture is saved yet"
            : "hidden from customers"}
        </strong>
        . The picture and its on/off switch are with your pictures in{" "}
        <Link className="font-semibold text-brand" to="/app/store?tab=details">
          Shop profile
        </Link>
        ; that switch saves straight away and is not part of your plan; colours and style below save as a draft until you publish.
      </p>
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      {conflict ? (
        <div className="mb-4 rounded-card border border-line bg-surface p-4" role="alert">
          <h2 className="mb-1 text-base font-semibold text-ink">Someone else saved a newer look</h2>
          <p className="mb-3 text-sm text-muted">
            Your changes here were not saved, so nothing was overwritten. Load the newest saved
            look, then make your changes again.
          </p>
          <Button
            size="lg"
            onClick={() => {
              void (async () => {
                const fresh = await configQuery.refetch();
                const next =
                  fresh.data?.draft ?? fresh.data?.published ?? { ...DEFAULT_STOREFRONT_CONFIG };
                setDraft({ ...next, sectionOrder: [...next.sectionOrder] });
                setConflict(false);
                setMsg("Newest saved look loaded.");
              })();
            }}
          >
            Load the newest saved look
          </Button>
        </div>
      ) : null}
      {lookLocked ? (
        <div className="mb-4 rounded-card border border-line bg-surface p-4" role="note">
          <h2 className="mb-1 flex items-center gap-2 text-base font-semibold text-ink">
            <Lock className="h-5 w-5 text-muted" aria-hidden /> Changing the look is not in your plan
          </h2>
          <p className="mb-3 text-sm text-muted">
            You can still see your current look below.{" "}
            {published
              ? "The look you published stays live for customers — it does not go back to the standard look."
              : "Customers see the standard look."}{" "}
            To change colours or style, choose a plan that includes shop look &amp; colours.
          </p>
          <Link to="/app/subscription">
            <Button size="lg">
              <CreditCard className="h-5 w-5" aria-hidden /> See plans
            </Button>
          </Link>
        </div>
      ) : null}
      {!canManage ? (
        <p className="mb-4 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          You can look at these settings, but only someone with permission to manage the shop can change them.
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          {/* 0 — Ready-made looks */}
          <section className="rounded-card border border-line bg-surface p-4" aria-label="Pick a ready-made look">
            <h2 className="mb-1 flex items-center gap-2 text-base font-semibold">
              <Palette className="h-5 w-5 text-brand" aria-hidden /> Pick a ready-made look
            </h2>
            <p className="mb-3 text-sm text-muted">
              Tap a picture to try the whole look at once. Nothing changes for customers until you publish. A ready-made look also turns About and opening hours back on and puts Menu before About — you can change those below after tapping.
            </p>
            {/* eslint-disable-next-line jsx-a11y/interactive-supports-focus -- radios inside are the focusable controls (roving tabindex) */}
            <div
              className="grid grid-cols-2 gap-3 sm:grid-cols-3"
              role="radiogroup"
              aria-label="Pick a ready-made look"
              onKeyDown={radioArrowKeys}
            >
              {LOOK_PACKS.map((look, i) => {
                const applied = applyLookPack(draft, look);
                const selected = sameConfig(applied, draft);
                const t = themeTokens(applied);
                return (
                  <button
                    key={look.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    tabIndex={selected || (i === 0 && !LOOK_PACKS.some((l) => sameConfig(applyLookPack(draft, l), draft))) ? 0 : -1}
                    disabled={!canEdit}
                    onClick={() => patch(applied)}
                    className={`min-h-touch rounded-card border-2 p-2 text-start disabled:opacity-60 lg:min-h-[38px] ${
                      selected ? "border-brand bg-brand-soft/50" : "border-line bg-surface"
                    }`}
                  >
                    <span className="mb-2 block overflow-hidden rounded-control border border-line" aria-hidden>
                      <span className="block h-[3px]" style={{ background: `linear-gradient(90deg, ${t.primary}, ${t.accent})` }} />
                      {applied.template === "modern" ? (
                        <span className="block px-2 py-2 text-[11px] font-bold text-white" style={{ backgroundColor: t.deep }}>
                          {storeQuery.data?.name ?? "Your shop"}
                        </span>
                      ) : (
                        <>
                          <span className="block h-4" style={{ backgroundColor: t.soft }} />
                          <span className="block px-2 py-1 text-center text-[11px] font-bold" style={{ color: t.deep }}>
                            {storeQuery.data?.name ?? "Your shop"}
                          </span>
                        </>
                      )}
                      <span className="block space-y-1 px-2 py-1.5">
                        <span className="flex items-center justify-between">
                          <span className="block h-1.5 w-1/2 rounded bg-line" />
                          <span className="rounded-control px-1.5 py-0.5 text-[9px] font-extrabold" style={{ backgroundColor: t.primary, color: t.primaryForeground }}>Add</span>
                        </span>
                        <span className="block h-1.5 w-2/3 rounded bg-line" />
                      </span>
                    </span>
                    <span className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                      {look.name}
                      {selected ? <CheckCircle2 className="h-4 w-4 text-brand" aria-hidden /> : null}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted">{look.blurb}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 1 — Template */}
          <section className="rounded-card border border-line bg-surface p-4" aria-label="Shop style">
            <h2 className="mb-1 flex items-center gap-2 text-base font-semibold">
              <LayoutTemplate className="h-5 w-5 text-brand" aria-hidden /> Shop style
            </h2>
            <p className="mb-3 text-sm text-muted">Pick the style you like. Tap one.</p>
            {/* eslint-disable-next-line jsx-a11y/interactive-supports-focus -- radios inside are focusable (roving tabindex) */}
            <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Shop style" onKeyDown={radioArrowKeys}>
              <TemplateCard
                tabIndex={draft.template === "classic" ? 0 : -1}
                selected={draft.template === "classic"}
                disabled={!canEdit}
                name="Classic"
                blurb="Cover photo strip on top, your shop name centred under it, menu in one column."
                tokens={themeTokens(draft)}
                modern={false}
                onSelect={() => patch({ template: "classic" })}
              />
              <TemplateCard
                tabIndex={draft.template === "modern" ? 0 : -1}
                selected={draft.template === "modern"}
                disabled={!canEdit}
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
              swatchRole="primary"
              legend="Main colour — headings and buttons"
              value={draft.primaryColor}
              disabled={!canEdit}
              onChange={(c) => patch({ primaryColor: c })}
            />
            <ColorPicker
              swatchRole="accent"
              legend="Highlight colour — the line at the very top, category marks and small badges"
              value={draft.accentColor}
              disabled={!canEdit}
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
                label="Show About — your shop story on the menu page"
                checked={draft.showAbout}
                disabled={!canEdit}
                onChange={(v) => patch({ showAbout: v })}
              />
              <SwitchRow
                icon={<Clock className="h-5 w-5 text-brand" aria-hidden />}
                label="Show Opening hours button and hours links"
                checked={draft.showHours}
                disabled={!canEdit}
                onChange={(v) => patch({ showHours: v })}
              />
              <p className="px-3 py-2 text-sm text-muted">
                Hiding Opening hours never hides whether you are open or closed — customers always
                see that. Customers choose a city and branch before browsing; branch choice always
                stays in the shop header.
              </p>
              {draft.showAbout && !(storeQuery.data?.descriptionFull?.trim() || storeQuery.data?.descriptionShort?.trim()) ? (
                <p className="px-3 py-2 text-sm font-medium text-warning" role="note">
                  About is on, but no shop story is written yet, so customers will not see it.{" "}
                  <Link className="font-semibold underline" to="/app/store?tab=details">Write it in Shop profile</Link>.
                </p>
              ) : null}
            </div>
          </section>

          {/* 4 — Section order */}
          <section className="rounded-card border border-line bg-surface p-4" aria-label="Order on the menu page">
            <h2 className="mb-1 flex items-center gap-2 text-base font-semibold">
              <Rows3 className="h-5 w-5 text-brand" aria-hidden /> Order on the menu page
            </h2>
            <p className="mb-3 text-sm text-muted">
              Choose whether customers see the menu or your About story first.
            </p>
            <ul className="space-y-2">
              {draft.sectionOrder.map((key, idx, visibleOrder) => (
                <li
                  key={key}
                  className="flex items-center justify-between gap-2 rounded-control border border-line px-3 py-1.5"
                >
                  <span className="text-base font-medium text-ink">{SECTION_LABELS[key]}</span>
                  <span className="flex gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      className="min-h-touch lg:min-h-[38px]"
                      disabled={!canEdit || idx === 0}
                      aria-label={`Move ${SECTION_LABELS[key]} up`}
                      onClick={() => {
                        patch({ sectionOrder: moveSection(visibleOrder, key, "up") });
                      }}
                    >
                      <ArrowUp className="h-4 w-4" aria-hidden /> Up
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="min-h-touch lg:min-h-[38px]"
                      disabled={!canEdit || idx === visibleOrder.length - 1}
                      aria-label={`Move ${SECTION_LABELS[key]} down`}
                      onClick={() => {
                        patch({ sectionOrder: moveSection(visibleOrder, key, "down") });
                      }}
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
              {configQuery.data?.publishedAtUtc
                ? ` Published ${new Date(configQuery.data.publishedAtUtc).toLocaleString()}.`
                : ""}
              {configQuery.data?.draftUpdatedAtUtc
                ? ` Draft last saved ${new Date(configQuery.data.draftUpdatedAtUtc).toLocaleString()}.`
                : ""}
              {configQuery.isFetching
                ? " Checking the latest saved look — Save and Publish wait a moment so nothing is overwritten."
                : ""}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="lg" disabled={!canEdit || busy || configQuery.isFetching} onClick={saveDraft}>
                <Save className="h-5 w-5" aria-hidden /> Save draft
              </Button>
              <Button size="lg" disabled={!canEdit || busy || configQuery.isFetching} onClick={publish}>
                <Send className="h-5 w-5" aria-hidden /> {busy ? "Please wait…" : "Publish — make it live"}
              </Button>
              {published && unpublished ? (
                <Button
                  variant="ghost"
                  size="lg"
                  disabled={!canEdit || busy}
                  onClick={() => {
                    const reverted = { ...published, sectionOrder: [...published.sectionOrder] };
                    setDraft(reverted);
                    setMsg("Back to the look customers see now. Tap Save draft to clear the saved draft, or Publish to keep it.");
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
          <ThemePreview
            config={draft}
            storeName={storeQuery.data?.name ?? "Your shop"}
            store={storeQuery.data ?? null}
            menuItems={
              menuQuery.data
                ? menuQuery.data.sections.flatMap((sec) =>
                    sec.items.map((item) => ({
                      name: item.name,
                      price: item.displayPrice ?? item.price ?? null,
                      imageUrl: item.imageUrl,
                    })),
                  )
                : null
            }
            menuNote={
              menuQuery.isError
                ? "Your menu could not be loaded for this preview — customers still see the published menu on your shop page."
                : menuQuery.isLoading
                  ? "Loading your real menu foods…"
                  : null
            }
          />
        </div>
      </div>
      {unsavedDialog}
    </div>
  );
}

/** Roving tabindex arrow-key movement for radio groups: arrows move
 *  focus and selection together, Home/End jump to the ends. */
function radioArrowKeys(e: React.KeyboardEvent<HTMLDivElement>) {
  if (!["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"].includes(e.key)) return;
  const radios = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not([disabled])')];
  const idx = radios.indexOf(document.activeElement as HTMLButtonElement);
  if (idx < 0 || radios.length === 0) return;
  e.preventDefault();
  const next =
    e.key === "Home" ? 0
    : e.key === "End" ? radios.length - 1
    : (idx + (e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1) + radios.length) % radios.length;
  radios[next]?.focus();
  radios[next]?.click();
}

function NotInPlan() {
  return (
    <div className="mx-auto max-w-md py-10 text-center">
      <Lock className="mx-auto mb-3 h-10 w-10 text-muted" aria-hidden />
      <h1 className="mb-2 text-xl font-semibold text-ink">This feature is not in your plan</h1>
      <p className="mb-5 text-base text-muted">
        Changing how your shop looks is part of a bigger plan. If you published a look before,
        it stays live for customers — it does not go back to the standard look.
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
  tabIndex,
  selected,
  disabled,
  name,
  blurb,
  tokens,
  modern,
  onSelect,
}: {
  tabIndex: number;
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
      tabIndex={tabIndex}
      disabled={disabled}
      onClick={onSelect}
      className={`min-h-touch lg:min-h-[38px] rounded-card border-2 p-3 text-start disabled:opacity-60 ${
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
  swatchRole,
  legend,
  value,
  disabled,
  onChange,
}: {
  swatchRole: "primary" | "accent";
  legend: string;
  value: ThemeColorName;
  disabled?: boolean;
  onChange: (c: ThemeColorName) => void;
}) {
  return (
    <fieldset className="mb-4">
      <legend className="mb-2 text-sm font-medium text-ink">{legend}</legend>
      {/* eslint-disable-next-line jsx-a11y/interactive-supports-focus -- radios inside are focusable (roving tabindex) */}
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={legend} onKeyDown={radioArrowKeys}>
        {THEME_COLOR_NAMES.map((name) => {
          const selected = value === name;
          return (
            <button
              key={name}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              disabled={disabled}
              onClick={() => onChange(name)}
              className={`flex min-h-touch lg:min-h-[38px] items-center gap-2 rounded-control border-2 py-1.5 pe-4 ps-1.5 disabled:opacity-60 ${
                selected ? "border-brand bg-brand-soft/50" : "border-line bg-surface"
              }`}
            >
              <span
                className="h-8 w-8 shrink-0 rounded-full border border-line"
                style={{ backgroundColor: colorSwatch(name, swatchRole) }}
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
