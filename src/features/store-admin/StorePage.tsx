import { useEffect, useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Eye, Globe, Image as ImageIcon, MessageSquareText, Phone, Store as StoreIcon, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Switch, SkeletonPage } from "@/components/ui/misc";
import {
  ErrorState,
  ErrorSummary,
  Field,
  PageHeader,
  SaveStatus,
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
import { ShopOwnerOnlyLock, ShopPrototypeCard, ShopWholeShopRow } from "./shopPrototypeCard";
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
 * Details: whole-shop identity, contacts and pictures. Tax &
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
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const [baselineForm, setBaselineForm] = useState<{ form: Form; isPublic: boolean; businessType: string; announcementEnabled: boolean } | null>(null);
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
    setBaselineForm({ form: next, isPublic: !!s.isPublic, businessType: type, announcementEnabled: !!s.announcementEnabled });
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
  const touch = (k: string) => () => setTouched((prev) => ({ ...prev, [k]: true }));

  // H1: each section clears only its own baseline — saving pictures must
  // never mark unsaved shop-detail edits as saved (or vice versa).
  const run = (fn: () => Promise<unknown>, ok: string, section: "profile" | "pictures") =>
    guard(async () => {
      setErr(null);
      setMsg(null);
      try {
        await fn();
        setMsg(ok);
        if (section === "profile") {
          setProfileBaseline(profileSnapshot(form, isPublic, businessType));
          setBaselineForm({ form: { ...form }, isPublic, businessType, announcementEnabled });
          setSubmitted(false); setTouched({}); setFieldErr({});
        }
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

  const computeProfileErrors = (): Record<string, string> => {
    const errors: Record<string, string> = {};
    if (!form.name?.trim()) errors.name = "Please write your shop name — this one is needed.";
    else if (form.name.trim().length > 160) errors.name = "The shop name is too long — at most 160 letters. Shorten it.";
    if ((form.descriptionShort ?? "").trim().length > 300)
      errors.descriptionShort = "The short description is too long — at most 300 letters. Shorten it, or clear it — empty is fine.";
    if ((form.descriptionFull ?? "").trim().length > 2000)
      errors.descriptionFull = "About your shop is too long — at most 2000 letters. Shorten it, or clear it — empty is fine.";
    const phone = phoneError("phone number", form.phone ?? "");
    if (phone) errors.phone = `${phone} Or clear it — empty is fine.`;
    const wa = whatsAppError("WhatsApp number", form.whatsAppNumber ?? "");
    if (wa) errors.whatsAppNumber = `${wa} Or clear it — empty is fine.`;
    const email = emailError(form.email ?? "");
    if (email) errors.email = `${email} Or clear it — empty is fine.`;
    const web = websiteError(form.websiteUrl ?? "");
    if (web) errors.websiteUrl = `${web} Or clear it — empty is fine.`;
    for (const field of SOCIAL_FIELDS) {
      const problem = socialUrlError(field.key, form[field.key] ?? "");
      if (problem) errors[field.key] = problem;
    }
    // Backend truth over prototype-optional: an Active (open) shop must
    // keep a phone OR WhatsApp customers can reach (409 store.incomplete).
    const shopActive = s.status === 1 || s.status === "Active";
    if (shopActive && !(form.phone ?? "").trim() && !(form.whatsAppNumber ?? "").trim() && !errors.phone)
      errors.phone = "Your shop is open, so keep a phone or WhatsApp number customers can reach. Write one of the two.";
    const ann = announcementError(form.announcementText ?? "", announcementEnabled);
    if (ann) errors.announcementText = ann;
    // Backend refuses a newly-set stop date already past while showing;
    // an unchanged already-expired date stays saveable (warning below).
    const ends = announcementEndsAtUtc(form.announcementDate ?? "");
    if (announcementEnabled && ends && Date.parse(ends) <= Date.now()
      && (form.announcementDate ?? "") !== (baselineForm?.form.announcementDate ?? ""))
      errors.announcementDate = "That stop date has already passed, so the message would not show. Choose a future date, clear it to keep showing, or turn “Show this message” off.";
    return errors;
  };
  const profileErrors = computeProfileErrors();
  const visibleErrors: Record<string, string> = {};
  for (const [k, v] of Object.entries(profileErrors))
    if (submitted || touched[k]) visibleErrors[k] = v;
  const validateProfile = (): boolean => {
    const errors = computeProfileErrors();
    setSubmitted(true);
    setFieldErr(errors);
    return Object.keys(errors).length === 0;
  };
  const counter = (value: string, max: number) => {
    const n = value.trim().length;
    return (
      <span className={`text-xs font-semibold ${n > max ? "text-danger" : n > max * 0.9 ? "text-warning" : "text-muted"}`}>
        {n} / {max.toLocaleString()}
      </span>
    );
  };
  const seeTag = (
    <span className="rounded-full bg-[#DCEBF7] px-2 py-0.5 text-[11px] font-bold text-[#1D5C8A]">customers see</span>
  );
  const fieldLabel = (label: string, opts: { optional?: boolean; needed?: boolean; see?: boolean; count?: React.ReactNode }) => (
    <span className="flex flex-wrap items-center gap-2">
      <span>{label}</span>
      {opts.needed ? <span className="text-xs font-bold text-danger">needed</span> : null}
      {opts.optional ? <span className="text-xs font-normal text-muted">(optional)</span> : null}
      {opts.see ? seeTag : null}
      {opts.count ? <span className="ms-auto">{opts.count}</span> : null}
    </span>
  );

  if (!canManage)
    return (
      <ShopOwnerOnlyLock
        title="Details is owner-only"
        body="Shop name, contacts and pictures are changed by the shop owner. Your orders and branch work are not affected."
      />
    );

  const shopActive = s.status === 1 || s.status === "Active";
  const nameOk = !!form.name?.trim() && !profileErrors.name;
  const contactOk = !profileErrors.phone && !profileErrors.whatsAppNumber && !profileErrors.email && !profileErrors.websiteUrl
    && SOCIAL_FIELDS.every((f) => !profileErrors[f.key]);
  const messageShowing = announcementEnabled && !!(form.announcementText ?? "").trim() && !profileErrors.announcementText
    && !(announcementEndsAtUtc(form.announcementDate ?? "") && Date.parse(announcementEndsAtUtc(form.announcementDate ?? "")!) <= Date.now());
  const previewSocial = SOCIAL_FIELDS.filter((f) => (form[f.key] ?? "").trim() && !profileErrors[f.key]);
  const discard = () => {
    if (!baselineForm) return;
    setForm((f) => ({ ...baselineForm.form, logoUrl: f.logoUrl ?? "", coverUrl: f.coverUrl ?? "" }));
    setIsPublic(baselineForm.isPublic);
    setBusinessType(baselineForm.businessType);
    setAnnouncementEnabled(baselineForm.announcementEnabled);
    setTouched({}); setSubmitted(false); setFieldErr({}); setErr(null); setMsg(null);
  };
  const saveDetails = () => {
    if (!validateProfile()) return;
    void run(
      () =>
        storeApi.updateProfile({
          name: form.name,
          descriptionShort: form.descriptionShort?.trim() || null,
          descriptionFull: form.descriptionFull?.trim() || null,
          phone: form.phone?.trim() || null,
          whatsAppNumber: form.whatsAppNumber?.trim() || null,
          email: form.email?.trim() || null,
          websiteUrl: form.websiteUrl?.trim() || null,
          facebookUrl: form.facebookUrl?.trim() || null,
          instagramUrl: form.instagramUrl?.trim() || null,
          tiktokUrl: form.tiktokUrl?.trim() || null,
          youtubeUrl: form.youtubeUrl?.trim() || null,
          announcementText: form.announcementText?.trim() || null,
          announcementEnabled,
          announcementEndsAtUtc: announcementEndsAtUtc(form.announcementDate ?? ""),
          defaultCurrency: s.defaultCurrency ?? "PKR",
          defaultLocale: s.defaultLocale ?? "en-PK",
          isPublic,
          businessType: businessType ? enumIndex(BUSINESS_TYPES, businessType) : null,
          expectedConcurrencyStamp: s.concurrencyStamp ?? null,
        }),
      "Details saved.",
      "profile",
    );
  };

  return (
    <div className={stickyActionBarContentClass}>
      {embedded ? null : (
        <PageHeader title="Details" scope="Whole shop" subtitle="Shop name, contacts and pictures — whole shop." />
      )}
      <div className="space-y-3">
        <ShopWholeShopRow note="Only shop name is needed. Empty optional fields are hidden from customers and show no error." />
        {msg ? <SuccessNote>{msg}</SuccessNote> : null}
        {err ? <ErrorState message={err} /> : null}
        <ErrorSummary errors={submitted ? Object.entries(fieldErr).map(([fieldId, message]) => ({ fieldId, message })) : []} />
        <div
          role="status"
          className={`flex items-start gap-2.5 rounded-card border px-3.5 py-3 text-sm ${nameOk ? "border-brand/30 bg-brand-soft" : "border-warning/40 bg-warning/10"}`}
        >
          {nameOk ? (
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-brand" aria-hidden />
          ) : (
            <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden />
          )}
          <span>
            <b className="text-ink">{nameOk ? "Ready for customers" : "Shop name is needed"}</b>
            <span className="block text-muted">
              {nameOk
                ? "Only the shop name is needed. Everything else is optional — empty fields are hidden and show no error."
                : "Write your shop name below. Everything else is optional — empty fields are hidden and show no error."}
              {shopActive ? " Because your shop is open, keep a phone or WhatsApp number customers can reach." : ""}
            </span>
          </span>
        </div>

        <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1.55fr)_minmax(300px,1fr)]">
          <aside className="order-first min-w-0 lg:order-none lg:sticky lg:top-3">
            <ShopPrototypeCard
              title="Customer sees"
              subtitle={profileDirty ? "Preview of your unsaved typing" : "Saved version customers see"}
              icon={<Eye aria-hidden />}
              chip={profileDirty ? "Unsaved preview" : "Saved version"}
              chipTone={profileDirty ? "blue" : "green"}
              bodyClassName="p-0"
            >
              <div className="relative h-24 bg-brand-soft">
                {form.coverUrl && showCover ? (
                  <img src={form.coverUrl} alt="" className="h-full w-full object-cover" />
                ) : null}
              </div>
              <div className="space-y-2 p-3.5">
                <div className="flex items-center gap-2.5">
                  {form.logoUrl ? (
                    <img src={form.logoUrl} alt="" className="-mt-8 h-14 w-14 shrink-0 rounded-card border border-line bg-surface object-cover" />
                  ) : (
                    <span className="-mt-8 flex h-14 w-14 shrink-0 items-center justify-center rounded-card bg-brand text-xl font-extrabold text-white">
                      {(form.name?.trim() || "?").slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="min-w-0">
                    <span className="block truncate text-base font-extrabold text-ink">{form.name?.trim() || "Your shop name"}</span>
                    <span className="block text-xs text-muted">
                      {[businessType ? BUSINESS_LABELS[businessType] : null, isPublic ? "Online" : "Not online"].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </div>
                {(form.descriptionShort ?? "").trim() && !profileErrors.descriptionShort ? (
                  <p className="text-sm text-ink">{form.descriptionShort?.trim()}</p>
                ) : null}
                {messageShowing ? (
                  <p className="rounded-control bg-[#F7E8C8] px-3 py-2 text-sm font-semibold text-ink">{form.announcementText?.trim()}</p>
                ) : null}
                <dl className="space-y-1 text-sm">
                  {(form.phone ?? "").trim() && !profileErrors.phone ? (
                    <div className="flex gap-2"><dt className="w-20 shrink-0 font-semibold text-muted">Phone</dt><dd className="min-w-0 break-words text-ink">{form.phone?.trim()}</dd></div>
                  ) : null}
                  {(form.whatsAppNumber ?? "").trim() && !profileErrors.whatsAppNumber ? (
                    <div className="flex gap-2"><dt className="w-20 shrink-0 font-semibold text-muted">WhatsApp</dt><dd className="min-w-0 break-words text-ink">{form.whatsAppNumber?.trim()}</dd></div>
                  ) : null}
                  {(form.email ?? "").trim() && !profileErrors.email ? (
                    <div className="flex gap-2"><dt className="w-20 shrink-0 font-semibold text-muted">Email</dt><dd className="min-w-0 break-words text-ink">{form.email?.trim()}</dd></div>
                  ) : null}
                  {(form.websiteUrl ?? "").trim() && !profileErrors.websiteUrl ? (
                    <div className="flex gap-2"><dt className="w-20 shrink-0 font-semibold text-muted">Website</dt><dd className="min-w-0 break-all text-ink">{form.websiteUrl?.trim()}</dd></div>
                  ) : null}
                </dl>
                {previewSocial.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {previewSocial.map((f) => (
                      <span key={f.key} className="rounded-full bg-brand-soft px-2.5 py-1 text-xs font-bold text-brand-deep">
                        {f.label.replace(/^Your /, "").replace(/ (page )?link$/, "")}
                      </span>
                    ))}
                  </div>
                ) : null}
                {(form.descriptionFull ?? "").trim() && !profileErrors.descriptionFull ? (
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wide text-muted">About</p>
                    <p className="whitespace-pre-wrap break-words text-sm text-ink">{form.descriptionFull?.trim()}</p>
                  </div>
                ) : null}
                <p className="border-t border-line pt-2 text-xs text-muted">
                  {profileDirty
                    ? "This preview shows your unsaved typing. Customers still see the saved version until you tap Save details."
                    : "This is the saved version customers see."}
                  {!isPublic ? " Your shop is set offline, so customers cannot open this page." : ""}
                  {announcementEnabled && (form.announcementText ?? "").trim() && !messageShowing
                    ? " The message is not showing now (empty, too long, or its stop date has passed)."
                    : ""}
                  {" "}Empty or wrong optional fields are hidden here.
                </p>
              </div>
            </ShopPrototypeCard>
          </aside>

          <div className="min-w-0 space-y-3">
            <ShopPrototypeCard
              title="Name & about"
              subtitle="First thing customers see"
              icon={<StoreIcon aria-hidden />}
              chip={nameOk && !profileErrors.descriptionShort && !profileErrors.descriptionFull ? "Done" : "Check"}
              chipTone={nameOk && !profileErrors.descriptionShort && !profileErrors.descriptionFull ? "green" : "amber"}
            >
              <div className="space-y-4">
                <Field label={fieldLabel("Shop name", { needed: true, see: true, count: counter(form.name ?? "", 160) })} htmlFor="name" error={visibleErrors.name} helper="Customers see this name on your shop page.">
                  <Input id="name" value={form.name ?? ""} onChange={set("name")} onBlur={touch("name")} />
                </Field>
                <Field label={fieldLabel("Kind of business", { optional: true })} htmlFor="businessType" helper="You can leave this blank — blank does not stop your shop working." error={visibleErrors.businessType}>
                  <Select id="businessType" value={businessType} onChange={(e) => setBusinessType(e.target.value)} onBlur={touch("businessType")}>
                    <option value="">Choose…</option>
                    {BUSINESS_TYPES.map((b) => (
                      <option key={b} value={b}>{BUSINESS_LABELS[b]}</option>
                    ))}
                  </Select>
                </Field>
                <Field label={fieldLabel("Short description", { optional: true, see: true, count: counter(form.descriptionShort ?? "", 300) })} htmlFor="descriptionShort" helper="One line customers see first. Empty is fine — it is hidden." error={visibleErrors.descriptionShort}>
                  <Input id="descriptionShort" value={form.descriptionShort ?? ""} onChange={set("descriptionShort")} onBlur={touch("descriptionShort")} placeholder="e.g. Biryani and BBQ" />
                </Field>
                <Field label={fieldLabel("About your shop", { optional: true, see: true, count: counter(form.descriptionFull ?? "", 2000) })} htmlFor="descriptionFull" helper="More about your shop, shown on your shop page. Empty is fine — it is hidden." error={visibleErrors.descriptionFull}>
                  <Textarea id="descriptionFull" value={form.descriptionFull ?? ""} onChange={set("descriptionFull")} onBlur={touch("descriptionFull")} />
                </Field>
              </div>
            </ShopPrototypeCard>

            <ShopPrototypeCard
              title="Contact customers use"
              subtitle="Public — not your login details"
              icon={<Phone aria-hidden />}
              chip={contactOk ? "Done" : "Check"}
              chipTone={contactOk ? "green" : "amber"}
            >
              <div className="space-y-4">
                <p className="text-sm text-muted">
                  Set shop contacts here. Branch phones and hours are under Branches.
                  {shopActive ? " Your shop is open, so keep a phone or WhatsApp number — one of the two is enough." : " Empty fields are hidden from customers."}
                </p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={fieldLabel("Phone number customers call", { optional: true, see: true })} htmlFor="phone" helper="Landline is OK. Empty hides it." error={visibleErrors.phone}>
                    <Input id="phone" type="tel" inputMode="tel" placeholder="e.g. 0300 1234567" value={form.phone ?? ""} onChange={set("phone")} onBlur={touch("phone")} />
                  </Field>
                  <div>
                    <Field label={fieldLabel("WhatsApp number", { optional: true, see: true })} htmlFor="whatsAppNumber" helper="Pakistani mobile only, like 0300 1234567. Empty hides it." error={visibleErrors.whatsAppNumber}>
                      <Input id="whatsAppNumber" type="tel" inputMode="tel" placeholder="e.g. 0300 1234567" value={form.whatsAppNumber ?? ""} onChange={set("whatsAppNumber")} onBlur={touch("whatsAppNumber")} />
                    </Field>
                    {(form.phone ?? "").trim() && (form.whatsAppNumber ?? "").trim() !== (form.phone ?? "").trim() ? (
                      <Button type="button" variant="outline" size="sm" className="mt-1.5" onClick={() => setForm((f) => ({ ...f, whatsAppNumber: f.phone ?? "" }))}>
                        Use same number as phone
                      </Button>
                    ) : null}
                  </div>
                  <Field label={fieldLabel("Email customers can use", { optional: true, see: true })} htmlFor="email" helper="Not your login email. Empty hides it." error={visibleErrors.email}>
                    <Input id="email" type="email" inputMode="email" placeholder="e.g. hello@yourshop.pk" value={form.email ?? ""} onChange={set("email")} onBlur={touch("email")} />
                  </Field>
                  <Field label={fieldLabel("Website", { optional: true, see: true })} htmlFor="websiteUrl" helper="Full secure link starting with https:// Empty hides it." error={visibleErrors.websiteUrl}>
                    <Input id="websiteUrl" type="url" inputMode="url" placeholder="https://www.yourshop.pk" value={form.websiteUrl ?? ""} onChange={set("websiteUrl")} onBlur={touch("websiteUrl")} />
                  </Field>
                </div>
                <div className="border-t border-line pt-3">
                  <h3 className="text-sm font-bold text-ink">Social links</h3>
                  <p className="mb-3 text-sm text-muted">Paste the full link. Empty hides it and is fine.</p>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {SOCIAL_FIELDS.map((field) => (
                      <Field key={field.key} label={fieldLabel(field.label, { optional: true, see: true })} htmlFor={field.key} helper="Paste the full link, starting with https://" error={visibleErrors[field.key]}>
                        <Input id={field.key} type="url" inputMode="url" value={form[field.key] ?? ""} onChange={set(field.key)} onBlur={touch(field.key)} />
                      </Field>
                    ))}
                  </div>
                </div>
              </div>
            </ShopPrototypeCard>

            <ShopPrototypeCard
              title="Pictures"
              subtitle="Save by themselves — no Save button"
              icon={<ImageIcon aria-hidden />}
              chip={brandingBusy ? "Saving…" : pictureDirty ? "Check" : "Saved"}
              chipTone={pictureDirty && !brandingBusy ? "amber" : "green"}
            >
              {brandingBusy ? (
                <div className="mb-3"><SaveStatus state="saving" what="Pictures" /></div>
              ) : picturesSaved && !pictureDirty ? (
                <div className="mb-3"><SaveStatus state="saved" what="Pictures" /></div>
              ) : null}
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <p className="mb-1 text-sm font-medium text-ink" id="logoLabel">
                    Logo <span className="font-normal text-muted">(optional)</span> {seeTag}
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
                      onPendingLinkChange={handlePictureLinkPending("logo")}
                      descriptiveName={`${form.name?.trim() || s.name || "Shop"} logo`}
                      previewClassName="h-20 w-20 rounded-card object-cover"
                    />
                  </div>
                </div>
                <div>
                  <p className="mb-1 text-sm font-medium text-ink" id="coverLabel">
                    Cover picture <span className="font-normal text-muted">(optional)</span> {seeTag}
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
                      onPendingLinkChange={handlePictureLinkPending("cover")}
                      descriptiveName={`${form.name?.trim() || s.name || "Shop"} cover picture`}
                      showPhotoSpace={false}
                      previewClassName="aspect-[3/1] w-full rounded-card object-cover"
                    />
                  </div>
                </div>
              </div>
              <div className="mt-3">
                <CoverVisibility
                  canManage={canManage}
                  showCover={showCover}
                  hasCover={!!form.coverUrl}
                  onToggle={async (next) => {
                    setShowCover(next);
                    try {
                      await enqueueBranding({ showCover: next });
                    } catch (e) {
                      setShowCover(brandingLatest.current.showCover);
                      throw e;
                    }
                  }}
                />
              </div>
              {pictureLinkPending ? (
                <p className="mt-3 text-sm font-medium text-warning" role="alert">
                  You pasted a picture link but have not used it yet. Tap “Use this image” so we copy
                  the picture into your shop, then it saves by itself — or clear the link to keep the
                  current picture. Save details is paused until then, so your detail changes
                  are not saved while the pasted picture is still not used.
                  {picturesWaitingForLink
                    ? " Your other picture is already uploaded and waiting — it is not lost, and it will save by itself as soon as you use or clear the pasted link."
                    : ""}
                </p>
              ) : null}
              {pictureDirty && !busy && !brandingBusy && !pictureLinkPending ? (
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
            </ShopPrototypeCard>

            <ShopPrototypeCard
              title="Message to customers"
              subtitle="Short note on your shop page"
              icon={<MessageSquareText aria-hidden />}
              chip={messageShowing ? "Showing" : announcementEnabled ? "Check" : "Off"}
              chipTone={messageShowing ? "green" : announcementEnabled ? "amber" : "grey"}
            >
              <div className="space-y-3">
                <Field
                  label={fieldLabel("Message", { optional: true, see: true, count: counter(form.announcementText ?? "", 80) })}
                  htmlFor="announcementText"
                  helper="Examples: Closed on Friday · Ramadan timings: open till 2am · Free delivery today. This does not change your opening status."
                  error={visibleErrors.announcementText}
                >
                  <Input id="announcementText" value={form.announcementText ?? ""} onChange={set("announcementText")} onBlur={touch("announcementText")} placeholder="e.g. Closed on Friday" />
                </Field>
                <Switch checked={announcementEnabled} onChange={setAnnouncementEnabled} label="Show this message" layout="label-track-word" wordAfter={announcementEnabled ? "On" : "Off"} />
                <p className="text-sm text-muted">
                  {announcementEnabled
                    ? "On: customers see the message after you save. If the message is empty, write one or turn this off — an empty message cannot save while this is on."
                    : "Off: no message shows. An empty message is fine while this is off."}
                </p>
                {announcementEnabled &&
                announcementEndsAtUtc(form.announcementDate ?? "") !== null &&
                Date.parse(announcementEndsAtUtc(form.announcementDate ?? "")!) <= Date.now() &&
                !visibleErrors.announcementDate ? (
                  <p className="text-sm font-medium text-warning" role="status">
                    This message has stopped showing — its stop date has passed, so customers do not
                    see it now. Choose a future stop date below to show it again, clear the date to
                    keep showing it, or turn “Show this message” off.
                  </p>
                ) : null}
                <Field
                  label={fieldLabel("Stop showing on", { optional: true })}
                  htmlFor="announcementDate"
                  helper="Leave empty to keep showing it until you turn it off."
                  error={visibleErrors.announcementDate}
                >
                  <Input id="announcementDate" type="date" value={form.announcementDate ?? ""} onChange={set("announcementDate")} onBlur={touch("announcementDate")} />
                </Field>
              </div>
            </ShopPrototypeCard>

            <ShopPrototypeCard
              title="Shop online"
              subtitle="Can customers open your shop page?"
              icon={<Globe aria-hidden />}
              chip={isPublic ? "Online" : "Offline"}
              chipTone={isPublic ? "green" : "grey"}
            >
              <Switch checked={isPublic} onChange={setIsPublic} label="Customers can see my shop online" layout="label-track-word" wordAfter={isPublic ? "On" : "Off"} />
              <p className="mt-1 text-sm text-muted" role="status">
                {isPublic
                  ? "On: customers can see your shop online when it is open (after you save)."
                  : "Off: customers cannot see or order from your shop online, even when it is open (after you save). Orders already placed stay safe."}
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
            </ShopPrototypeCard>
          </div>
        </div>

        <StickyActionBar
          label="Save details"
          inset="form"
          status={
            <span className="text-sm font-semibold text-ink" role="status">
              {busy
                ? "Saving…"
                : submitted && Object.keys(fieldErr).length > 0
                  ? `${Object.keys(fieldErr).length} thing${Object.keys(fieldErr).length === 1 ? "" : "s"} to fix or clear — empty optional fields are fine`
                  : profileDirty
                    ? "Unsaved changes"
                    : "All saved"}
            </span>
          }
        >
          <Button type="button" variant="outline" disabled={busy || !profileDirty} onClick={discard}>
            Discard
          </Button>
          <Button type="button" disabled={busy || !profileDirty || pictureLinkPending} onClick={saveDetails}>
            {busy ? "Saving…" : "Save details"}
          </Button>
        </StickyActionBar>
      </div>
      {unsavedDialog}
    </div>
  );
}
