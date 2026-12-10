import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, PartyPopper } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Switch, SkeletonPage } from "@/components/ui/misc";
import { Field, ErrorState, SuccessNote, problemMessage } from "@/components/shared";
import { setTenantSession } from "@/lib/auth/session";
import { BUSINESS_TYPES, enumIndex } from "@/lib/enums";
import { enumName } from "@/lib/utils";
import { storeApi } from "@/features/store-admin/api";
import { catalogApi } from "@/features/catalog/api";
import { subscriptionApi } from "@/features/subscription/api";
import { onboardingApi } from "./api";
import {
  isPlausiblePhone,
  PHONE_INVALID_MESSAGE,
  PHONE_REQUIRED_MESSAGE,
  WHATSAPP_INVALID_MESSAGE,
} from "./validation";

const TOTAL_STEPS = 8;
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

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

/**
 * Onboarding wizard — one meaningful task per step, each step saves before
 * moving on. There is no draft API: completed steps are real saved records,
 * so leaving and coming back resumes at the first unfinished step, derived
 * from the API state (business? store? branch? menu item?).
 *
 * Steps are safe to re-enter: Back → Continue never re-creates a record.
 * Each Continue first validates the step's fields (field-level messages,
 * no advance on invalid data), then UPDATES the saved record when one
 * already exists (store profile/slug, branch, hours, channels are PUTs;
 * step 1 skips its create when a business exists; step 7 reuses the
 * product it already created and skips re-adding it to the menu).
 */
export default function OnboardingPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: ["onboarding", "status"], queryFn: onboardingApi.status });
  const store = useQuery({ queryKey: ["store"], queryFn: storeApi.getStore });
  const branches = useQuery({ queryKey: ["store", "branches"], queryFn: storeApi.listBranches });
  const defaultMenu = useQuery({
    queryKey: ["catalog", "menus", "default"],
    queryFn: catalogApi.getDefaultMenu,
    enabled: !!store.data,
  });
  const menuDetail = useQuery({
    queryKey: ["catalog", "menus", "detail", defaultMenu.data?.id],
    queryFn: () => catalogApi.getMenu(defaultMenu.data!.id),
    enabled: !!defaultMenu.data?.id,
  });
  const [step, setStep] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Field-level validation messages, keyed by field id. A step's Continue
  // validates FIRST and only advances when this stays empty for its fields.
  const [errors, setErrors] = useState<Record<string, string>>({});
  const clearError = (id: string) =>
    setErrors((prev) => {
      if (!(id in prev)) return prev;
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });

  // form state
  const [businessName, setBusinessName] = useState("");
  const [storeName, setStoreName] = useState("");
  const [slug, setSlug] = useState("");
  const [businessType, setBusinessType] = useState("");
  const [phone, setPhone] = useState("");
  const [whatsApp, setWhatsApp] = useState("");
  const [sameAsMine, setSameAsMine] = useState(true);
  const [branchName, setBranchName] = useState("Main Branch");
  const [city, setCity] = useState("");
  const [district, setDistrict] = useState("");
  const [province, setProvince] = useState("");
  const [street, setStreet] = useState("");
  const [openTime, setOpenTime] = useState("09:00");
  const [closeTime, setCloseTime] = useState("23:00");
  const [channels, setChannels] = useState({ takeaway: true, delivery: false, dineIn: false, whatsApp: false });
  const [itemName, setItemName] = useState("");
  const [itemPrice, setItemPrice] = useState("");
  // The product created by step 7 in this session: if a later call in the
  // step fails and the user retries, reuse it instead of adding a duplicate.
  const [createdItemId, setCreatedItemId] = useState<string | null>(null);

  const existingBusiness = status.data?.tenants?.[0];
  const branch = branches.data?.items[0];

  // Prefill each step's fields from the saved records, once, so going Back
  // (or returning later) shows what is already saved instead of blank boxes
  // that invite a conflicting re-create.
  const prefilled = useRef({ business: false, store: false, contacts: false, branch: false, hours: false });
  useEffect(() => {
    if (!prefilled.current.business && existingBusiness) {
      prefilled.current.business = true;
      setBusinessName(existingBusiness.name);
    }
  }, [existingBusiness]);
  useEffect(() => {
    if (!prefilled.current.store && store.data) {
      prefilled.current.store = true;
      setStoreName(store.data.name);
      setSlug(store.data.slug);
      if (store.data.businessType != null) {
        setBusinessType(enumName(store.data.businessType, BUSINESS_TYPES));
      }
    }
  }, [store.data]);
  useEffect(() => {
    if (!prefilled.current.contacts && store.data) {
      prefilled.current.contacts = true;
      setPhone(store.data.phone ?? "");
      setWhatsApp(store.data.whatsAppNumber ?? "");
    }
  }, [store.data]);
  useEffect(() => {
    if (!prefilled.current.branch && branch) {
      prefilled.current.branch = true;
      setBranchName(branch.name);
      const a = branch.address ?? {};
      setCity(a.city ?? "");
      setDistrict(a.district ?? "");
      setProvince(a.province ?? "");
      setStreet(a.street ?? "");
      // Channels too: without this, re-entering step 6 showed the defaults
      // (takeaway only) and Save silently turned saved channels off.
      setChannels({
        takeaway: branch.takeawayEnabled,
        delivery: branch.deliveryEnabled,
        dineIn: branch.dineInEnabled,
        whatsApp: branch.whatsAppOrderingEnabled,
      });
    }
  }, [branch]);
  // Hours likewise: show the saved first interval, not the 09:00–23:00
  // defaults, so Back → Save cannot silently overwrite real hours.
  useEffect(() => {
    if (prefilled.current.hours || !branch) return;
    prefilled.current.hours = true;
    void storeApi
      .getHours(branch.id)
      .then((h) => {
        const first = h.weekly.find((d) => d.intervals.length > 0)?.intervals[0];
        if (first) {
          setOpenTime(first.opensAt.slice(0, 5));
          setCloseTime(first.closesAt.slice(0, 5));
        }
      })
      .catch(() => undefined);
  }, [branch]);

  useEffect(() => {
    if (step !== null) return;
    if (status.isLoading || store.isLoading) return;
    const hasBusiness = (status.data?.tenants?.length ?? 0) > 0;
    if (!hasBusiness) setStep(1);
    else if (store.isError || !store.data) setStep(2);
    else if (!branches.data) return; // wait for the branch list before deciding
    else if (branches.data.items.length === 0) setStep(4);
    // Wait until the menu queries have SETTLED (fetched or errored) before
    // deciding between steps 7 and 8: a disabled/not-yet-started query
    // reports isLoading=false with no data, and reading it early would
    // strand a finished user back on step 7 after every refresh.
    else if (!defaultMenu.isFetched && !defaultMenu.isError) return;
    else if (defaultMenu.data && !menuDetail.isFetched && !menuDetail.isError) return;
    else if ((menuDetail.data?.items?.length ?? 0) > 0) setStep(8);
    else setStep(7);
  }, [step, status.isLoading, status.data, store.isLoading, store.data, store.isError, branches.data, defaultMenu.isFetched, defaultMenu.isError, defaultMenu.data, menuDetail.isFetched, menuDetail.isError, menuDetail.data]);

  const fail = (e: unknown) => {
    setErr(problemMessage(e));
    setBusy(false);
  };

  const next = async (fn: () => Promise<void>, to: number) => {
    setErr(null);
    setBusy(true);
    try {
      await fn();
      setBusy(false);
      setStep(to);
    } catch (e) {
      fail(e);
    }
  };

  if (step === null) return <SkeletonPage />;

  return (
    <div className="mx-auto w-full max-w-xl">
      <div className="mb-6" aria-label={`Step ${step} of ${TOTAL_STEPS}`}>
        <div className="mb-1 flex justify-between text-sm text-muted">
          <span>
            Step {step} of {TOTAL_STEPS}
          </span>
          <span>{Math.round((step / TOTAL_STEPS) * 100)}%</span>
        </div>
        <div className="h-2 rounded-full bg-line">
          <div className="h-2 rounded-full bg-brand transition-all" style={{ width: `${(step / TOTAL_STEPS) * 100}%` }} />
        </div>
      </div>
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}

      {step === 1 ? (
        <section>
          <h1 className="mb-2 text-2xl font-semibold">Let&apos;s set up your restaurant</h1>
          <p className="mb-4 text-muted">
            We will do it together, one small step at a time. You will need: your shop&apos;s name and a phone number customers can call.
            Your free trial starts by itself — you do not choose a plan now.
          </p>
          <Field label="Your business name" htmlFor="obBusiness" helper="The name of your company or family business." error={errors.obBusiness}>
            <Input
              id="obBusiness"
              value={businessName}
              onChange={(e) => {
                setBusinessName(e.target.value);
                clearError("obBusiness");
              }}
              placeholder="e.g. Khan Foods"
            />
          </Field>
          <Button
            size="lg"
            className="w-full"
            disabled={busy}
            onClick={() => {
              // Validate first, then advance. Re-entering this step with a
              // business already created just continues — the create call is
              // never repeated (the backend returns the existing business
              // anyway, but there is nothing new to save).
              if (!businessName.trim()) {
                setErrors((p) => ({ ...p, obBusiness: "Please write your business name." }));
                return;
              }
              if (existingBusiness) {
                setStep(2);
                return;
              }
              void next(async () => {
                const res = await onboardingApi.createBusiness(businessName.trim());
                const accessToken = res.accessToken as string | undefined;
                if (accessToken) {
                  setTenantSession({
                    accessToken,
                    user: (res.user as never) ?? { id: "", email: "" },
                  });
                  queryClient.clear();
                }
                await queryClient.invalidateQueries({ queryKey: ["onboarding", "status"] });
              }, 2);
            }}
          >
            {busy ? "Please wait…" : "Continue"}
          </Button>
        </section>
      ) : null}

      {step === 2 ? (
        <section>
          <h1 className="mb-2 text-2xl font-semibold">Your restaurant</h1>
          <p className="mb-4 text-muted">This is the name customers will see.</p>
          <Field label="Restaurant name" htmlFor="obStore" error={errors.obStore}>
            <Input
              id="obStore"
              value={storeName}
              onChange={(e) => {
                setStoreName(e.target.value);
                clearError("obStore");
                // Keep the menu address following the name until the user
                // edits the address itself (or a store already exists).
                if (!store.data) {
                  setSlug(slugify(e.target.value));
                  clearError("obSlug");
                }
              }}
              placeholder="e.g. Ahmed's Kitchen"
            />
          </Field>
          <Field
            label="Kind of business"
            htmlFor="obType"
            helper="Needed before your shop can open for orders."
            error={errors.obType}
          >
            <Select
              id="obType"
              value={businessType}
              onChange={(e) => {
                setBusinessType(e.target.value);
                clearError("obType");
              }}
            >
              <option value="">Choose…</option>
              {BUSINESS_TYPES.map((b) => (
                <option key={b} value={b}>{BUSINESS_LABELS[b]}</option>
              ))}
            </Select>
          </Field>
          <Field label="Your restaurant's online menu address" htmlFor="obSlug" helper="Customers open this address to see your menu and order. You can change it later — old printed links keep working." error={errors.obSlug}>
            <div className="flex items-center gap-1">
              <span className="text-muted">/s/</span>
              <Input
                id="obSlug"
                value={slug}
                onChange={(e) => {
                  setSlug(e.target.value);
                  clearError("obSlug");
                }}
              />
            </div>
          </Field>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setStep(1)}>Back</Button>
            <Button
              size="lg"
              className="flex-1"
              disabled={busy}
              onClick={() => {
                // Validate first, then advance.
                const name = storeName.trim();
                const wantedSlug = slugify(slug || name);
                const errs: Record<string, string> = {};
                if (!name) errs.obStore = "Please write your restaurant's name.";
                // The backend refuses to open (activate) a shop with no
                // business type, so it is required HERE, at its own step —
                // not discovered later as a mystery failure.
                if (!businessType) errs.obType = "Please choose the kind of business. Your shop cannot open for orders without it.";
                if (wantedSlug.length < 3) {
                  errs.obSlug = "Your menu address needs at least 3 letters or numbers.";
                }
                setErrors((p) => ({ ...p, ...errs }));
                if (Object.keys(errs).length > 0) return;
                void next(async () => {
                  const existing = store.data;
                  if (existing) {
                    // Re-entering the step (Back → Continue, or a refresh):
                    // a tenant owns exactly one store, so UPDATE the saved
                    // store instead of creating a second one.
                    await storeApi.updateProfile({
                      name,
                      descriptionShort: existing.descriptionShort ?? null,
                      descriptionFull: existing.descriptionFull ?? null,
                      phone: existing.phone ?? null,
                      whatsAppNumber: existing.whatsAppNumber ?? null,
                      email: existing.email ?? null,
                      websiteUrl: existing.websiteUrl ?? null,
                      defaultCurrency: existing.defaultCurrency ?? "PKR",
                      defaultLocale: existing.defaultLocale ?? "en-PK",
                      isPublic: true,
                      businessType: businessType
                        ? enumIndex(BUSINESS_TYPES, businessType)
                        : existing.businessType == null
                          ? null
                          : enumIndex(BUSINESS_TYPES, enumName(existing.businessType, BUSINESS_TYPES)),
                    });
                    if (wantedSlug !== existing.slug) {
                      await storeApi.changeSlug(wantedSlug);
                    }
                  } else {
                    const created = await storeApi.createStore({ name, slug: wantedSlug || null });
                    if (businessType) {
                      await storeApi.updateProfile({
                        name: created.name,
                        descriptionShort: null,
                        descriptionFull: null,
                        phone: null,
                        whatsAppNumber: null,
                        email: null,
                        websiteUrl: null,
                        defaultCurrency: "PKR",
                        defaultLocale: "en-PK",
                        isPublic: true,
                        businessType: enumIndex(BUSINESS_TYPES, businessType),
                      });
                    }
                  }
                  await queryClient.invalidateQueries({ queryKey: ["store"] });
                }, 3);
              }}
            >
              {busy ? "Please wait…" : "Continue"}
            </Button>
          </div>
        </section>
      ) : null}

      {step === 3 ? (
        <section>
          <h1 className="mb-2 text-2xl font-semibold">How can customers reach you?</h1>
          <p className="mb-4 text-muted">These numbers are shown to customers on your menu page. They are your shop&apos;s own numbers.</p>
          <Switch checked={sameAsMine} onChange={setSameAsMine} label="Same as my own mobile number" />
          <Field label="Phone number customers call" htmlFor="obPhone" error={errors.obPhone}>
            <Input
              id="obPhone"
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value);
                clearError("obPhone");
              }}
              placeholder="0300 1234567"
            />
          </Field>
          <Field label="WhatsApp number" htmlFor="obWa" optional error={errors.obWa}>
            <Input
              id="obWa"
              type="tel"
              inputMode="tel"
              value={whatsApp}
              onChange={(e) => {
                setWhatsApp(e.target.value);
                clearError("obWa");
              }}
              placeholder="Same as phone, if you like"
            />
          </Field>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setStep(2)}>Back</Button>
            <Button
              size="lg"
              className="flex-1"
              disabled={busy}
              onClick={() => {
                // Validate the numbers FIRST, at this step, before saving or
                // advancing — an invalid number must never travel further.
                const errs: Record<string, string> = {};
                if (!phone.trim()) errs.obPhone = PHONE_REQUIRED_MESSAGE;
                else if (!isPlausiblePhone(phone)) errs.obPhone = PHONE_INVALID_MESSAGE;
                if (whatsApp.trim() && !isPlausiblePhone(whatsApp)) errs.obWa = WHATSAPP_INVALID_MESSAGE;
                setErrors((p) => ({ ...p, ...errs }));
                if (Object.keys(errs).length > 0) return;
                void next(async () => {
                  const s = store.data;
                  if (!s) throw new Error("Store missing");
                  await storeApi.updateProfile({
                    name: s.name,
                    descriptionShort: s.descriptionShort ?? null,
                    descriptionFull: s.descriptionFull ?? null,
                    phone: phone.trim(),
                    whatsAppNumber: whatsApp.trim() || phone.trim(),
                    email: s.email ?? null,
                    websiteUrl: s.websiteUrl ?? null,
                    defaultCurrency: s.defaultCurrency ?? "PKR",
                    defaultLocale: s.defaultLocale ?? "en-PK",
                    isPublic: true,
                    businessType: s.businessType == null ? null : enumIndex(BUSINESS_TYPES, enumName(s.businessType, BUSINESS_TYPES)),
                  });
                  await queryClient.invalidateQueries({ queryKey: ["store"] });
                }, 4);
              }}
            >
              {busy ? "Please wait…" : "Continue"}
            </Button>
          </div>
          <span className="sr-only">{sameAsMine ? "same" : ""}</span>
        </section>
      ) : null}

      {step === 4 ? (
        <section>
          <h1 className="mb-2 text-2xl font-semibold">Your main branch</h1>
          <p className="mb-4 text-muted">A branch is one place where your restaurant works. Most shops start with one.</p>
          <Field label="Branch name" htmlFor="obBranch" error={errors.obBranch}>
            <Input
              id="obBranch"
              value={branchName}
              onChange={(e) => {
                setBranchName(e.target.value);
                clearError("obBranch");
              }}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="City" htmlFor="obCity" error={errors.obCity}><Input id="obCity" value={city} onChange={(e) => { setCity(e.target.value); clearError("obCity"); }} /></Field>
            <Field label="District" htmlFor="obDistrict" error={errors.obDistrict}><Input id="obDistrict" value={district} onChange={(e) => { setDistrict(e.target.value); clearError("obDistrict"); }} /></Field>
            <Field label="Province / Region" htmlFor="obProvince" error={errors.obProvince}><Input id="obProvince" value={province} onChange={(e) => { setProvince(e.target.value); clearError("obProvince"); }} placeholder="e.g. Punjab, AJK" /></Field>
            <Field label="Street" htmlFor="obStreet" error={errors.obStreet}><Input id="obStreet" value={street} onChange={(e) => { setStreet(e.target.value); clearError("obStreet"); }} /></Field>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setStep(3)}>Back</Button>
            <Button
              size="lg"
              className="flex-1"
              disabled={busy}
              onClick={() => {
                // Validate first, then advance. The server accepts an
                // address only as a complete set (province, district, city,
                // street) — a half-filled address is stopped HERE, at the
                // field, not by a server error after Continue.
                const errs: Record<string, string> = {};
                if (!branchName.trim()) errs.obBranch = "Please write your branch name.";
                const addressTouched = Boolean(city || district || province || street);
                if (addressTouched) {
                  const need = "Please complete the address, or clear all four boxes.";
                  if (!city.trim()) errs.obCity = need;
                  if (!district.trim()) errs.obDistrict = need;
                  if (!province.trim()) errs.obProvince = need;
                  if (!street.trim()) errs.obStreet = need;
                }
                setErrors((p) => ({ ...p, ...errs }));
                if (Object.keys(errs).length > 0) return;
                void next(async () => {
                  const address = addressTouched
                    ? {
                        country: "PK",
                        province: province.trim(),
                        district: district.trim(),
                        city: city.trim(),
                        locality: null,
                        street: street.trim(),
                        building: null,
                        landmark: null,
                        postalCode: null,
                      }
                    : null;
                  if (branch) {
                    // Re-entering the step: update the saved branch instead
                    // of creating a second one.
                    await storeApi.updateBranch(branch.id, {
                      name: branchName.trim(),
                      phone: branch.phone ?? null,
                      whatsAppNumber: branch.whatsAppNumber ?? null,
                      email: branch.email ?? null,
                      timezone: branch.timezone || "Asia/Karachi",
                    });
                    if (address) await storeApi.updateAddress(branch.id, address);
                  } else {
                    await storeApi.createBranch({
                      name: branchName.trim(),
                      code: null,
                      phone: null,
                      whatsAppNumber: null,
                      email: null,
                      address,
                      latitude: null,
                      longitude: null,
                      timezone: "Asia/Karachi",
                    });
                  }
                  await queryClient.invalidateQueries({ queryKey: ["store", "branches"] });
                }, 5);
              }}
            >
              {busy ? "Please wait…" : "Continue"}
            </Button>
          </div>
        </section>
      ) : null}

      {step === 5 ? (
        <section>
          <h1 className="mb-2 text-2xl font-semibold">Opening hours</h1>
          <p className="mb-4 text-muted">When are you open? We will set the same hours for every day — you can change single days later in branch settings.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="You open at" htmlFor="obOpen" error={errors.obOpen}><Input id="obOpen" type="time" value={openTime} onChange={(e) => { setOpenTime(e.target.value); clearError("obOpen"); clearError("obClose"); }} /></Field>
            <Field label="You close at" htmlFor="obClose" error={errors.obClose}><Input id="obClose" type="time" value={closeTime} onChange={(e) => { setCloseTime(e.target.value); clearError("obOpen"); clearError("obClose"); }} /></Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setStep(4)}>Back</Button>
            <Button variant="ghost" onClick={() => setStep(6)}>Skip for now</Button>
            <Button
              size="lg"
              className="flex-1"
              disabled={busy || !branch}
              onClick={() => {
                // Validate first, then advance.
                const errs: Record<string, string> = {};
                if (!openTime) errs.obOpen = "Please set your opening time.";
                if (!closeTime) errs.obClose = "Please set your closing time.";
                if (openTime && closeTime && openTime === closeTime) {
                  errs.obClose = "Closing time must be different from opening time.";
                }
                setErrors((p) => ({ ...p, ...errs }));
                if (Object.keys(errs).length > 0) return;
                void next(async () => {
                  if (!branch) return;
                  await storeApi.updateHours(
                    branch.id,
                    [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, intervals: [{ opensAt: openTime, closesAt: closeTime }] })),
                  );
                }, 6);
              }}
            >
              {busy ? "Please wait…" : "Save and continue"}
            </Button>
          </div>
          <p className="mt-2 text-sm text-warning">If you skip, customers will see your shop as closed until you set hours.</p>
        </section>
      ) : null}

      {step === 6 ? (
        <section>
          <h1 className="mb-2 text-2xl font-semibold">How can customers order?</h1>
          <p className="mb-4 text-muted">Turn on the ways that suit your shop. If a way is not in your plan, we will tell you here.</p>
          <Switch checked={channels.takeaway} onChange={(v) => setChannels((c) => ({ ...c, takeaway: v }))} label="Takeaway — order and collect" />
          <Switch checked={channels.delivery} onChange={(v) => setChannels((c) => ({ ...c, delivery: v }))} label="Delivery — you deliver" />
          <Switch checked={channels.dineIn} onChange={(v) => setChannels((c) => ({ ...c, dineIn: v }))} label="Dine-in — order at the table" />
          <Switch checked={channels.whatsApp} onChange={(v) => setChannels((c) => ({ ...c, whatsApp: v }))} label="WhatsApp — customers can message you" />
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setStep(5)}>Back</Button>
            <Button variant="ghost" onClick={() => setStep(7)}>Skip for now</Button>
            <Button
              size="lg"
              className="flex-1"
              disabled={busy || !branch}
              onClick={() =>
                void next(async () => {
                  if (!branch) return;
                  await storeApi.updateChannels(branch.id, {
                    dineInEnabled: channels.dineIn,
                    takeawayEnabled: channels.takeaway,
                    whatsAppOrderingEnabled: channels.whatsApp,
                    deliveryEnabled: channels.delivery,
                  });
                }, 7)
              }
            >
              {busy ? "Please wait…" : "Save and continue"}
            </Button>
          </div>
        </section>
      ) : null}

      {step === 7 ? (
        <FirstItemStep
          busy={busy}
          itemName={itemName}
          itemPrice={itemPrice}
          errors={errors}
          onItemName={(v) => {
            setItemName(v);
            clearError("obItem");
          }}
          onItemPrice={(v) => {
            setItemPrice(v);
            clearError("obPrice");
          }}
          onBack={() => setStep(6)}
          onDone={(skip) => {
            // Validate first, then advance.
            if (!skip) {
              const errs: Record<string, string> = {};
              if (!itemName.trim()) errs.obItem = "Please write the item's name.";
              if (itemPrice.trim() !== "") {
                const price = Number(itemPrice);
                if (!Number.isFinite(price) || price < 0) {
                  errs.obPrice = "Write the price as a number, like 450 — or leave it empty.";
                }
              }
              setErrors((p) => ({ ...p, ...errs }));
              if (Object.keys(errs).length > 0) return;
            }
            void next(async () => {
              if (!skip && itemName.trim()) {
                // Reuse the product if a previous attempt in this session
                // already created it (a later call failed) — never add the
                // same first item twice.
                let productId = createdItemId;
                if (!productId) {
                  const product = await catalogApi.createProduct({
                    name: itemName.trim(),
                    nameUrdu: null,
                    description: null,
                    descriptionUrdu: null,
                    imageUrl: null,
                    basePrice: itemPrice === "" ? null : Number(itemPrice),
                    currency: "PKR",
                    prepNotes: null,
                  });
                  productId = product.id;
                  setCreatedItemId(product.id);
                }
                const menu = await catalogApi.getDefaultMenu();
                const detail = await catalogApi.getMenu(menu.id);
                if (!detail.items.some((i) => i.productId === productId)) {
                  // Append after the foods already on the menu. A hard-coded
                  // 0 for every item is what broke up/down reordering.
                  const ungrouped = detail.items.filter((i) => (i.sectionId ?? null) === null);
                  const displayOrder =
                    ungrouped.length === 0 ? 0 : Math.max(...ungrouped.map((i) => i.displayOrder)) + 1;
                  await catalogApi.addItem(menu.id, {
                    productId,
                    sectionId: null,
                    price: null,
                    description: null,
                    descriptionUrdu: null,
                    displayOrder,
                    isAvailable: true,
                    dineIn: true,
                    takeaway: true,
                    whatsAppOrdering: true,
                    delivery: true,
                  });
                }
                await catalogApi.publishMenu(menu.id);
                await queryClient.invalidateQueries({ queryKey: ["catalog", "menus"] });
              }
            }, 8);
          }}
        />
      ) : null}

      {step === 8 ? <FinishStep slug={store.data?.slug ?? slug} onGo={() => navigate("/app", { replace: true })} /> : null}
    </div>
  );
}

function FirstItemStep({
  busy,
  itemName,
  itemPrice,
  errors,
  onItemName,
  onItemPrice,
  onBack,
  onDone,
}: {
  busy: boolean;
  itemName: string;
  itemPrice: string;
  errors: Record<string, string>;
  onItemName: (v: string) => void;
  onItemPrice: (v: string) => void;
  onBack: () => void;
  onDone: (skip: boolean) => void;
}) {
  return (
    <section>
      <h1 className="mb-2 text-2xl font-semibold">Add your first food item</h1>
      <p className="mb-4 text-muted">Just one to start — you can add the rest of your menu after. We will put your menu live with this item.</p>
      <Field label="Item name" htmlFor="obItem" error={errors.obItem}>
        <Input id="obItem" value={itemName} onChange={(e) => onItemName(e.target.value)} placeholder="e.g. Chicken Burger" />
      </Field>
      <Field label="Price (Rs)" htmlFor="obPrice" error={errors.obPrice}>
        <Input id="obPrice" type="number" inputMode="decimal" min={0} value={itemPrice} onChange={(e) => onItemPrice(e.target.value)} placeholder="e.g. 450" />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={onBack}>Back</Button>
        <Button variant="ghost" onClick={() => onDone(true)}>Skip for now</Button>
        <Button size="lg" className="flex-1" disabled={busy} onClick={() => onDone(false)}>
          {busy ? "Please wait…" : "Add and finish"}
        </Button>
      </div>
    </section>
  );
}

function FinishStep({ slug, onGo }: { slug: string; onGo: () => void }) {
  const sub = useQuery({ queryKey: ["subscription", "current"], queryFn: subscriptionApi.current });
  const s = sub.data;
  return (
    <section className="text-center">
      <PartyPopper className="mx-auto mb-3 h-12 w-12 text-brand" aria-hidden />
      <h1 className="mb-2 text-2xl font-semibold">Your restaurant is ready!</h1>
      <p className="mb-4 text-muted">Customers can find you at your online menu address:</p>
      <p className="mb-4">
        <a href={`/s/${slug}`} target="_blank" rel="noreferrer" className="text-lg font-bold text-brand">
          /s/{slug}
        </a>
      </p>
      {s ? (
        <div className="mb-4 rounded-xl border border-line bg-surface p-4 text-start">
          <p className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="h-5 w-5 text-success" aria-hidden /> Your free trial is on
          </p>
          <p className="mt-1 text-sm text-muted">
            Plan: {s.planName}
            {s.trialEndsAtUtc ? ` · trial ends ${new Date(s.trialEndsAtUtc).toLocaleDateString("en-PK")}` : ""}
            {s.currentPeriodEndsAtUtc ? ` · paid until ${new Date(s.currentPeriodEndsAtUtc).toLocaleDateString("en-PK")}` : ""}
          </p>
          <p className="mt-1 text-sm text-muted">
            When the trial ends, your shop pauses until you choose a plan. See plans any time under “Plan &amp; bills”.
          </p>
        </div>
      ) : (
        <SuccessNote>Your free trial has started. You can see your plan any time under “Plan &amp; bills”.</SuccessNote>
      )}
      <div className="mt-4 flex flex-col gap-2">
        <a href={`/s/${slug}`} target="_blank" rel="noreferrer">
          <Button variant="outline" className="w-full">See my shop as customers see it</Button>
        </a>
        <Button size="lg" className="w-full" onClick={onGo}>
          Go to my restaurant home
        </Button>
        <Link to="/pricing" className="text-sm font-semibold text-brand">
          See the plans
        </Link>
      </div>
    </section>
  );
}
