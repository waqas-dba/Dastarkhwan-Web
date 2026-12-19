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
  Field,
  PageHeader,
  SaveStatus,
  SectionCard,
  SuccessNote,
  problemMessage,
} from "@/components/shared";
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
  brandingUrlToSave,
  brandingUrlWillBeRefused,
  emailError,
  phoneError,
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
 * Shop details (redesign P2): whole-shop identity, contacts and pictures.
 * Money settings live in Orders & payments; slug/theme/domains live in
 * Online shop — one home per setting. Profile and branding are
 * separate backend saves and are labelled as such.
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
  const [businessType, setBusinessType] = useState<string>("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  const initializedFor = useRef<string | null>(null);
  const [mapOpen, setMapOpen] = useState(false);

  const profileSnapshot = (f: Form, pub: boolean, type: string) =>
    JSON.stringify({ name: f.name, descriptionShort: f.descriptionShort, descriptionFull: f.descriptionFull, phone: f.phone, whatsAppNumber: f.whatsAppNumber, email: f.email, websiteUrl: f.websiteUrl, pub, type });
  const pictureSnapshot = (f: Form) => JSON.stringify({ logoUrl: f.logoUrl ?? "", coverUrl: f.coverUrl ?? "" });
  const profileDirty = profileBaseline !== "" && profileSnapshot(form, isPublic, businessType) !== profileBaseline;
  const pictureDirty = pictureBaseline !== "" && pictureSnapshot(form) !== pictureBaseline;
  const dirty = profileDirty || pictureDirty;
  const unsavedDialog = useUnsavedGuard(dirty && !busy, !embedded);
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
      logoUrl: s.logoUrl ?? "",
      coverUrl: s.coverUrl ?? "",
    };
    const type = s.businessType == null ? "" : enumName(s.businessType, BUSINESS_TYPES);
    setForm(next);
    setIsPublic(!!s.isPublic);
    setBusinessType(type);
    setProfileBaseline(profileSnapshot(next, !!s.isPublic, type));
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
        else setPictureBaseline(pictureSnapshot(form));
        await queryClient.invalidateQueries({ queryKey: qk.store });
      } catch (e) {
        setErr(e instanceof Error && !(e as { code?: unknown }).code ? e.message : problemMessage(e));
      }
    });

  // One picture save model (UX-027): pictures save the moment they are
  // chosen/removed/linked (owner report 2026-12-15: a separate Save step
  // was easy to miss). No Save button — only a labelled retry appears
  // if an auto-save fails and the change is still unsaved.
  const savePictures = (logoUrl: string, coverUrl: string) => {
    if (!canManage) return;
    if (brandingUrlWillBeRefused(logoUrl) || brandingUrlWillBeRefused(coverUrl)) {
      setErr("Picture links must start with https:// — or upload the picture here and it will save as it is.");
      return;
    }
    void guard(async () => {
      setErr(null);
      setMsg(null);
      try {
        await storeApi.updateBranding({
          logoUrl: brandingUrlToSave(logoUrl),
          coverUrl: brandingUrlToSave(coverUrl),
        });
        setPictureBaseline(pictureSnapshot({ logoUrl, coverUrl }));
        setMsg("Pictures saved — customers can see them on your shop page now.");
        await queryClient.invalidateQueries({ queryKey: qk.store });
      } catch (e) {
        setErr(e instanceof Error && !(e as { code?: unknown }).code ? e.message : problemMessage(e));
      }
    });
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
    setFieldErr(errors);
    const first = Object.keys(errors)[0];
    if (first) document.getElementById(first)?.focus();
    return !first;
  };

  return (
    <div>
      {embedded ? null : (
        <>
          <PageHeader
            title="Shop details"
            scope="Whole shop"
            subtitle="Your shop's name, contacts and pictures — customers see these online."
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
      {profileDirty ? (
        <div className="mb-3">
          <SaveStatus state={busy ? "saving" : "unsaved"} what="Shop details" />
        </div>
      ) : null}

      <SectionCard title="Shop details" icon={<StoreIcon className="h-5 w-5 text-brand" aria-hidden />} action={<span className="text-xs font-semibold text-muted">Saves with button below</span>}>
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
        <Field label="Full description" htmlFor="descriptionFull" optional error={fieldErr.descriptionFull}>
          <Textarea id="descriptionFull" value={form.descriptionFull ?? ""} onChange={set("descriptionFull")} disabled={!canManage} />
        </Field>
        </div>
        <div className="border-t border-line pt-3">
        <h3 className="mb-1 text-sm font-bold uppercase tracking-wide text-muted">
          Customer contact
        </h3>
        <p className="mb-3 text-sm text-muted">
          These are the shop&apos;s own contact details. Each branch also has its own phone and
          opening hours — set those under Branches.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Phone number customers call" htmlFor="phone" optional error={fieldErr.phone}>
            <Input id="phone" type="tel" inputMode="tel" value={form.phone ?? ""} onChange={set("phone")} disabled={!canManage} />
          </Field>
          <Field
            label="WhatsApp number"
            htmlFor="whatsAppNumber"
            optional
            helper="Pakistani mobile number, like 0300 1234567. Placed orders are sent to this number on WhatsApp."
            error={fieldErr.whatsAppNumber}
          >
            <Input id="whatsAppNumber" type="tel" inputMode="tel" value={form.whatsAppNumber ?? ""} onChange={set("whatsAppNumber")} disabled={!canManage} />
          </Field>
          <Field label="Email" htmlFor="email" optional error={fieldErr.email}>
            <Input id="email" type="email" inputMode="email" value={form.email ?? ""} onChange={set("email")} disabled={!canManage} />
          </Field>
          <Field label="Website" htmlFor="websiteUrl" optional helper="A full secure link starting with https://" error={fieldErr.websiteUrl}>
            <Input id="websiteUrl" type="url" value={form.websiteUrl ?? ""} onChange={set("websiteUrl")} disabled={!canManage} />
          </Field>
        </div>
        </div>
        <div className="border-t border-line pt-3">
        <h3 className="mb-1 text-sm font-bold uppercase tracking-wide text-muted">
          Online visibility
        </h3>
        <Switch checked={isPublic} onChange={setIsPublic} disabled={!canManage} label="Customers can see my shop online" />
        <p className="mb-1 mt-2 text-sm text-muted">
          Money is in {s.defaultCurrency ?? "your shop currency"} · Language: English
          {s.defaultLocale ? ` (${s.defaultLocale})` : ""}. Your web address is{" "}
          <bdi className="font-semibold text-ink">/s/{s.slug}</bdi> — change it under{" "}
          <Link className="font-semibold text-brand" to="/app/store?tab=online">
            Online storefront
          </Link>
          .
        </p>
        </div>
        </div>
        {canManage ? (
          <Button
            className="mt-3"
            disabled={busy}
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
                    // Full-replace PUT: round-trip currency/locale exactly.
                    defaultCurrency: s.defaultCurrency ?? "PKR",
                    defaultLocale: s.defaultLocale ?? "en-PK",
                    isPublic,
                    businessType: businessType ? enumIndex(BUSINESS_TYPES, businessType) : null,
                    expectedConcurrencyStamp: s.concurrencyStamp ?? null,
                  }),
                "Shop details saved.",
                "profile",
              );
            }}
          >
            {busy ? "Saving…" : "Save shop details"}
          </Button>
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

      <SectionCard title="Pictures" action={<span className="text-xs font-semibold text-success">Auto-saved</span>}>
        <p className="mb-4 text-sm text-muted">
          Pictures save by themselves — choose, remove or paste a link and it is saved straight
          away; there is no Save button for pictures. If you paste a link, it must be a secure
          link starting with https://.
        </p>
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
                savePictures(next, form.coverUrl ?? "");
              }}
              disabled={!canManage}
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
                savePictures(form.logoUrl ?? "", next);
              }}
              disabled={!canManage}
              previewClassName="aspect-[3/1] w-full rounded-card object-cover"
            />
          </div>
        </div>
        <CoverVisibility canManage={canManage} />
        {canManage && pictureDirty && !busy ? (
          <div className="mt-4">
            <p className="mb-2 text-sm font-medium text-warning" role="alert">
              The last picture change did not finish saving.
            </p>
            <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              if (brandingUrlWillBeRefused(form.logoUrl) || brandingUrlWillBeRefused(form.coverUrl)) {
                setErr("Picture links must start with https:// — or upload the picture here and it will save as it is.");
                return;
              }
              void run(
                () =>
                  storeApi.updateBranding({
                    logoUrl: brandingUrlToSave(form.logoUrl),
                    coverUrl: brandingUrlToSave(form.coverUrl),
                  }),
                "Pictures saved.",
                "pictures",
              );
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
