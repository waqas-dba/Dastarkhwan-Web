import { useEffect, useState } from "react";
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
 * from the API state (business? store? branch?).
 */
export default function OnboardingPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: ["onboarding", "status"], queryFn: onboardingApi.status });
  const store = useQuery({ queryKey: ["store"], queryFn: storeApi.getStore });
  const branches = useQuery({ queryKey: ["store", "branches"], queryFn: storeApi.listBranches });
  const [step, setStep] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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

  useEffect(() => {
    if (step !== null) return;
    if (status.isLoading || store.isLoading) return;
    const hasBusiness = (status.data?.tenants?.length ?? 0) > 0;
    if (!hasBusiness) setStep(1);
    else if (store.isError || !store.data) setStep(2);
    else if (branches.data && branches.data.items.length === 0) setStep(4);
    else setStep(7);
  }, [step, status.isLoading, status.data, store.isLoading, store.data, store.isError, branches.data]);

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
  const branch = branches.data?.items[0];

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
          <Field label="Your business name" htmlFor="obBusiness" helper="The name of your company or family business.">
            <Input id="obBusiness" value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="e.g. Khan Foods" />
          </Field>
          <Button
            size="lg"
            className="w-full"
            disabled={busy || !businessName.trim()}
            onClick={() =>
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
              }, 2)
            }
          >
            {busy ? "Please wait…" : "Continue"}
          </Button>
        </section>
      ) : null}

      {step === 2 ? (
        <section>
          <h1 className="mb-2 text-2xl font-semibold">Your restaurant</h1>
          <p className="mb-4 text-muted">This is the name customers will see.</p>
          <Field label="Restaurant name" htmlFor="obStore">
            <Input
              id="obStore"
              value={storeName}
              onChange={(e) => {
                setStoreName(e.target.value);
                setSlug(slugify(e.target.value));
              }}
              placeholder="e.g. Ahmed's Kitchen"
            />
          </Field>
          <Field label="Kind of business" htmlFor="obType" optional>
            <Select id="obType" value={businessType} onChange={(e) => setBusinessType(e.target.value)}>
              <option value="">Choose…</option>
              {BUSINESS_TYPES.map((b) => (
                <option key={b} value={b}>{BUSINESS_LABELS[b]}</option>
              ))}
            </Select>
          </Field>
          <Field label="Your restaurant's online menu address" htmlFor="obSlug" helper="Customers open this address to see your menu and order. You can change it later — old printed links keep working.">
            <div className="flex items-center gap-1">
              <span className="text-muted">/s/</span>
              <Input id="obSlug" value={slug} onChange={(e) => setSlug(e.target.value)} />
            </div>
          </Field>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setStep(1)}>Back</Button>
            <Button
              size="lg"
              className="flex-1"
              disabled={busy || !storeName.trim()}
              onClick={() =>
                void next(async () => {
                  const created = await storeApi.createStore({ name: storeName.trim(), slug: slug || null });
                  if (businessType) {
                    await storeApi
                      .updateProfile({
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
                      })
                      .catch(() => undefined);
                  }
                  await queryClient.invalidateQueries({ queryKey: ["store"] });
                }, 3)
              }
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
          <Field label="Phone number customers call" htmlFor="obPhone">
            <Input id="obPhone" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0300 1234567" />
          </Field>
          <Field label="WhatsApp number" htmlFor="obWa" optional>
            <Input id="obWa" type="tel" inputMode="tel" value={whatsApp} onChange={(e) => setWhatsApp(e.target.value)} placeholder="Same as phone, if you like" />
          </Field>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setStep(2)}>Back</Button>
            <Button
              size="lg"
              className="flex-1"
              disabled={busy || !phone.trim()}
              onClick={() =>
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
                }, 4)
              }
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
          <Field label="Branch name" htmlFor="obBranch">
            <Input id="obBranch" value={branchName} onChange={(e) => setBranchName(e.target.value)} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="City" htmlFor="obCity"><Input id="obCity" value={city} onChange={(e) => setCity(e.target.value)} /></Field>
            <Field label="District" htmlFor="obDistrict"><Input id="obDistrict" value={district} onChange={(e) => setDistrict(e.target.value)} /></Field>
            <Field label="Province / Region" htmlFor="obProvince"><Input id="obProvince" value={province} onChange={(e) => setProvince(e.target.value)} placeholder="e.g. Punjab, AJK" /></Field>
            <Field label="Street" htmlFor="obStreet"><Input id="obStreet" value={street} onChange={(e) => setStreet(e.target.value)} /></Field>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setStep(3)}>Back</Button>
            <Button
              size="lg"
              className="flex-1"
              disabled={busy || !branchName.trim()}
              onClick={() =>
                void next(async () => {
                  await storeApi.createBranch({
                    name: branchName.trim(),
                    code: null,
                    phone: null,
                    whatsAppNumber: null,
                    email: null,
                    address:
                      city || district || province || street
                        ? {
                            country: "Pakistan",
                            province: province || null,
                            district: district || null,
                            city: city || null,
                            locality: null,
                            street: street || null,
                            building: null,
                            landmark: null,
                            postalCode: null,
                          }
                        : null,
                    latitude: null,
                    longitude: null,
                    timezone: "Asia/Karachi",
                  });
                  await queryClient.invalidateQueries({ queryKey: ["store", "branches"] });
                }, 5)
              }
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
            <Field label="You open at" htmlFor="obOpen"><Input id="obOpen" type="time" value={openTime} onChange={(e) => setOpenTime(e.target.value)} /></Field>
            <Field label="You close at" htmlFor="obClose"><Input id="obClose" type="time" value={closeTime} onChange={(e) => setCloseTime(e.target.value)} /></Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setStep(4)}>Back</Button>
            <Button variant="ghost" onClick={() => setStep(6)}>Skip for now</Button>
            <Button
              size="lg"
              className="flex-1"
              disabled={busy || !branch}
              onClick={() =>
                void next(async () => {
                  if (!branch) return;
                  await storeApi.updateHours(
                    branch.id,
                    [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, intervals: [{ opensAt: openTime, closesAt: closeTime }] })),
                  );
                }, 6)
              }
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
          setItemName={setItemName}
          setItemPrice={setItemPrice}
          onBack={() => setStep(6)}
          onDone={(skip) =>
            void next(async () => {
              if (!skip && itemName.trim()) {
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
                const menu = await catalogApi.getDefaultMenu();
                await catalogApi.addItem(menu.id, {
                  productId: product.id,
                  sectionId: null,
                  price: null,
                  description: null,
                  descriptionUrdu: null,
                  displayOrder: 0,
                  isAvailable: true,
                  dineIn: true,
                  takeaway: true,
                  whatsAppOrdering: true,
                  delivery: true,
                });
                await catalogApi.publishMenu(menu.id);
              }
            }, 8)
          }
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
  setItemName,
  setItemPrice,
  onBack,
  onDone,
}: {
  busy: boolean;
  itemName: string;
  itemPrice: string;
  setItemName: (v: string) => void;
  setItemPrice: (v: string) => void;
  onBack: () => void;
  onDone: (skip: boolean) => void;
}) {
  return (
    <section>
      <h1 className="mb-2 text-2xl font-semibold">Add your first food item</h1>
      <p className="mb-4 text-muted">Just one to start — you can add the rest of your menu after. We will put your menu live with this item.</p>
      <Field label="Item name" htmlFor="obItem">
        <Input id="obItem" value={itemName} onChange={(e) => setItemName(e.target.value)} placeholder="e.g. Chicken Burger" />
      </Field>
      <Field label="Price (Rs)" htmlFor="obPrice">
        <Input id="obPrice" type="number" inputMode="decimal" min={0} value={itemPrice} onChange={(e) => setItemPrice(e.target.value)} placeholder="e.g. 450" />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={onBack}>Back</Button>
        <Button variant="ghost" onClick={() => onDone(true)}>Skip for now</Button>
        <Button size="lg" className="flex-1" disabled={busy || !itemName.trim()} onClick={() => onDone(false)}>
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
