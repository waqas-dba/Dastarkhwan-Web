import { useEffect, useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Copy, Eye, Globe, Image as ImageIcon, Link2, Lock, Mail, MessageCircle, MessageSquareText, PencilLine, Phone, Store as StoreIcon, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Switch, SkeletonPage } from "@/components/ui/misc";
import {
  ErrorState,
  ErrorSummary,
  Field,
  PageHeader,
  SuccessNote,
  problemMessage,
} from "@/components/shared";
import { StickyActionBar, stickyActionBarContentClass } from "@/components/shared/guidance";
import { qk } from "@/lib/api/queryKeys";
import { usePermissions } from "@/lib/auth/useSession";
import { ImageUpload } from "@/features/media/ImageUpload";
import { SeeAsCustomerLink, useBusyGuard } from "@/features/catalog/catalogUi";
import { usePlanGate } from "@/features/subscription/gate";
import { useUnsavedGuard } from "@/components/shared/unsavedGuard";
import { BUSINESS_TYPES, enumIndex } from "@/lib/enums";
import { enumName } from "@/lib/utils";
import { storeApi } from "./api";
import { CoverVisibility } from "./CoverVisibility";
import type { StoreTabPageProps } from "./storeTabs";
import { ShopOwnerOnlyLock, ShopPrototypeCard } from "./shopPrototypeCard";
import { shopPath, shopUrl } from "./shopAddress";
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

/** Compact prototype "more" row: optional section collapsed behind a
 *  one-line value summary; expanding is UI state only. */
function MoreRow({ icon, title, summary, open, onToggle, children }: {
  icon: React.ReactNode; title: string; summary: string;
  open: boolean; onToggle: () => void; children: React.ReactNode;
}) {
  return (
    <div className="border-t border-line">
      <button type="button" aria-expanded={open} onClick={onToggle}
        className="flex min-h-[48px] w-full items-center gap-2.5 px-3.5 py-2.5 text-start">
        <span className="shrink-0 text-brand [&>svg]:h-[18px] [&>svg]:w-[18px]">{icon}</span>
        <span className="shrink-0 text-sm font-bold text-ink">{title}</span>
        <span className="min-w-0 flex-1 truncate text-xs text-muted">{summary}</span>
        <ChevronDown aria-hidden className={`h-5 w-5 shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open ? <div className="space-y-3 px-3.5 pb-3.5 pt-0.5">{children}</div> : null}
    </div>
  );
}

export default function StorePage({ embedded = false, onDirtyChange }: StoreTabPageProps = {}) {
  const queryClient = useQueryClient();
  const { canTenant, access, isLoading: accessLoading } = usePermissions();
  const canManage = canTenant(PERM.storeManage);
  const isOwner = access?.isOwner === true;
  const gate = usePlanGate();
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
  const [sameNumber, setSameNumber] = useState(false);
  const [openSections, setOpenSections] = useState({ about: false, links: false, message: false });
  const [openPics, setOpenPics] = useState({ logo: false, cover: false });
  const [copyMsg, setCopyMsg] = useState<string | null>(null);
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
    setSameNumber(!!(next.phone ?? "").trim() && next.whatsAppNumber === next.phone
      && !whatsAppError("WhatsApp number", next.whatsAppNumber ?? ""));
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
    setForm((f) => ({
      ...f, [k]: e.target.value,
      ...(k === "phone" && sameNumber ? { whatsAppNumber: e.target.value } : {}),
    }));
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
    if (wa) errors.whatsAppNumber = sameNumber
      ? `${wa} WhatsApp needs a Pakistani mobile — untick "WhatsApp is the same number" and write a mobile number, or clear WhatsApp. Empty is fine.`
      : `${wa} Or clear it — empty is fine.`;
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
    // An error inside a collapsed optional section opens that section,
    // so the marked field is always on screen after a refused save.
    setOpenSections((o) => ({
      about: o.about || !!errors.descriptionFull,
      links: o.links || !!errors.email || !!errors.websiteUrl
        || SOCIAL_FIELDS.some((f) => !!errors[f.key]),
      message: o.message || !!errors.announcementText || !!errors.announcementDate,
    }));
    return Object.keys(errors).length === 0;
  };
  const counter = (value: string, max: number) => {
    const n = value.trim().length;
    if (n <= max * 0.9) return null;
    return (
      <span className={`text-xs font-semibold ${n > max ? "text-danger" : "text-warning"}`}>
        {n} / {max.toLocaleString()}
      </span>
    );
  };
  const fieldLabel = (label: string, opts: { optional?: boolean; count?: React.ReactNode } = {}) => (
    <span className="flex flex-wrap items-center gap-2">
      <span>{label}</span>
      {opts.optional ? <span className="text-xs font-normal text-muted">(optional)</span> : null}
      {opts.count ? <span className="ms-auto">{opts.count}</span> : null}
    </span>
  );

  if (accessLoading && !access) return <SkeletonPage />;
  const planLocked = gate.state === "no-plan" || gate.state === "pending-payment"
    || gate.state === "suspended" || gate.state === "ended";
  if (planLocked)
    return (
      <div className="mx-auto max-w-xl rounded-card border border-line bg-surface p-5">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#E8E4DA] text-[#5A5348]">
          <Lock className="h-6 w-6" aria-hidden />
        </span>
        <h2 className="mt-3 text-lg font-extrabold text-ink">Details are locked — no active plan</h2>
        <p className="mt-1 text-sm text-muted">Your details are saved, nothing is deleted.</p>
        {isOwner ? (
          <Link to="/app/subscription"
            className="mt-4 inline-flex min-h-touch items-center rounded-control bg-brand px-4 text-sm font-bold text-white">
            Pay bill
          </Link>
        ) : (
          <p className="mt-3 text-sm font-semibold text-ink">Ask the owner to pay the bill.</p>
        )}
      </div>
    );
  if (!isOwner || !canManage)
    return (
      <ShopOwnerOnlyLock
        title="Shop details are owner-only"
        body="The whole shop name, contact and pictures are changed by the owner. Your branch work is in Branches, Delivery and Tables & QR."
      />
    );

  const shopActive = s.status === 1 || s.status === "Active";
  const nameOk = !!form.name?.trim() && !profileErrors.name;
  const messageShowing = announcementEnabled && !!(form.announcementText ?? "").trim() && !profileErrors.announcementText
    && !(announcementEndsAtUtc(form.announcementDate ?? "") && Date.parse(announcementEndsAtUtc(form.announcementDate ?? "")!) <= Date.now());
  const previewSocial = SOCIAL_FIELDS.filter((f) => (form[f.key] ?? "").trim() && !profileErrors[f.key]);
  const discard = () => {
    if (!baselineForm) return;
    setForm((f) => ({ ...baselineForm.form, logoUrl: f.logoUrl ?? "", coverUrl: f.coverUrl ?? "" }));
    setIsPublic(baselineForm.isPublic);
    setBusinessType(baselineForm.businessType);
    setAnnouncementEnabled(baselineForm.announcementEnabled);
    setSameNumber(!!(baselineForm.form.phone ?? "").trim()
      && baselineForm.form.whatsAppNumber === baselineForm.form.phone
      && !whatsAppError("WhatsApp number", baselineForm.form.whatsAppNumber ?? ""));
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

  const planName = gate.subscription?.planName?.trim();
  const shopAddress = shopUrl(window.location.origin, s.slug);
  const aboutSummary = [
    businessType ? BUSINESS_LABELS[businessType] : null,
    (form.descriptionFull ?? "").trim() || null,
  ].filter(Boolean).join(" · ") || "Not set — empty is fine";
  const linksSummary = [
    (form.email ?? "").trim() || null,
    (form.websiteUrl ?? "").trim() ? "Website" : null,
    ...SOCIAL_FIELDS.filter((f) => (form[f.key] ?? "").trim())
      .map((f) => f.label.replace(/^Your /, "").replace(/ (page )?link$/, "")),
  ].filter(Boolean).join(" · ") || "Not set — empty is fine";
  const messageText = (form.announcementText ?? "").trim();
  const messageSummary = messageText
    ? (announcementEnabled ? messageText : `Off · ${messageText}`)
    : (announcementEnabled ? "On — write the message" : "Off — empty hides it");
  const picRow = (
    which: "logo" | "cover", title: string, sub: string, thumb: React.ReactNode,
  ) => (
    <div className="flex min-w-0 flex-1 items-center gap-2.5 rounded-control border border-line bg-[#FBF9F3] p-2 dark:bg-surface">
      {thumb}
      <span className="min-w-0 flex-1">
        <b className="block text-sm text-ink">{title}</b>
        <span className="block truncate text-xs text-muted">{sub}</span>
      </span>
      <Button type="button" variant="outline" size="sm" aria-label={`Change ${title.toLowerCase()}`}
        aria-expanded={openPics[which] || pictureLinkPending}
        onClick={() => setOpenPics((o) => ({ ...o, [which]: !o[which] }))}>
        Change
      </Button>
    </div>
  );

  return (
    <div className={profileDirty || busy ? stickyActionBarContentClass : undefined}>
      {embedded ? null : (
        <PageHeader title="Details" scope="Whole shop" subtitle="Shop name, contacts and pictures — whole shop." />
      )}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-brand-soft px-2.5 py-1 text-xs font-bold text-brand-deep">Whole shop</span>
          {planName ? (
            <span className="rounded-full bg-[#E8E4DA] px-2.5 py-1 text-xs font-bold text-[#5A5348]">{planName} plan</span>
          ) : null}
          <span className="ms-auto shrink-0"><SeeAsCustomerLink /></span>
        </div>
        {msg ? <SuccessNote>{msg}</SuccessNote> : null}
        {err ? <ErrorState message={err} /> : null}
        <ErrorSummary errors={submitted ? Object.entries(fieldErr).map(([fieldId, message]) => ({ fieldId, message })) : []} />
        {!nameOk ? (
          <div role="status" className="flex flex-wrap items-center gap-2 rounded-card border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-sm">
            <TriangleAlert className="h-[18px] w-[18px] shrink-0 text-warning" aria-hidden />
            <span><b className="text-ink">Shop name is needed.</b>{" "}
              <span className="text-muted">Write it below — everything else is optional.</span></span>
          </div>
        ) : shopActive && !(form.phone ?? "").trim() && !(form.whatsAppNumber ?? "").trim() ? (
          <div role="status" className="flex flex-wrap items-center gap-2 rounded-card border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-sm">
            <TriangleAlert className="h-[18px] w-[18px] shrink-0 text-warning" aria-hidden />
            <span><b className="text-ink">1 setup left:</b>{" "}
              <span className="text-muted">your shop is open, so add a phone or WhatsApp number customers can reach.</span></span>
          </div>
        ) : null}

        <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1.55fr)_minmax(280px,1fr)]">
          <ShopPrototypeCard
            title="Shop info"
            subtitle="Only shop name is needed — the rest is optional"
            icon={<StoreIcon aria-hidden />}
            bodyClassName="p-0"
          >
            <div className="space-y-3 p-3.5">
              <div className="flex flex-wrap gap-2.5">
                {picRow("logo", "Logo", "Shown on your shop page",
                  form.logoUrl ? (
                    <img src={form.logoUrl} alt="" className="h-[42px] w-[42px] shrink-0 rounded-control object-cover" />
                  ) : (
                    <span className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-control bg-brand text-base font-extrabold text-white">
                      {(form.name?.trim() || "?").slice(0, 1).toUpperCase()}
                    </span>
                  ))}
                {picRow("cover", "Cover photo", "Top of your shop page",
                  form.coverUrl ? (
                    <img src={form.coverUrl} alt="" className="h-[42px] w-[66px] shrink-0 rounded-control object-cover" />
                  ) : (
                    <span className="flex h-[42px] w-[66px] shrink-0 items-center justify-center rounded-control bg-brand text-white">
                      <ImageIcon className="h-5 w-5" aria-hidden />
                    </span>
                  ))}
              </div>
              <p className="text-xs text-muted">
                <span>Save by themselves — no Save button.</span>
                {brandingBusy ? <span> Saving pictures…</span> : picturesSaved && !pictureDirty ? <span> Pictures saved.</span> : null}
              </p>
              {openPics.logo || logoLinkPending ? (
                <div role="group" aria-label="Logo picture" className="rounded-control border border-line p-3">
                  <p className="mb-1 text-sm font-medium text-ink" id="logoLabel">
                    Logo <span className="font-normal text-muted">(optional)</span>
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
                      showPhotoSpace={false}
                      previewClassName="h-20 w-20 rounded-card object-cover"
                    />
                  </div>
                </div>
              ) : null}
              {openPics.cover || coverLinkPending ? (
                <div role="group" aria-label="Cover picture" className="rounded-control border border-line p-3">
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
                      onPendingLinkChange={handlePictureLinkPending("cover")}
                      descriptiveName={`${form.name?.trim() || s.name || "Shop"} cover picture`}
                      showPhotoSpace={false}
                      previewClassName="aspect-[3/1] w-full rounded-card object-cover"
                    />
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
                        setShowCover(brandingLatest.current.showCover);
                        throw e;
                      }
                    }}
                  />
                </div>
              ) : null}
              {pictureLinkPending ? (
                <p className="text-sm font-medium text-warning" role="alert">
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
                <div>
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

              <Field label={fieldLabel("Shop name", { count: counter(form.name ?? "", 160) })} htmlFor="name" error={visibleErrors.name}>
                <Input id="name" value={form.name ?? ""} onChange={set("name")} onBlur={touch("name")} autoComplete="organization" />
              </Field>
              <Field label={fieldLabel("Short line", { optional: true, count: counter(form.descriptionShort ?? "", 300) })} htmlFor="descriptionShort" helper="One line under your shop name. Empty hides it." error={visibleErrors.descriptionShort}>
                <Input id="descriptionShort" value={form.descriptionShort ?? ""} onChange={set("descriptionShort")} onBlur={touch("descriptionShort")} placeholder="e.g. Fresh karahi and BBQ, made to order" />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={fieldLabel("Phone customers call", { optional: true })} htmlFor="phone" error={visibleErrors.phone}>
                  <Input id="phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="e.g. 0300 1234567" value={form.phone ?? ""} onChange={set("phone")} onBlur={touch("phone")} />
                </Field>
                <Field label={fieldLabel("WhatsApp", { optional: true })} htmlFor="whatsAppNumber" error={visibleErrors.whatsAppNumber}>
                  <Input id="whatsAppNumber" type="tel" inputMode="tel" placeholder="e.g. 0300 1234567" value={form.whatsAppNumber ?? ""} disabled={sameNumber} onChange={set("whatsAppNumber")} onBlur={touch("whatsAppNumber")} />
                </Field>
              </div>
              <label className="flex min-h-touch cursor-pointer items-center gap-2.5 text-sm text-ink lg:min-h-0">
                <input
                  type="checkbox"
                  className="h-5 w-5 shrink-0 accent-[#145A46]"
                  checked={sameNumber}
                  onChange={(e) => {
                    setSameNumber(e.target.checked);
                    if (e.target.checked)
                      setForm((f) => ({ ...f, whatsAppNumber: f.phone ?? "" }));
                  }}
                />
                WhatsApp is the same number
              </label>
            </div>

            <MoreRow icon={<PencilLine aria-hidden />} title="About your shop" summary={aboutSummary}
              open={openSections.about}
              onToggle={() => setOpenSections((o) => ({ ...o, about: !o.about }))}>
              <Field label={fieldLabel("Kind of business", { optional: true })} htmlFor="businessType" error={visibleErrors.businessType}>
                <Select id="businessType" value={businessType} onChange={(e) => setBusinessType(e.target.value)} onBlur={touch("businessType")}>
                  <option value="">Not set</option>
                  {BUSINESS_TYPES.map((b) => (
                    <option key={b} value={b}>{BUSINESS_LABELS[b]}</option>
                  ))}
                </Select>
              </Field>
              <Field label={fieldLabel("About", { optional: true, count: counter(form.descriptionFull ?? "", 2000) })} htmlFor="descriptionFull" helper="Shown on your shop page. Empty hides it." error={visibleErrors.descriptionFull}>
                <Textarea id="descriptionFull" value={form.descriptionFull ?? ""} onChange={set("descriptionFull")} onBlur={touch("descriptionFull")} />
              </Field>
            </MoreRow>

            <MoreRow icon={<Link2 aria-hidden />} title="Email, website & social" summary={linksSummary}
              open={openSections.links}
              onToggle={() => setOpenSections((o) => ({ ...o, links: !o.links }))}>
              <Field label={fieldLabel("Email", { optional: true })} htmlFor="email" helper="Customers can use this — not your login email. Empty is fine." error={visibleErrors.email}>
                <Input id="email" type="email" inputMode="email" spellCheck={false} placeholder="e.g. hello@yourshop.pk" value={form.email ?? ""} onChange={set("email")} onBlur={touch("email")} />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={fieldLabel("Website", { optional: true })} htmlFor="websiteUrl" helper="Full https link. Empty hides it." error={visibleErrors.websiteUrl}>
                  <Input id="websiteUrl" type="url" inputMode="url" spellCheck={false} placeholder="https://www.yourshop.pk" value={form.websiteUrl ?? ""} onChange={set("websiteUrl")} onBlur={touch("websiteUrl")} />
                </Field>
                {SOCIAL_FIELDS.map((field) => (
                  <Field key={field.key} label={fieldLabel(field.label, { optional: true })} htmlFor={field.key} helper="Paste the full https link. Empty hides it." error={visibleErrors[field.key]}>
                    <Input id={field.key} type="url" inputMode="url" spellCheck={false} value={form[field.key] ?? ""} onChange={set(field.key)} onBlur={touch(field.key)} />
                  </Field>
                ))}
              </div>
            </MoreRow>

            <MoreRow icon={<MessageSquareText aria-hidden />} title="Message to customers" summary={messageSummary}
              open={openSections.message}
              onToggle={() => setOpenSections((o) => ({ ...o, message: !o.message }))}>
              <Field
                label={fieldLabel("Message", { optional: true, count: counter(form.announcementText ?? "", 80) })}
                htmlFor="announcementText"
                helper="Examples: Closed on Friday · Ramadan timings: open till 2am. This does not change your opening status."
                error={visibleErrors.announcementText}
              >
                <Input id="announcementText" value={form.announcementText ?? ""} onChange={set("announcementText")} onBlur={touch("announcementText")} placeholder="e.g. Closed on Friday" />
              </Field>
              <div className="grid items-end gap-3 min-[480px]:grid-cols-2">
                <Switch checked={announcementEnabled} onChange={setAnnouncementEnabled} label="Show this message" layout="label-track-word" wordAfter={announcementEnabled ? "On" : "Off"} />
                <Field
                  label={fieldLabel("Stop showing on", { optional: true })}
                  htmlFor="announcementDate"
                  error={visibleErrors.announcementDate}
                >
                  <Input id="announcementDate" type="date" value={form.announcementDate ?? ""} onChange={set("announcementDate")} onBlur={touch("announcementDate")} />
                </Field>
              </div>
              <p className="text-sm text-muted">
                {announcementEnabled
                  ? "On: customers see the message after you save. Leave the stop date empty to keep showing it. An empty message cannot save while this is on."
                  : "Off: no message shows. An empty message is fine while this is off."}
              </p>
              {announcementEnabled &&
              announcementEndsAtUtc(form.announcementDate ?? "") !== null &&
              Date.parse(announcementEndsAtUtc(form.announcementDate ?? "")!) <= Date.now() &&
              !visibleErrors.announcementDate ? (
                <p className="text-sm font-medium text-warning" role="status">
                  This message has stopped showing — its stop date has passed, so customers do not
                  see it now. Choose a future stop date to show it again, clear the date to
                  keep showing it, or turn “Show this message” off.
                </p>
              ) : null}
            </MoreRow>
          </ShopPrototypeCard>

          <div className="min-w-0 space-y-3">
            <ShopPrototypeCard
              title="Customer sees"
              subtitle={profileDirty ? "Unsaved preview — customers still see the saved version" : "Saved version"}
              icon={<Eye aria-hidden />}
              bodyClassName="p-3.5"
            >
              <div className="overflow-hidden rounded-card border border-line">
                {form.coverUrl && showCover ? (
                  <img src={form.coverUrl} alt="" className="h-16 w-full object-cover" />
                ) : null}
                <div className="flex items-center gap-2.5 bg-[#0E4636] px-3.5 py-3 text-white">
                  {form.logoUrl ? (
                    <img src={form.logoUrl} alt="" className="h-[38px] w-[38px] shrink-0 rounded-control bg-white object-cover" />
                  ) : (
                    <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-control bg-white text-base font-extrabold text-brand">
                      {(form.name?.trim() || "?").slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="min-w-0">
                    <b className="block truncate text-[15px]">{form.name?.trim() || "Your shop name"}</b>
                    <span className="block truncate text-xs opacity-85">
                      {[businessType ? BUSINESS_LABELS[businessType] : null,
                        isPublic ? "Shop page visible" : "Shop page hidden"].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </div>
                <div className="space-y-1.5 bg-surface px-3.5 py-3 text-sm">
                  {(form.descriptionShort ?? "").trim() && !profileErrors.descriptionShort ? (
                    <p className="text-ink">{form.descriptionShort?.trim()}</p>
                  ) : null}
                  {messageShowing ? (
                    <p className="rounded-control bg-[#F7E8C8] px-2.5 py-1.5 font-semibold text-[#7A5410]">{form.announcementText?.trim()}</p>
                  ) : null}
                  {(form.phone ?? "").trim() && !profileErrors.phone ? (
                    <p className="flex items-center gap-2 text-ink"><Phone className="h-4 w-4 shrink-0 text-brand" aria-hidden />{form.phone?.trim()}</p>
                  ) : null}
                  {(form.whatsAppNumber ?? "").trim() && !profileErrors.whatsAppNumber ? (
                    <p className="flex items-center gap-2 text-ink"><MessageCircle className="h-4 w-4 shrink-0 text-brand" aria-hidden />WhatsApp {form.whatsAppNumber?.trim()}</p>
                  ) : null}
                  {(form.email ?? "").trim() && !profileErrors.email ? (
                    <p className="flex items-center gap-2 break-all text-ink"><Mail className="h-4 w-4 shrink-0 text-brand" aria-hidden />{form.email?.trim()}</p>
                  ) : null}
                  {(form.websiteUrl ?? "").trim() && !profileErrors.websiteUrl ? (
                    <p className="flex items-center gap-2 break-all text-ink"><Globe className="h-4 w-4 shrink-0 text-brand" aria-hidden />{form.websiteUrl?.trim()}</p>
                  ) : null}
                  {previewSocial.length > 0 ? (
                    <p className="flex items-center gap-2 text-ink">
                      <Link2 className="h-4 w-4 shrink-0 text-brand" aria-hidden />
                      {previewSocial.map((f) => f.label.replace(/^Your /, "").replace(/ (page )?link$/, "")).join(" · ")}
                    </p>
                  ) : null}
                  {(form.descriptionFull ?? "").trim() && !profileErrors.descriptionFull ? (
                    <p className="whitespace-pre-wrap break-words border-t border-line pt-2 text-ink">{form.descriptionFull?.trim()}</p>
                  ) : null}
                  {!isPublic ? (
                    <p className="text-xs text-muted">Your shop page is hidden, so customers cannot open it. Placed orders stay safe.</p>
                  ) : null}
                  {announcementEnabled && (form.announcementText ?? "").trim() && !messageShowing ? (
                    <p className="text-xs text-muted">The message is not showing now (empty, too long, or its stop date has passed).</p>
                  ) : null}
                </div>
              </div>
            </ShopPrototypeCard>

            <ShopPrototypeCard
              title="Shop online"
              subtitle="Your one shop address"
              icon={<Globe aria-hidden />}
            >
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-2 rounded-control border border-line bg-[#FBF9F3] px-3 py-2.5 dark:bg-surface">
                  <span className="min-w-0 flex-1">
                    <bdi className="block break-all text-sm font-bold text-ink">{shopAddress.replace(/^https?:\/\//, "")}</bdi>
                    <span className="block text-xs text-muted">Branch is chosen inside — no branch links</span>
                  </span>
                  <Button type="button" variant="outline" size="sm"
                    onClick={() => {
                      if (!navigator.clipboard) { setCopyMsg(shopAddress); return; }
                      void navigator.clipboard.writeText(shopAddress)
                        .then(() => setCopyMsg(`Shop address copied: ${shopAddress.replace(/^https?:\/\//, "")}`))
                        .catch(() => setCopyMsg(shopAddress));
                    }}>
                    <Copy className="h-4 w-4" aria-hidden /> Copy
                  </Button>
                  <a href={shopPath(s.slug)} target="_blank" rel="noreferrer"
                    className="inline-flex min-h-touch items-center rounded-control border border-line bg-surface px-3 text-sm font-semibold text-brand lg:min-h-9">
                    Open
                  </a>
                </div>
                {copyMsg ? <p role="status" className="text-xs font-semibold text-brand">{copyMsg}</p> : null}
                <div className="rounded-control border border-line bg-[#FBF9F3] px-3 py-1 dark:bg-surface">
                  <Switch
                    checked={isPublic}
                    onChange={setIsPublic}
                    ariaLabel="Shop page visible"
                    label={(
                      <span className="flex items-center gap-2.5">
                        <Eye className="h-[18px] w-[18px] shrink-0 text-brand" aria-hidden />
                        <span>
                          <b className="block text-sm text-ink">{isPublic ? "Shop page is visible" : "Shop page is hidden"}</b>
                          <span className="block text-xs font-normal text-muted">Placed orders stay safe if you hide it</span>
                        </span>
                      </span>
                    )}
                  />
                </div>
              </div>
            </ShopPrototypeCard>
          </div>
        </div>

        {profileDirty || busy ? (
          <StickyActionBar
            label="Save details"
            inset="form"
            status={
              <span className="text-sm" role="status">
                <b className="font-bold text-[#7A5410]">
                  {busy ? "Saving…" : submitted && Object.keys(fieldErr).length > 0
                    ? `${Object.keys(fieldErr).length} thing${Object.keys(fieldErr).length === 1 ? "" : "s"} to fix or clear — empty optional fields are fine`
                    : "Unsaved changes"}
                </b>{" "}
                {!busy ? <span className="text-muted">Customers still see the saved version</span> : null}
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
        ) : null}
      </div>
      {unsavedDialog}
    </div>
  );
}
