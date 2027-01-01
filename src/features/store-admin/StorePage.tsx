import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MapPin, Store as StoreIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Switch, SkeletonPage } from "@/components/ui/misc";
import {
  ErrorState,
  ErrorSummary,
  Field,
  PageHeader,
  SaveStatus,
  SectionCard,
  SuccessNote,
  problemMessage,
} from "@/components/shared";
import { StickyActionBar, stickyActionBarContentClass } from "@/components/shared/guidance";
import { qk } from "@/lib/api/queryKeys";
import { usePermissions } from "@/lib/auth/useSession";
import { ImageUpload } from "@/features/media/ImageUpload";
import { useBusyGuard } from "@/features/catalog/catalogUi";
import { useUnsavedGuard } from "@/components/shared/unsavedGuard";
import { BUSINESS_TYPES, enumIndex } from "@/lib/enums";
import { enumName } from "@/lib/utils";
import { storeApi } from "./api";
import { CoverVisibility } from "./CoverVisibility";
import type { StoreTabPageProps } from "./storeTabs";
import {
  SOCIAL_FIELDS,
  announcementEndDate,
  announcementEndsAtUtc,
  announcementError,
  brandingUrlToSave,
  brandingUrlWillBeRefused,
  emailError,
  phoneError,
  socialUrlError,
  websiteError,
  whatsAppError,
} from "./validate";


const MapEditorDialog = lazy(() =>
  import("@/components/shared/map-editor/MapEditorDialog").then((m) => ({
    default: m.MapEditorDialog,
  })),
);

const BUSINESS_LABELS: Record<string, string> = {
  Restaurant: "Restaurant",
  Cafe: "Café",
  FastFood: "Fast food",
  Bakery: "Bakery",
  DessertShop: "Dessert shop",
  PizzaShop: "Pizza shop",
  CloudKitchen: "Cloud kitchen (delivery only)",
  TakeawayOutlet: "Takeaway shop",
  OtherFoodBusiness: "Other food business",
};

type Form = Record<string, string>;

/**
 * Shop profile: whole-shop identity, contacts and pictures. Tax &
 * charges, Shop link & sharing, Look & colours and Own web address
 * are their own destinations — one home per setting. Profile and
 * pictures are separate backend saves and are labelled as such.
 */
export default function StorePage({ embedded = false, onDirtyChange }: StoreTabPageProps = {}) {
  const queryClient = useQueryClient();
  const { canTenant } = usePermissions();
  const canManage = canTenant(PERM.storeManage);
  const { busy, guard } = useBusyGuard();
  const store = useQuery({ queryKey: qk.store, queryFn: storeApi.getStore });
  const [form, setForm] = useState<Form>({});
  const [profileBaseline, setProfileBaseline] = useState<string>("");
  const [pictureBaseline, setPictureBaseline] = useState<string>("");
  const [isPublic, setIsPublic] = useState(false);
  const [announcementEnabled, setAnnouncementEnabled] = useState(false);
  const [businessType, setBusinessType] = useState<string>("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  const [picturesSaved, setPicturesSaved] = useState(false);
  const [showCover, setShowCover] = useState(true);
  // Branding saves are SERIALIZED through one queue with the latest
  // logo+cover+showCover state: logo and cover uploads finishing
  // together (or the cover switch during a picture save) previously
  // raced full-replace PUTs built from stale form/query values, and
  // the slower save reverted the newer picture/switch.
  const brandingLatest = useRef<{ logoUrl: string; coverUrl: string; showCover: boolean }>(
    { logoUrl: "", coverUrl: "", showCover: true });
  // Last state the server CONFIRMED. A failed save rolls its fields
  // back to this (never to an unsaved predecessor), so a later
  // toggle/picture save cannot silently carry a change the owner
  // was told did not save. The form keeps the failed picture, so
  // the retry button re-sends exactly what the owner sees.
  const brandingSaved = useRef<{ logoUrl: string; coverUrl: string; showCover: boolean }>(
    { logoUrl: "", coverUrl: "", showCover: true });
  // Which enqueue last touched each field: rollback only reverts a
  // field no newer change has superseded.
  const brandingFieldSeq = useRef<Record<string, number>>({});
  const brandingQueue = useRef<Promise<void>>(Promise.resolve());
  const brandingSeq = useRef(0);
  const [brandingBusyCount, setBrandingBusyCount] = useState(0);
  const brandingBusy = brandingBusyCount > 0;
  const initializedFor = useRef<string | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  // Typed-but-not-used logo/cover image links: not part of the saved
  // pictures until "Use this image" copies them in. While one is
  // pending, saving/leaving is blocked plainly instead of silently
  // keeping the old picture.
  const [logoLinkPending, setLogoLinkPending] = useState(false);
  const [coverLinkPending, setCoverLinkPending] = useState(false);
  const pictureLinkPending = logoLinkPending || coverLinkPending;
  // Other-picture autosave while a link is pending is QUEUED, never
  // sent and never lost: sending it would save the old picture on
  // the pending side as if the pasted link did not matter, and
  // dropping it would lose an upload the owner already finished.
  // The queued patch merges per picture (a later logo change cannot
  // overwrite a queued cover with its stale value) and flushes the
  // moment no link is pending — used or cleared.
  const logoLinkPendingRef = useRef(false);
  const coverLinkPendingRef = useRef(false);
  const queuedPicturesRef = useRef<Partial<{ logoUrl: string; coverUrl: string }> | null>(null);
  const [picturesWaitingForLink, setPicturesWaitingForLink] = useState(false);
  const enqueueBrandingRef = useRef<
    ((patch: Partial<{ logoUrl: string; coverUrl: string; showCover: boolean }>) => Promise<void>) | null
  >(null);
  const handlePictureLinkPending = (which: "logo" | "cover") => (pending: boolean) => {
    if (which === "logo") { logoLinkPendingRef.current = pending; setLogoLinkPending(pending); }
    else { coverLinkPendingRef.current = pending; setCoverLinkPending(pending); }
    if (!logoLinkPendingRef.current && !coverLinkPendingRef.current
      && queuedPicturesRef.current) {
      const queued = queuedPicturesRef.current;
      queuedPicturesRef.current = null;
      setPicturesWaitingForLink(false);
      void enqueueBrandingRef.current?.(queued).catch(() => undefined);
    }
  };

  const profileSnapshot = (f: Form, pub: boolean, type: string, annOn = announcementEnabled) =>
    JSON.stringify({ name: f.name, descriptionShort: f.descriptionShort, descriptionFull: f.descriptionFull, phone: f.phone, whatsAppNumber: f.whatsAppNumber, email: f.email, websiteUrl: f.websiteUrl, facebookUrl: f.facebookUrl, instagramUrl: f.instagramUrl, tiktokUrl: f.tiktokUrl, youtubeUrl: f.youtubeUrl, announcementText: f.announcementText, announcementDate: f.announcementDate, annOn, pub, type });
  const pictureSnapshot = (f: Form) => JSON.stringify({ logoUrl: f.logoUrl ?? "", coverUrl: f.coverUrl ?? "" });
  const profileDirty = profileBaseline !== "" && profileSnapshot(form, isPublic, businessType) !== profileBaseline;
  const pictureDirty = pictureBaseline !== "" && pictureSnapshot(form) !== pictureBaseline;
  const dirty = profileDirty || pictureDirty || pictureLinkPending;
  // A picture auto-save in flight is not an unsaved edit to warn
  // about; a failed one (dirty again, queue idle) still warns.
  const unsavedDialog = useUnsavedGuard(
    (profileDirty || pictureLinkPending || (pictureDirty && !brandingBusy)) && !busy, !embedded);
  useEffect(() => {
    onDirtyChange?.(dirty);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- report value only
  }, [dirty]);

  useEffect(() => {
    if (!store.data) return;
    // Baseline init (A-02): a refetch must never overwrite unsaved edits.
    if (initializedFor.current === store.data.id && dirty) return;
    const s = store.data;
    const next: Form = {
      name: s.name ?? "",
      descriptionShort: s.descriptionShort ?? "",
      descriptionFull: s.descriptionFull ?? "",
      phone: s.phone ?? "",
      whatsAppNumber: s.whatsAppNumber ?? "",
      email: s.email ?? "",
      websiteUrl: s.websiteUrl ?? "",
      facebookUrl: s.facebookUrl ?? "",
      instagramUrl: s.instagramUrl ?? "",
      tiktokUrl: s.tiktokUrl ?? "",
      youtubeUrl: s.youtubeUrl ?? "",
      announcementText: s.announcementText ?? "",
      announcementDate: announcementEndDate(s.announcementEndsAtUtc),
      logoUrl: s.logoUrl ?? "",
      coverUrl: s.coverUrl ?? "",
    };
    const type = s.businessType == null ? "" : enumName(s.businessType, BUSINESS_TYPES);
    setForm(next);
    setShowCover(s.showCover !== false);
    brandingLatest.current = {
      logoUrl: next.logoUrl ?? "", coverUrl: next.coverUrl ?? "",
      showCover: s.showCover !== false,
    };
    brandingSaved.current = { ...brandingLatest.current };
    setAnnouncementEnabled(!!s.announcementEnabled);
    setIsPublic(!!s.isPublic);
    setBusinessType(type);
    setProfileBaseline(profileSnapshot(next, !!s.isPublic, type, !!s.announcementEnabled));
    setPictureBaseline(pictureSnapshot(next));
    initializedFor.current = s.id;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.data]);

  if (store.isLoading) return <SkeletonPage />;
  if (store.isError || !store.data)
    return <ErrorState message={problemMessage(store.error)} onRetry={() => void store.refetch()} />;

  const s = store.data;
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  // H1: each section clears only its own baseline — saving pictures must
  // never mark unsaved shop-detail edits as saved (or vice versa).
  const run = (fn: () => Promise<unknown>, ok: string, section: "profile" | "pictures") =>
    guard(async () => {
      setErr(null);
      setMsg(null);
      try {
        await fn();
        setMsg(ok);
        if (section === "profile") setProfileBaseline(profileSnapshot(form, isPublic, businessType));
        else { setPictureBaseline(pictureSnapshot(form)); setPicturesSaved(true); }
        await queryClient.invalidateQueries({ queryKey: qk.store });
      } catch (e) {
        setErr(e instanceof Error && !(e as { code?: unknown }).code ? e.message : problemMessage(e));
      }
    });

  // One picture save model (UX-027): pictures save the moment they are
  // chosen/removed/linked (owner report 2026-12-15: a separate Save step
  // was easy to miss). No Save button — only a labelled retry appears
  // if an auto-save fails and the change is still unsaved.
  const enqueueBranding = (patch: Partial<{ logoUrl: string; coverUrl: string; showCover: boolean }>) => {
    const candidate = { ...brandingLatest.current, ...patch };
    // A NEW refused picture never enters the queue state: it used
    // to poison brandingLatest, so every later toggle save failed
    // on the same refused logo. An unchanged already-saved value
    // (legacy link) is grandfathered by the server and must not
    // block the cover switch either.
    if ((brandingUrlWillBeRefused(candidate.logoUrl)
        && candidate.logoUrl !== brandingSaved.current.logoUrl)
      || (brandingUrlWillBeRefused(candidate.coverUrl)
        && candidate.coverUrl !== brandingSaved.current.coverUrl)) {
      setErr("That picture cannot be saved. Please choose the picture from your phone or computer instead.");
      return Promise.reject(new Error("branding refused"));
    }
    brandingLatest.current = candidate;
    const seq = ++brandingSeq.current;
    for (const field of Object.keys(patch)) brandingFieldSeq.current[field] = seq;
    setBrandingBusyCount((n) => n + 1);
    const job = brandingQueue.current.then(async () => {
      // Send the LATEST state at run time, not the state when this
      // change was queued: a queued older save can then never revert
      // a newer logo/cover/switch that landed while it waited.
      const latest = brandingLatest.current;
      setErr(null);
      setMsg(null);
      await storeApi.updateBranding({
        logoUrl: brandingUrlToSave(latest.logoUrl),
        coverUrl: brandingUrlToSave(latest.coverUrl),
        showCover: latest.showCover,
      });
      brandingSaved.current = { ...latest };
      if (seq === brandingSeq.current) {
        setPictureBaseline(pictureSnapshot({ logoUrl: latest.logoUrl, coverUrl: latest.coverUrl }));
        setPicturesSaved(true);
        setMsg(
          s.isPublic && (s.status === 1 || s.status === "Active")
            ? "Pictures saved. Your logo shows on your shop page now; the cover shows if its switch below is on."
            : "Pictures saved. Customers will see them when your shop is open and set to \u201cCustomers can see my shop online\u201d.",
        );
      }
      await queryClient.invalidateQueries({ queryKey: qk.store });
    });
    // The queue itself never rejects (one failed save must not block
    // the next); the caller still sees its own job's outcome. A
    // failed save rolls back EVERY field it introduced (logo, cover
    // and switch alike) to the last server-confirmed state BEFORE
    // the next queued job runs, unless a newer change superseded
    // that field — so a later save can never silently persist a
    // picture/switch the owner was told did not save.
    brandingQueue.current = job.catch(() => {
      const rolled = { ...brandingLatest.current };
      let changed = false;
      for (const field of Object.keys(patch) as (keyof typeof patch)[]) {
        if (brandingFieldSeq.current[field] === seq) {
          (rolled as Record<string, unknown>)[field] = brandingSaved.current[field];
          changed = true;
        }
      }
      if (changed) brandingLatest.current = rolled;
    });
    void job.catch(() => undefined).finally(() =>
      setBrandingBusyCount((n) => Math.max(0, n - 1)));
    return job.catch((e: unknown) => {
      if (seq === brandingSeq.current)
        setErr(e instanceof Error && !(e as { code?: unknown }).code ? e.message : problemMessage(e));
      throw e;
    });
  };

  const savePictures = (patch: Partial<{ logoUrl: string; coverUrl: string }>) => {
    if (!canManage) return;
    enqueueBrandingRef.current = enqueueBranding;
    if (logoLinkPendingRef.current || coverLinkPendingRef.current) {
      queuedPicturesRef.current = { ...queuedPicturesRef.current, ...patch };
      setPicturesWaitingForLink(true);
      return;
    }
    void enqueueBranding(patch).catch(() => undefined);
  };

  const validateProfile = (): boolean => {
    const errors: Record<string, string> = {};
    if (!form.name?.trim()) errors.name = "Please write your shop name.";
    else if (form.name.trim().length > 160) errors.name = "The shop name is too long — at most 160 letters.";
    if ((form.descriptionShort ?? "").trim().length > 300)
      errors.descriptionShort = "The short description is too long — at most 300 letters.";
    if ((form.descriptionFull ?? "").trim().length > 2000)
      errors.descriptionFull = "The full description is too long — at most 2000 letters.";
    const phone = phoneError("phone number", form.phone ?? "");
    if (phone) errors.phone = phone;
    const wa = whatsAppError("WhatsApp number", form.whatsAppNumber ?? "");
    if (wa) errors.whatsAppNumber = wa;
    const email = emailError(form.email ?? "");
    if (email) errors.email = email;
    const web = websiteError(form.websiteUrl ?? "");
    if (web) errors.websiteUrl = web;
    for (const field of SOCIAL_FIELDS) {
      const problem = socialUrlError(field.key, form[field.key] ?? "");
      if (problem) errors[field.key] = problem;
    }
    const ann = announcementError(form.announcementText ?? "", announcementEnabled);
    if (ann) errors.announcementText = ann;
    setFieldErr(errors);
    // ErrorSummary (rendered above the form) takes focus and links
    // to each field with identical wording.
    return Object.keys(errors).length === 0;
  };

  return (
    // Bottom padding while the sticky save bar can show, so the last
    // cards scroll clear of it instead of ending underneath it.
    <div className={canManage ? stickyActionBarContentClass : undefined}>
      {embedded ? null : (
        <>
          <PageHeader
            title="Shop profile"
            scope="Whole shop"
            subtitle="Shop name, contacts, location and pictures — whole shop."
          />
        </>
      )}
      {msg ? (
        <div className="mb-4">
          <SuccessNote>{msg}</SuccessNote>
        </div>
      ) : null}
      {err ? (
        <div className="mb-4">
          <ErrorState message={err} />
        </div>
      ) : null}
      <ErrorSummary errors={Object.entries(fieldErr).map(([fieldId, message]) => ({ fieldId, message }))} />
      {profileDirty ? (
        <div className="mb-3">
          <SaveStatus state={busy ? "saving" : "unsaved"} what="Shop profile" />
        </div>
      ) : null}

      <SectionCard title="Shop profile" icon={<StoreIcon className="h-5 w-5 text-brand" aria-hidden />} action={<span className="text-xs font-semibold text-muted">Saves with button below</span>}>
        <div className="space-y-4">
        <div>
        <h3 className="mb-2 text-sm font-bold uppercase tracking-wide text-muted">Business identity</h3>
        <Field label="Shop name" htmlFor="name" error={fieldErr.name}>
          <Input id="name" value={form.name ?? ""} onChange={set("name")} disabled={!canManage} />
        </Field>
        <Field
          label="Kind of business"
          htmlFor="businessType"
          optional
          helper="You can leave this blank."
          error={fieldErr.businessType}
        >
          <Select
            id="businessType"
            value={businessType}
            onChange={(e) => setBusinessType(e.target.value)}
            disabled={!canManage}
          >
            <option value="">Choose…</option>
            {BUSINESS_TYPES.map((b) => (
              <option key={b} value={b}>
                {BUSINESS_LABELS[b]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Short description" htmlFor="descriptionShort" optional helper="One line customers see first." error={fieldErr.descriptionShort}>
          <Input id="descriptionShort" value={form.descriptionShort ?? ""} onChange={set("descriptionShort")} disabled={!canManage} />
        </Field>
        <Field label="Full description" htmlFor="descriptionFull" optional helper="More about your shop, shown on your shop page." error={fieldErr.descriptionFull}>
          <Textarea id="descriptionFull" value={form.descriptionFull ?? ""} onChange={set("descriptionFull")} disabled={!canManage} />
        </Field>
        </div>
        <div className="border-t border-line pt-3">
        <h3 className="mb-1 text-sm font-bold uppercase tracking-wide text-muted">
          Customer contact
        </h3>
        <p className="mb-3 text-sm text-muted">
          Set shop contacts here. Set branch phones and hours under Branches.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Phone number customers call" htmlFor="phone" optional helper="Shown to customers. Like 0300 1234567." error={fieldErr.phone}>
            <Input id="phone" type="tel" inputMode="tel" placeholder="e.g. 0300 1234567" value={form.phone ?? ""} onChange={set("phone")} disabled={!canManage} />
          </Field>
          <Field
            label="WhatsApp number"
            htmlFor="whatsAppNumber"
            optional
            helper="Example: 0300 1234567. Customers send orders here on WhatsApp."
            error={fieldErr.whatsAppNumber}
          >
            <Input id="whatsAppNumber" type="tel" inputMode="tel" value={form.whatsAppNumber ?? ""} onChange={set("whatsAppNumber")} disabled={!canManage} />
          </Field>
          <Field label="Email customers can use" htmlFor="email" optional helper="Shown on Contact and at the bottom of your shop page." error={fieldErr.email}>
            <Input id="email" type="email" inputMode="email" value={form.email ?? ""} onChange={set("email")} disabled={!canManage} />
          </Field>
          <Field label="Website" htmlFor="websiteUrl" optional helper="A full secure link starting with https://" error={fieldErr.websiteUrl}>
            <Input id="websiteUrl" type="url" value={form.websiteUrl ?? ""} onChange={set("websiteUrl")} disabled={!canManage} />
          </Field>
        </div>
        </div>
        <div className="border-t border-line pt-3">
        <h3 className="mb-1 text-sm font-bold uppercase tracking-wide text-muted">
          Your social links
        </h3>
        <p className="mb-3 text-sm text-muted">
          Leave blank to hide a link. Links appear on Contact and at the bottom of your shop page.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          {SOCIAL_FIELDS.map((field) => (
            <Field key={field.key} label={field.label} htmlFor={field.key} optional helper="Paste the full link, starting with https://" error={fieldErr[field.key]}>
              <Input id={field.key} type="url" inputMode="url" value={form[field.key] ?? ""} onChange={set(field.key)} disabled={!canManage} />
            </Field>
          ))}
        </div>
        </div>
        <div className="border-t border-line pt-3">
        <h3 className="mb-1 text-sm font-bold uppercase tracking-wide text-muted">
          Message for customers
        </h3>
        <p className="mb-3 text-sm text-muted">
          Add a short note, such as “Closed on Friday”. This does not change your opening status.
        </p>
        <Field
          label="Message"
          htmlFor="announcementText"
          optional
          helper={`${(form.announcementText ?? "").trim().length} of 80 letters`}
          error={fieldErr.announcementText}
        >
          <Input id="announcementText" maxLength={80} value={form.announcementText ?? ""} onChange={set("announcementText")} disabled={!canManage} />
        </Field>
        <Switch checked={announcementEnabled} onChange={setAnnouncementEnabled} disabled={!canManage} label="Show this message" layout="label-track-word" wordAfter={announcementEnabled ? "On" : "Off"} />
        {announcementEnabled &&
        announcementEndsAtUtc(form.announcementDate ?? "") !== null &&
        Date.parse(announcementEndsAtUtc(form.announcementDate ?? "")!) <= Date.now() ? (
          <p className="text-sm font-medium text-warning" role="status">
            This message has stopped showing — its stop date has passed, so customers do not
            see it now. Choose a future stop date below to show it again, clear the date to
            keep showing it, or turn “Show this message” off.
          </p>
        ) : null}
        <Field
          label="Stop showing on"
          htmlFor="announcementDate"
          optional
          helper="Leave empty to keep showing it until you turn it off."
          error={fieldErr.announcementDate}
        >
          <Input id="announcementDate" type="date" value={form.announcementDate ?? ""} onChange={set("announcementDate")} disabled={!canManage} />
        </Field>
        </div>
        <div className="border-t border-line pt-3">
        <h3 className="mb-1 text-sm font-bold uppercase tracking-wide text-muted">
          Online visibility
        </h3>
        <Switch checked={isPublic} onChange={setIsPublic} disabled={!canManage} label="Customers can see my shop online" layout="label-track-word" wordAfter={isPublic ? "On" : "Off"} />
        <p className="mt-1 text-sm text-muted" role="status">
          {isPublic
            ? "On: customers can see your shop online when it is open (after you save)."
            : "Off: customers cannot see or order from your shop online, even when it is open (after you save)."}
        </p>
        <p className="mb-1 mt-2 text-sm text-muted">
          Money is in {s.defaultCurrency ?? "your shop currency"} · Language: English
          {s.defaultLocale ? ` (${s.defaultLocale})` : ""}. Your web address is{" "}
          <bdi className="font-semibold text-ink">/s/{s.slug}</bdi> — change it under{" "}
          <Link className="font-semibold text-brand" to="/app/store?tab=online">
            Shop link &amp; sharing
          </Link>
          .
        </p>
        </div>
        </div>
        {canManage ? (
          <StickyActionBar
            label="Save Shop profile"
            inset="card"
            className="mt-3"
            // Saved is announced once by the SuccessNote at the top; a
            // permanent "saved" here duplicated it (and showed before
            // any save). Only unsaved/saving live in the sticky bar.
            status={
              busy || profileDirty ? (
                <SaveStatus state={busy ? "saving" : "unsaved"} what="Shop profile" />
              ) : undefined
            }
          >
          <Button
            className="flex-1 sm:flex-none"
            disabled={busy || !profileDirty || pictureLinkPending}
            onClick={() => {
              if (!validateProfile()) return;
              void run(
                () =>
                  storeApi.updateProfile({
                    name: form.name,
                    descriptionShort: form.descriptionShort || null,
                    descriptionFull: form.descriptionFull || null,
                    phone: form.phone || null,
                    whatsAppNumber: form.whatsAppNumber || null,
                    email: form.email || null,
                    websiteUrl: form.websiteUrl || null,
                    facebookUrl: form.facebookUrl?.trim() || null,
                    instagramUrl: form.instagramUrl?.trim() || null,
                    tiktokUrl: form.tiktokUrl?.trim() || null,
                    youtubeUrl: form.youtubeUrl?.trim() || null,
                    announcementText: form.announcementText?.trim() || null,
                    announcementEnabled,
                    announcementEndsAtUtc: announcementEndsAtUtc(form.announcementDate ?? ""),
                    // Full-replace PUT: round-trip currency/locale exactly.
                    defaultCurrency: s.defaultCurrency ?? "PKR",
                    defaultLocale: s.defaultLocale ?? "en-PK",
                    isPublic,
                    businessType: businessType ? enumIndex(BUSINESS_TYPES, businessType) : null,
                    expectedConcurrencyStamp: s.concurrencyStamp ?? null,
                  }),
                "Shop profile saved.",
                "profile",
              );
            }}
          >
            {busy ? "Saving…" : "Save Shop profile"}
          </Button>
          </StickyActionBar>
        ) : null}
      </SectionCard>

      <SectionCard title="Shop place on the map" icon={<MapPin className="h-5 w-5 text-brand" aria-hidden />} action={<span className="text-xs font-semibold text-muted">Saves in map dialog</span>}>
        <p className="mb-3 text-sm text-muted" role="status">
          {s.latitude != null && s.longitude != null
            ? `Your shop pin is at ${s.latitude.toFixed(5)}, ${s.longitude.toFixed(5)}.`
            : "No shop pin yet. Put your shop on the map so customers and riders can find it."}
        </p>
        <Button variant="outline" onClick={() => setMapOpen(true)}>
          <MapPin className="h-4 w-4" aria-hidden />
          {canManage ? "Select on Map" : "View on map"}
        </Button>
        {mapOpen ? (
          <Suspense fallback={null}>
            <MapEditorDialog
              open
              mode={canManage ? "store-location" : "view-only"}
              saveLabel="Save Location"
              title={`Where is ${s.name}?`}
              initial={{
                point:
                  s.latitude != null && s.longitude != null
                    ? { lat: s.latitude, lng: s.longitude }
                    : null,
              }}
              referenceItems={
                !canManage && s.latitude != null && s.longitude != null
                  ? [
                      {
                        id: "store",
                        kind: "store" as const,
                        name: s.name,
                        point: { lat: s.latitude, lng: s.longitude },
                      },
                    ]
                  : []
              }
              onClose={() => setMapOpen(false)}
              onSave={async (result) => {
                if (result.kind !== "location") return;
                try {
                  await storeApi.updateStoreLocation(result.latitude, result.longitude);
                } catch (e) {
                  // Plain words inside the dialog; it stays open.
                  throw new Error(problemMessage(e));
                }
                setErr(null);
                setMsg("Shop place saved.");
                await queryClient.invalidateQueries({ queryKey: qk.store });
              }}
            />
          </Suspense>
        ) : null}
      </SectionCard>

      <SectionCard title="Pictures">
        <p className="mb-2 text-sm text-muted">
          Pictures save by themselves — no Save button needed.
        </p>
        {brandingBusy ? (
          <div className="mb-3"><SaveStatus state="saving" what="Pictures" /></div>
        ) : picturesSaved && !pictureDirty ? (
          <div className="mb-3"><SaveStatus state="saved" what="Pictures" /></div>
        ) : null}
        <div className="mb-5">
          <p className="mb-1 text-sm font-medium text-ink" id="logoLabel">
            Shop logo <span className="font-normal text-muted">(optional)</span>
          </p>
          <div role="group" aria-labelledby="logoLabel">
            <ImageUpload
              id="logoUpload"
              purpose="store-logo"
              value={form.logoUrl || null}
              onChange={(url) => {
                const next = url ?? "";
                setForm((f) => ({ ...f, logoUrl: next }));
                savePictures({ logoUrl: next });
              }}
              disabled={!canManage}
              onPendingLinkChange={handlePictureLinkPending("logo")}
              descriptiveName={`${form.name?.trim() || s.name || "Shop"} logo`}
              previewClassName="h-20 w-20 rounded-card object-cover"
            />
          </div>
        </div>
        <div className="mb-4">
          <p className="mb-1 text-sm font-medium text-ink" id="coverLabel">
            Cover picture <span className="font-normal text-muted">(optional)</span>
          </p>
          <div role="group" aria-labelledby="coverLabel">
            <ImageUpload
              id="coverUpload"
              purpose="store-cover"
              value={form.coverUrl || null}
              onChange={(url) => {
                const next = url ?? "";
                setForm((f) => ({ ...f, coverUrl: next }));
                savePictures({ coverUrl: next });
              }}
              disabled={!canManage}
              onPendingLinkChange={handlePictureLinkPending("cover")}
              descriptiveName={`${form.name?.trim() || s.name || "Shop"} cover picture`}
              showPhotoSpace={false}
              previewClassName="aspect-[3/1] w-full rounded-card object-cover"
            />
          </div>
        </div>
        <CoverVisibility
          canManage={canManage}
          showCover={showCover}
          hasCover={!!form.coverUrl}
          onToggle={async (next) => {
            setShowCover(next);
            try {
              await enqueueBranding({ showCover: next });
            } catch (e) {
              // The queue already rolled brandingLatest back; mirror it.
              setShowCover(brandingLatest.current.showCover);
              throw e;
            }
          }}
        />
        {pictureLinkPending ? (
          <p className="mt-3 text-sm font-medium text-warning" role="alert">
            You pasted a picture link but have not used it yet. Tap “Use this image” so we copy
            the picture into your shop, then it saves by itself — or clear the link to keep the
            current picture. Save Shop profile is paused until then, so your profile changes
            are not saved while the pasted picture is still not used.
            {picturesWaitingForLink
              ? " Your other picture is already uploaded and waiting — it is not lost, and it will save by itself as soon as you use or clear the pasted link."
              : ""}
          </p>
        ) : null}
        {canManage && pictureDirty && !busy && !brandingBusy && !pictureLinkPending ? (
          <div className="mt-4">
            <p className="mb-2 text-sm font-medium text-warning" role="alert">
              The last picture change did not finish saving.
            </p>
            <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              if (brandingUrlWillBeRefused(form.logoUrl) || brandingUrlWillBeRefused(form.coverUrl)) {
                setErr("That picture cannot be saved. Please choose the picture from your phone or computer instead.");
                return;
              }
              savePictures({ logoUrl: form.logoUrl ?? "", coverUrl: form.coverUrl ?? "" });
            }}
          >
            {busy ? "Saving…" : "Try saving pictures again"}
            </Button>
          </div>
        ) : null}
      </SectionCard>

      {unsavedDialog}
    </div>
  );
}
