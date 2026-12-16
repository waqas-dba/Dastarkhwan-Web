import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, PartyPopper } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Switch, SkeletonPage } from "@/components/ui/misc";
import { Field, ErrorState, SuccessNote, problemMessage } from "@/components/shared";
import { getSessionTenantId, getTenantSession, setTenantSession } from "@/lib/auth/session";
import { ApiProblem } from "@/lib/api/problem";
import { sendVerification, switchTenant } from "@/features/auth/api";
import { BUSINESS_TYPES, enumIndex } from "@/lib/enums";
import { enumName } from "@/lib/utils";
import { storeApi } from "@/features/store-admin/api";
import { catalogApi } from "@/features/catalog/api";
import { subscriptionApi } from "@/features/subscription/api";
import { usePlanGate } from "@/features/subscription/gate";
import { entitlementView } from "@/features/subscription/entitlements";
import { money, planPriceForCycle } from "@/features/subscription/model";
import { onboardingApi } from "./api";
import { deliveryApi } from "@/features/delivery/api";
import { qk } from "@/lib/api/queryKeys";
import { firstIncompleteBranchStep } from "./resume";
import { useHasTenantScope, useTenantSession } from "@/lib/auth/useSession";
import {
  firstItemPriceError,
  isPlausiblePhone,
  isValidWhatsAppNumber,
  isReservedSlug,
  PHONE_INVALID_MESSAGE,
  PHONE_REQUIRED_MESSAGE,
  WHATSAPP_INVALID_MESSAGE,
} from "./validation";

const MapPicker = lazy(() =>
  import("@/components/shared/MapPicker").then((m) => ({ default: m.MapPicker })),
);

const TOTAL_STEPS = 9;
/** Plain step names shown with the progress bar, so the person always
 *  knows where they are and what is left. */
const STEP_NAMES = [
  "Your business",
  "Your restaurant",
  "Contact numbers",
  "Choose your plan",
  "Your main branch",
  "Opening hours",
  "Ways to order",
  "Your first food",
  "Open your shop",
];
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
 * from the API state (business? store? plan? branch? menu item?).
 *
 * Steps are safe to re-enter: Back → Continue never re-creates a record.
 * Each Continue first validates the step's fields (field-level messages,
 * no advance on invalid data), then UPDATES the saved record when one
 * already exists (store profile/slug, branch, hours, channels are PUTs;
 * step 1 skips its create when a business exists; the plan step (4)
 * keeps an entitled plan as-is; step 8 reuses the
 * product it already created and skips re-adding it to the menu).
 */
export default function OnboardingPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: ["onboarding", "status"], queryFn: onboardingApi.status });
  // Tenant-scoped reads wait for a scoped token: a fresh sign-up (no
  // business yet) or the bootstrap switch still running would only answer
  // access.scope_required. They start themselves once the scope lands.
  const hasScope = useHasTenantScope();
  const store = useQuery({ queryKey: ["store"], queryFn: storeApi.getStore, enabled: hasScope });
  const branches = useQuery({
    queryKey: ["store", "branches"],
    queryFn: storeApi.listBranches,
    enabled: hasScope,
  });
  // Saved opening hours for the first branch: resume decides step 6 from
  // this answer, and the prefill below shows the saved times. A query
  // (not a fire-and-forget fetch) so resume can wait for it to settle.
  const firstBranchId = branches.data?.items[0]?.id;
  const hours = useQuery({
    queryKey: ["store", "branches", firstBranchId, "hours"],
    queryFn: () => storeApi.getHours(firstBranchId!),
    enabled: !!firstBranchId,
  });
  // Delivery on/off + distance live in the Delivery module now; resume
  // and the step-7 prefill read them from there.
  const deliverySettings = useQuery({
    queryKey: qk.deliverySettings(firstBranchId ?? ""),
    queryFn: () => deliveryApi.getSettings(firstBranchId!),
    enabled: !!firstBranchId,
    retry: false,
  });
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
  // D-146F: setup cannot complete without a chosen, entitled plan. The
  // plan step (4) sits after store/contacts and before branch creation,
  // because the backend refuses the first branch without the plan's
  // store.max_branches entitlement.
  const gate = usePlanGate(!!store.data);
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
  // Completeness-before-public (backend store.incomplete): the branch pin
  // and, when delivery is on, a delivery distance are REQUIRED before the
  // branch may open — the wizard collects both instead of letting the
  // finish step fail on pieces it never asked for.
  const [pin, setPin] = useState<{ latitude: number | null; longitude: number | null; radiusKm: number | null }>({
    latitude: null,
    longitude: null,
    radiusKm: null,
  });
  const [deliveryRadius, setDeliveryRadius] = useState("");
  const [deliveryFee, setDeliveryFee] = useState("");
  const [itemName, setItemName] = useState("");
  const [itemPrice, setItemPrice] = useState("");
  // The product created by step 7 in this session: if a later call in the
  // step fails and the user retries, reuse it instead of adding a duplicate.
  const [createdItemId, setCreatedItemId] = useState<string | null>(null);
  // Saved weekly hours, kept whole so re-entering step 5 cannot wipe
  // per-day hours set later in branch settings (see step 5 save).
  const [savedWeekly, setSavedWeekly] = useState<{ day: number; intervals: { opensAt: string; closesAt: string }[] }[] | null>(null);
  const prefilledTimes = useRef<{ open: string; close: string } | null>(null);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const bootstrapAttemptedFor = useRef<string | null>(null);

  // The business this wizard works on: the preferred one when the user
  // owns it, else their first owned business. A staff member of someone
  // else's business is never pushed into owner setup steps.
  const tenants = status.data?.tenants ?? [];
  const ownedTenants = tenants.filter((t) => t.isOwner);
  const existingBusiness =
    ownedTenants.find((t) => t.id === status.data?.preferredTenantId) ?? ownedTenants[0];
  const branch = branches.data?.items[0];

  // Prefill each step's fields from the saved records, once, so going Back
  // (or returning later) shows what is already saved instead of blank boxes
  // that invite a conflicting re-create.
  const prefilled = useRef({ business: false, store: false, contacts: false, branch: false, hours: false, delivery: false });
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
      const myMobile = getTenantSession()?.user.mobile ?? "";
      if (store.data.phone) {
        setPhone(store.data.phone);
        setSameAsMine(!!myMobile && store.data.phone === myMobile);
      } else if (myMobile) {
        // "Same as my own mobile number" starts ON: prefill the shop's own
        // copy from the registration number (still editable, stored
        // separately — changing one later never changes the other).
        setPhone(myMobile);
        setSameAsMine(true);
      }
      setWhatsApp(store.data.whatsAppNumber ?? "");
    }
  }, [store.data]);

  // Toggling "same as mine" on fills the phone from the account mobile;
  // toggling it off clears the field only while it still holds that
  // untouched prefill, never a number the user typed.
  const onSameAsMine = (on: boolean) => {
    setSameAsMine(on);
    const myMobile = getTenantSession()?.user.mobile ?? "";
    if (!myMobile) return;
    if (on) {
      setPhone(myMobile);
      clearError("obPhone");
      setWhatsApp((w) => w || myMobile);
    } else {
      setPhone((p) => (p === myMobile ? "" : p));
    }
  };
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
      setPin({
        latitude: branch.latitude ?? null,
        longitude: branch.longitude ?? null,
        radiusKm: null,
      });
      setChannels((c) => ({
        ...c,
        takeaway: branch.takeawayEnabled,
        dineIn: branch.dineInEnabled,
        whatsApp: branch.whatsAppOrderingEnabled,
      }));
    }
  }, [branch]);
  useEffect(() => {
    if (prefilled.current.delivery || !deliverySettings.data) return;
    prefilled.current.delivery = true;
    const d = deliverySettings.data;
    setChannels((c) => ({ ...c, delivery: d.enabled }));
    setDeliveryRadius(d.deliveryRadiusKm == null ? "" : String(d.deliveryRadiusKm));
    setDeliveryFee(d.deliveryFeeAmount == null ? "" : String(d.deliveryFeeAmount));
    setPin((pin) => ({ ...pin, radiusKm: d.deliveryRadiusKm ?? null }));
  }, [deliverySettings.data]);
  // Hours likewise: show the saved first interval, not the 09:00–23:00
  // defaults, so Back → Save cannot silently overwrite real hours.
  useEffect(() => {
    if (prefilled.current.hours || !hours.data) return;
    prefilled.current.hours = true;
    setSavedWeekly(hours.data.weekly);
    const first = hours.data.weekly.find((d) => d.intervals.length > 0)?.intervals[0];
    if (first) {
      const open = first.opensAt.slice(0, 5);
      const close = first.closesAt.slice(0, 5);
      setOpenTime(open);
      setCloseTime(close);
      prefilledTimes.current = { open, close };
    }
  }, [hours.data]);

  // Tenant bootstrap, same as TenantShell: sign-in/refresh issue UNSCOPED
  // tokens, so a returning owner landing directly on /onboarding would
  // otherwise read every store call as "no store yet" and be sent to
  // re-create one. Enter the preferred (else first owned) business first.
  const { accessToken, user: sessionUser } = useTenantSession();
  const needsBootstrap =
    !!accessToken && !getSessionTenantId() && !!existingBusiness && step === null;
  useEffect(() => {
    if (!needsBootstrap || !existingBusiness) return;
    // Same re-keying as TenantShell (AUTH-FE-02): a refresh that
    // un-scopes the token must be allowed to re-scope; keying only by
    // business id blocked it until reload.
    const attemptKey = `${sessionUser?.id ?? ""}:${existingBusiness.id}:${accessToken ?? ""}`;
    if (bootstrapAttemptedFor.current === attemptKey) return;
    bootstrapAttemptedFor.current = attemptKey;
    void switchTenant(existingBusiness.id)
      .then(() => queryClient.invalidateQueries())
      .catch((e) => {
        if (bootstrapAttemptedFor.current === attemptKey) bootstrapAttemptedFor.current = null;
        setBootstrapError(problemMessage(e));
      });
  }, [needsBootstrap, existingBusiness, accessToken, sessionUser?.id, queryClient]);

  useEffect(() => {
    if (step !== null) return;
    if (status.isLoading || status.isError || !status.data) return;
    if (status.data.stage === "verify_email" || !status.data.emailConfirmed) return; // verify screen below
    if (tenants.length > 0 && ownedTenants.length === 0) return; // staff screen below
    if (needsBootstrap) return; // wait for the scoped token before reading store state
    if (store.isLoading) return;
    const hasBusiness = !!existingBusiness;
    if (!hasBusiness) setStep(1);
    // Only a real 404 means "no store yet". A scope/permission/network
    // error is shown as an error with retry below — never as step 2.
    else if (store.isError) {
      if (store.error instanceof ApiProblem && store.error.isNotFound) setStep(2);
    } else if (!store.data) return;
    else if (gate.state === "loading") return; // wait for the plan answer
    // No entitled plan (never chosen, unpaid, ended): the plan step is
    // required before branch/menu/open can proceed — the backend refuses
    // those operations without one (D-146F).
    else if (!gate.entitled) setStep(4);
    else if (!branches.data) return; // wait for the branch list before deciding
    else if (branches.data.items.length === 0) setStep(5);
    // A branch row existing is NOT branch setup being done: leaving at
    // step 7 with channels never saved (or hours never saved, or the
    // pin/address unfinished) must resume at that step — jumping to the
    // first-item step stranded the finish step on store.incomplete.
    // Wait for the hours answer to settle before judging step 6; an
    // hours error is treated as "unknown", not "complete", and lands on
    // step 6 where Save re-asks (never silently past it).
    else if (!hours.isFetched && !hours.isError) return;
    else if (!deliverySettings.isFetched && !deliverySettings.isError) return;
    else if (
      firstIncompleteBranchStep(
        branches.data.items[0]!,
        hours.isError ? [] : (hours.data?.weekly ?? null),
        deliverySettings.data ?? null,
      ) !== null
    )
      setStep(
        firstIncompleteBranchStep(
          branches.data.items[0]!,
          hours.isError ? [] : (hours.data?.weekly ?? null),
          deliverySettings.data ?? null,
        )!,
      );
    // Wait until the menu queries have SETTLED (fetched or errored) before
    // deciding between steps 8 and 9: a disabled/not-yet-started query
    // reports isLoading=false with no data, and reading it early would
    // strand a finished user back on step 8 after every refresh.
    else if (!defaultMenu.isFetched && !defaultMenu.isError) return;
    else if (defaultMenu.data && !menuDetail.isFetched && !menuDetail.isError) return;
    else if ((menuDetail.data?.items?.length ?? 0) > 0) setStep(9);
    else setStep(8);
  }, [step, status.isLoading, status.isError, status.data, tenants.length, ownedTenants.length, needsBootstrap, existingBusiness, store.isLoading, store.data, store.isError, store.error, gate.state, gate.entitled, branches.data, defaultMenu.isFetched, defaultMenu.isError, defaultMenu.data, menuDetail.isFetched, menuDetail.isError, menuDetail.data, hours.isFetched, hours.isError, hours.data, deliverySettings.isFetched, deliverySettings.isError, deliverySettings.data]);

  const fail = (e: unknown, prefix?: string) => {
    setErr(prefix ? `${prefix} ${problemMessage(e)}` : problemMessage(e));
    setBusy(false);
  };

  // partialPrefix: for steps that save in two calls (not one
  // transaction), the caller reports what already saved so a failure
  // in the second call never implies nothing was saved.
  const next = async (fn: () => Promise<void>, to: number, partialPrefix?: () => string | undefined) => {
    setErr(null);
    setBusy(true);
    try {
      await fn();
      setBusy(false);
      setStep(to);
    } catch (e) {
      fail(e, partialPrefix?.());
    }
  };

  // --- Gates before the wizard proper (M12) ---
  if (status.isError) {
    return (
      <div className="mx-auto w-full max-w-xl">
        <ErrorState
          message="We could not load your setup. Please check your connection and try again."
          onRetry={() => void status.refetch()}
        />
      </div>
    );
  }
  if (status.data && (status.data.stage === "verify_email" || !status.data.emailConfirmed)) {
    return (
      <div className="mx-auto w-full max-w-xl text-center">
        <h1 className="mb-2 text-xl font-semibold">Please confirm your email first</h1>
        <p className="mb-4 text-muted">
          We sent a link to {getTenantSession()?.user.email ?? "your email"}. Tap the link, then come back here.
          Setting up your restaurant needs a confirmed email.
        </p>
        {verifyMsg ? (
          <div className="mb-4 text-start">
            <SuccessNote>{verifyMsg}</SuccessNote>
          </div>
        ) : null}
        <div className="flex flex-col gap-2">
          <Button
            size="lg"
            className="w-full"
            disabled={verifyBusy}
            onClick={() => {
              setVerifyBusy(true);
              void sendVerification()
                .then(() => setVerifyMsg("Sent — check your inbox for the new link."))
                .catch((e) => {
                  // 409 = already confirmed: reload status and continue.
                  if (e instanceof ApiProblem && e.isConflict) void status.refetch();
                  else setVerifyMsg("We could not send it just now. Please wait a minute and try again.");
                })
                .finally(() => setVerifyBusy(false));
            }}
          >
            {verifyBusy ? "Please wait…" : "Send the email again"}
          </Button>
          <Button variant="outline" className="w-full" onClick={() => void status.refetch()}>
            I confirmed it — continue
          </Button>
        </div>
      </div>
    );
  }
  if (status.data && tenants.length > 0 && ownedTenants.length === 0) {
    return (
      <div className="mx-auto w-full max-w-xl text-center">
        <h1 className="mb-2 text-xl font-semibold">You are part of {tenants[0]?.name}</h1>
        <p className="mb-4 text-muted">
          Only the owner sets up the restaurant. You can go straight to your restaurant home.
        </p>
        <Button size="lg" className="w-full" onClick={() => navigate("/app", { replace: true })}>
          Go to my restaurant home
        </Button>
      </div>
    );
  }
  if (bootstrapError) {
    return (
      <div className="mx-auto w-full max-w-xl">
        <ErrorState
          message={bootstrapError}
          onRetry={() => {
            setBootstrapError(null);
            void queryClient.invalidateQueries();
          }}
        />
      </div>
    );
  }
  if (
    step === null &&
    existingBusiness &&
    store.isError &&
    !(store.error instanceof ApiProblem && store.error.isNotFound)
  ) {
    return (
      <div className="mx-auto w-full max-w-xl">
        <ErrorState
          message="We could not load your shop. Please try again."
          onRetry={() => void store.refetch()}
        />
      </div>
    );
  }

  if (step === null) return <SkeletonPage />;

  return (
    <div className="mx-auto w-full max-w-xl">
      <div className="mb-6">
        <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
          <span className="font-semibold text-ink">
            Step {step} of {TOTAL_STEPS}
            <span className="font-normal text-muted"> — {STEP_NAMES[step - 1]}</span>
          </span>
          <span className="text-sm text-muted">{Math.round((step / TOTAL_STEPS) * 100)}% done</span>
        </div>
        <div
          className="h-2.5 rounded-full bg-line"
          role="progressbar"
          aria-label={`Setup progress: step ${step} of ${TOTAL_STEPS}, ${STEP_NAMES[step - 1]}`}
          aria-valuemin={1}
          aria-valuemax={TOTAL_STEPS}
          aria-valuenow={step}
        >
          <div className="h-2.5 rounded-full bg-brand transition-all" style={{ width: `${(step / TOTAL_STEPS) * 100}%` }} />
        </div>
        <ol className="mt-3 flex items-center gap-1" aria-label="Setup steps">
          {STEP_NAMES.map((name, i) => (
            <li
              key={name}
              aria-current={i + 1 === step ? "step" : undefined}
              title={name}
              className={
                i + 1 < step
                  ? "flex h-7 w-7 items-center justify-center rounded-full bg-brand text-on-brand"
                  : i + 1 === step
                    ? "flex h-7 w-7 items-center justify-center rounded-full border-2 border-brand bg-brand-soft text-sm font-bold text-brand-deep"
                    : "flex h-7 w-7 items-center justify-center rounded-full border border-line bg-surface text-sm font-semibold text-muted"
              }
            >
              {i + 1 < step ? <CheckCircle2 className="h-4 w-4" aria-hidden /> : i + 1}
              <span className="sr-only">{name}{i + 1 < step ? " (done)" : ""}</span>
            </li>
          ))}
        </ol>
        {step < TOTAL_STEPS ? (
          <p className="mt-3 text-sm text-muted">
            Everything you saved so far stays saved.{" "}
            <button
              type="button"
              className="inline-flex min-h-touch items-center font-semibold text-brand underline"
              onClick={() => navigate(existingBusiness ? "/app" : "/")}
            >
              Finish later
            </button>{" "}
            — this step is only saved when you press Continue.
          </p>
        ) : null}
      </div>
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}

      {step === 1 ? (
        <section>
          <h1 className="mb-2 text-xl font-semibold">Let&apos;s set up your restaurant</h1>
          <p className="mb-4 text-muted">
            We will do it together, one small step at a time. You will need: your shop&apos;s name, a phone number customers can call,
            and to choose your plan — your shop needs a plan before it can open.
          </p>
          <Field label="Your business name" htmlFor="obBusiness" helper="The name of your company or family business." error={errors.obBusiness}>
            <Input
              id="obBusiness"
              maxLength={200}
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
              if (businessName.trim().length > 200) {
                setErrors((p) => ({ ...p, obBusiness: "Your business name can be at most 200 characters." }));
                return;
              }
              if (existingBusiness) {
                setStep(2);
                return;
              }
              void next(async () => {
                const res = await onboardingApi.createBusiness(businessName.trim());
                if (res.accessToken) {
                  // The response carries NO user object: keep the signed-in
                  // user (wiping it blanked Settings and the account
                  // number) and store the token expiry.
                  const current = getTenantSession();
                  if (current) {
                    setTenantSession({
                      accessToken: res.accessToken,
                      accessTokenExpiresAt: res.accessTokenExpiresAt,
                      user: current.user,
                    });
                  }
                  void queryClient.resetQueries(); // scope changed: refetch active, clear() strands observers (REV-E-01)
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
          <h1 className="mb-2 text-xl font-semibold">Your restaurant</h1>
          <p className="mb-4 text-muted">
            This is the name customers will see. It can be the same as your business name — many shops use one name
            for both.
          </p>
          {businessName.trim() && storeName.trim() !== businessName.trim() ? (
            <Button
              size="sm"
              variant="outline"
              className="mb-3"
              onClick={() => {
                setStoreName(businessName.trim());
                if (!store.data) setSlug(slugify(businessName.trim()));
                clearError("obStore");
              }}
            >
              Use my business name: {businessName.trim()}
            </Button>
          ) : null}
          <Field label="Restaurant name" htmlFor="obStore" error={errors.obStore}>
            <Input
              id="obStore"
              maxLength={160}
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
            optional
            helper="You can leave this blank and add it later in Shop details."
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
                maxLength={80}
                value={slug}
                onChange={(e) => {
                  setSlug(e.target.value);
                  clearError("obSlug");
                }}
              />
            </div>
          </Field>
          <div className="flex gap-2">
            <Button size="lg" variant="outline" onClick={() => setStep(1)}>Back</Button>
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
                else if (name.length > 160) errs.obStore = "Your restaurant's name can be at most 160 characters.";
                if (wantedSlug.length < 3) {
                  errs.obSlug = "Your menu address needs at least 3 letters or numbers. Add a word, like your city.";
                } else if (isReservedSlug(wantedSlug)) {
                  errs.obSlug = "That menu address is kept for the platform. Please add a word, like your city.";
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
                      isPublic: existing.isPublic,
                      // Optional: blank (incl. clearing) saves as null.
                      businessType: businessType
                        ? enumIndex(BUSINESS_TYPES, businessType)
                        : null,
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
                        defaultCurrency: created.defaultCurrency ?? "PKR",
                        defaultLocale: created.defaultLocale ?? "en-PK",
                        isPublic: created.isPublic,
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
          <h1 className="mb-2 text-xl font-semibold">How can customers reach you?</h1>
          <p className="mb-4 text-muted">These numbers are shown to customers on your menu page. They are your shop&apos;s own numbers.</p>
          <Switch checked={sameAsMine} onChange={onSameAsMine} label="Same as my own mobile number" />
          <Field label="Phone number customers call" htmlFor="obPhone" error={errors.obPhone}>
            <Input
              id="obPhone"
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value);
                setSameAsMine(e.target.value === (getTenantSession()?.user.mobile ?? ""));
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
            <Button size="lg" variant="outline" onClick={() => setStep(2)}>Back</Button>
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
                if (whatsApp.trim() && !isValidWhatsAppNumber(whatsApp)) errs.obWa = WHATSAPP_INVALID_MESSAGE;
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
                    // Blank WhatsApp = "same as phone" only when the phone
                    // can receive WhatsApp (Pakistani mobile); a landline
                    // contact phone is never copied into the WhatsApp
                    // field — the backend save rule would refuse it (L2).
                    whatsAppNumber:
                      whatsApp.trim() ||
                      (isValidWhatsAppNumber(phone) ? phone.trim() : null),
                    email: s.email ?? null,
                    websiteUrl: s.websiteUrl ?? null,
                    defaultCurrency: s.defaultCurrency ?? "PKR",
                    defaultLocale: s.defaultLocale ?? "en-PK",
                    isPublic: s.isPublic,
                    businessType: s.businessType == null ? null : enumIndex(BUSINESS_TYPES, enumName(s.businessType, BUSINESS_TYPES)),
                  });
                  await queryClient.invalidateQueries({ queryKey: ["store"] });
                }, 4);
              }}
            >
              {busy ? "Please wait…" : "Continue"}
            </Button>
          </div>
        </section>
      ) : null}

      {step === 4 ? (
        <PlanStep
          onBack={() => setStep(3)}
          onDone={() => {
            // Continue at the first unfinished step (re-enterable wizard),
            // hours/channels included — never past an unfinished branch.
            if (!branch) setStep(5);
            else if (
              firstIncompleteBranchStep(branch, hours.isError ? [] : (hours.data?.weekly ?? null)) !==
              null
            )
              setStep(
                firstIncompleteBranchStep(branch, hours.isError ? [] : (hours.data?.weekly ?? null))!,
              );
            else if ((menuDetail.data?.items?.length ?? 0) > 0) setStep(9);
            else setStep(8);
          }}
        />
      ) : null}

      {step === 5 ? (
        <section>
          <h1 className="mb-2 text-xl font-semibold">Your main branch</h1>
          <p className="mb-4 text-muted">A branch is one place where your restaurant works. Most shops start with one. Your branch needs its full address and its place on the map before it can open for customers.</p>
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
          <p className="mb-1 mt-2 font-medium">Where is your branch on the map?</p>
          <p className="mb-2 text-sm text-muted">
            Tap the map where your branch is. The pin is needed before your branch can open, and
            delivery distance is measured from it.
          </p>
          {pin.latitude == null ? (
            <p className="mb-2 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
              No pin yet — tap the map where your branch is.
            </p>
          ) : null}
          <Suspense fallback={<p className="text-muted">Loading map…</p>}>
            <MapPicker
              value={pin}
              onChange={(v) => {
                setPin(v);
                clearError("obPin");
              }}
            />
          </Suspense>
          {errors.obPin ? (
            <p className="mb-2 mt-2 text-sm font-medium text-danger" role="alert">{errors.obPin}</p>
          ) : null}
          <div className="flex gap-2">
            <Button size="lg" variant="outline" onClick={() => setStep(4)}>Back</Button>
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
                else if (branchName.trim().length > 160)
                  errs.obBranch = "Your branch name can be at most 160 characters.";
                else if (!branch) {
                  // On create the backend derives the branch code from the
                  // name; a name with almost no letters/digits (or a
                  // reserved word) is refused there with no field to fix.
                  const code = slugify(branchName.trim());
                  if (code.length < 3)
                    errs.obBranch = "Please use a longer branch name with letters, like Main Branch.";
                  else if (isReservedSlug(code))
                    errs.obBranch = "That branch name is kept for the platform. Please add a word, like your city.";
                }
                // The completeness gate refuses to open a branch without
                // the full address set and the map pin, so both are
                // required HERE, at their own step — not discovered as a
                // refused opening on the last step.
                const need = "Please complete the address — all four boxes are needed before your branch can open.";
                if (!city.trim()) errs.obCity = need;
                else if (city.trim().length > 80) errs.obCity = "City can be at most 80 characters.";
                if (!district.trim()) errs.obDistrict = need;
                else if (district.trim().length > 80) errs.obDistrict = "District can be at most 80 characters.";
                if (!province.trim()) errs.obProvince = need;
                else if (province.trim().length > 80) errs.obProvince = "Province / Region can be at most 80 characters.";
                if (!street.trim()) errs.obStreet = need;
                else if (street.trim().length > 200) errs.obStreet = "Street can be at most 200 characters.";
                if (pin.latitude == null || pin.longitude == null)
                  errs.obPin = "Please tap the map where your branch is — the pin is needed before it can open.";
                setErrors((p) => ({ ...p, ...errs }));
                if (Object.keys(errs).length > 0) return;
                void next(async () => {
                  const address = {
                    // Preserve address parts the wizard does not ask for
                    // (locality/building/landmark/postal code/country set
                    // later in branch settings) instead of wiping them on
                    // a Back → Continue re-entry.
                    country: branch?.address?.country ?? "PK",
                    province: province.trim(),
                    district: district.trim(),
                    city: city.trim(),
                    locality: branch?.address?.locality ?? null,
                    street: street.trim(),
                    building: branch?.address?.building ?? null,
                    landmark: branch?.address?.landmark ?? null,
                    postalCode: branch?.address?.postalCode ?? null,
                  };
                  if (branch) {
                    // Re-entering the step: update the saved branch instead
                    // of creating a second one.
                    await storeApi.updateBranch(branch.id, {
                      name: branchName.trim(),
                      phone: branch.phone ?? (phone.trim() || store.data?.phone || null),
                      whatsAppNumber:
                        branch.whatsAppNumber ??
                        (whatsApp.trim() || store.data?.whatsAppNumber || null),
                      email: branch.email ?? null,
                      timezone: branch.timezone || "Asia/Karachi",
                    });
                    await storeApi.updateAddress(branch.id, address);
                    await storeApi.updateLocation(branch.id, pin.latitude, pin.longitude);
                  } else {
                    await storeApi.createBranch({
                      name: branchName.trim(),
                      code: null,
                      // Branch-own contact is required before the branch
                      // can open (no shop-number fallback): give the
                      // branch its own copy of the numbers just
                      // collected — copies are separate, editing one
                      // later never changes the other.
                      phone: phone.trim() || store.data?.phone || null,
                      whatsAppNumber:
                        whatsApp.trim() ||
                        store.data?.whatsAppNumber ||
                        (isValidWhatsAppNumber(phone) ? phone.trim() : null),
                      email: null,
                      address,
                      latitude: pin.latitude,
                      longitude: pin.longitude,
                      timezone: "Asia/Karachi",
                    });
                  }
                  await queryClient.invalidateQueries({ queryKey: ["store", "branches"] });
                }, 6);
              }}
            >
              {busy ? "Please wait…" : "Continue"}
            </Button>
          </div>
        </section>
      ) : null}

      {step === 6 ? (
        <section>
          <h1 className="mb-2 text-xl font-semibold">Opening hours</h1>
          <p className="mb-4 text-muted">When are you open? We will set the same hours for every day — you can change single days later in branch settings.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="You open at" htmlFor="obOpen" error={errors.obOpen}><Input id="obOpen" type="time" value={openTime} onChange={(e) => { setOpenTime(e.target.value); clearError("obOpen"); clearError("obClose"); }} /></Field>
            <Field label="You close at" htmlFor="obClose" error={errors.obClose}><Input id="obClose" type="time" value={closeTime} onChange={(e) => { setCloseTime(e.target.value); clearError("obOpen"); clearError("obClose"); }} /></Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="lg" variant="outline" onClick={() => setStep(5)}>Back</Button>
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
                  // Re-entering with the saved times untouched must not
                  // full-replace per-day hours (set later in branch
                  // settings) with one interval for all seven days.
                  const untouched =
                    savedWeekly !== null &&
                    prefilledTimes.current !== null &&
                    openTime === prefilledTimes.current.open &&
                    closeTime === prefilledTimes.current.close;
                  await storeApi.updateHours(
                    branch.id,
                    untouched
                      ? savedWeekly
                      : [0, 1, 2, 3, 4, 5, 6].map((day) => ({
                          day,
                          intervals: [{ opensAt: openTime, closesAt: closeTime }],
                        })),
                  );
                  await queryClient.invalidateQueries({
                    queryKey: ["store", "branches", branch.id, "hours"],
                  });
                }, 7);
              }}
            >
              {busy ? "Please wait…" : "Save and continue"}
            </Button>
          </div>
          <p className="mt-2 text-sm text-muted">Opening hours are needed before your branch can open — without them customers always see your shop as closed.</p>
          {savedWeekly &&
          new Set(savedWeekly.map((d) => JSON.stringify(d.intervals))).size > 1 ? (
            <p className="mt-2 text-sm text-muted">
              Your saved hours are different on different days. Saving here without changing the times keeps them
              as they are; changing the times sets the same hours for every day.
            </p>
          ) : null}
        </section>
      ) : null}

      {step === 7 ? (
        <section>
          <h1 className="mb-2 text-xl font-semibold">How can customers order?</h1>
          <p className="mb-4 text-muted">Turn on the ways that suit your shop. If a way is not in your plan, we will tell you here.</p>
          <Switch checked={channels.takeaway} onChange={(v) => { setChannels((c) => ({ ...c, takeaway: v })); clearError("obChannels"); }} label="Takeaway — order and collect" />
          <Switch checked={channels.delivery} onChange={(v) => { setChannels((c) => ({ ...c, delivery: v })); clearError("obChannels"); }} label="Delivery — you deliver" />
          <Switch checked={channels.dineIn} onChange={(v) => { setChannels((c) => ({ ...c, dineIn: v })); clearError("obChannels"); }} label="Dine-in — order at the table" />
          <Switch checked={channels.whatsApp} onChange={(v) => { setChannels((c) => ({ ...c, whatsApp: v })); clearError("obChannels"); }} label="WhatsApp — customers can message you" />
          {channels.delivery ? (
            <Field
              label={`Delivery fee (${store.data?.defaultCurrency === "PKR" || !store.data?.defaultCurrency ? "Rs" : store.data.defaultCurrency})`}
              htmlFor="obDeliveryFee"
              helper="What customers pay for delivery. Write 0 for free delivery."
              error={errors.obDeliveryFee}
            >
              <Input id="obDeliveryFee" type="number" inputMode="decimal" min={0} step="1" value={deliveryFee} onChange={(e) => { setDeliveryFee(e.target.value); clearError("obDeliveryFee"); }} placeholder="e.g. 150" />
            </Field>
          ) : null}
          {channels.delivery && deliverySettings.data?.deliveryAreaType !== "polygon" ? (
            <Field
              label="How far do you deliver? (km)"
              htmlFor="obRadius"
              helper="Delivery orders farther than this from your branch pin are refused. Needed before your branch can open with delivery on."
              error={errors.obRadius}
            >
              <Input
                id="obRadius"
                type="number"
                inputMode="decimal"
                min={0.1}
                step="0.5"
                value={deliveryRadius}
                onChange={(e) => {
                  setDeliveryRadius(e.target.value);
                  clearError("obRadius");
                }}
                placeholder="e.g. 5"
              />
            </Field>
          ) : null}
          {deliverySettings.isError ? (
            <div className="mb-3">
              <ErrorState
                message="Your delivery settings could not be loaded, so this step cannot be saved yet."
                onRetry={() => void deliverySettings.refetch()}
              />
            </div>
          ) : null}
          {errors.obChannels ? (
            <p className="mb-2 text-sm font-medium text-danger" role="alert">{errors.obChannels}</p>
          ) : null}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="lg" variant="outline" onClick={() => setStep(6)}>Back</Button>
            <Button
              size="lg"
              className="flex-1"
              disabled={busy || !branch || deliverySettings.isLoading || deliverySettings.isError}
              onClick={() => {
                // Validate first: at least one way to order, and delivery
                // needs its distance — both are completeness-gate
                // requirements for opening, so they are settled here.
                const errs: Record<string, string> = {};
                if (!channels.takeaway && !channels.delivery && !channels.dineIn && !channels.whatsApp)
                  errs.obChannels =
                    "Please turn on at least one way for customers to order — your branch cannot open without one.";
                const radius = Number(deliveryRadius);
                if (channels.delivery && (deliveryFee.trim() === "" || !Number.isFinite(Number(deliveryFee)) || Number(deliveryFee) < 0))
                  errs.obDeliveryFee = "Please write the delivery fee, like 150 — or 0 for free delivery.";
                if (channels.delivery && deliverySettings.data?.deliveryAreaType !== "polygon") {
                  if (!deliveryRadius.trim() || !Number.isFinite(radius) || radius <= 0)
                    errs.obRadius = "Please write how far you deliver, like 5 km.";
                  else if (radius > 20000)
                    errs.obRadius = "The delivery distance cannot be more than 20,000 km.";
                  else if (!/^\d+(\.\d{1,2})?$/.test(deliveryRadius.trim()))
                    errs.obRadius = "Write the distance as a number, like 5 or 5.5.";
                }
                setErrors((p) => ({ ...p, ...errs }));
                if (Object.keys(errs).length > 0) return;
                // Two saves, not one transaction: channels first, then
                // delivery settings. If delivery fails, say the ways
                // to order WERE saved (pressing Save again is safe).
                let channelsSaved = false;
                void next(async () => {
                  if (!branch) return;
                  await storeApi.updateChannels(branch.id, {
                    dineInEnabled: channels.dineIn,
                    takeawayEnabled: channels.takeaway,
                    whatsAppOrderingEnabled: channels.whatsApp,
                  });
                  channelsSaved = true;
                  // Delivery lives in the Delivery module. Keep the
                  // saved fee and drawn area; only on/off and (in
                  // distance mode) the distance are set here.
                  const savedDelivery = deliverySettings.data;
                  const polygonMode = savedDelivery?.deliveryAreaType === "polygon";
                  await deliveryApi.updateSettings(branch.id, {
                    enabled: channels.delivery,
                    deliveryFeeAmount: channels.delivery ? Number(deliveryFee) : (savedDelivery?.deliveryFeeAmount ?? 0),
                    deliveryRadiusKm:
                      channels.delivery && !polygonMode
                        ? radius
                        : (savedDelivery?.deliveryRadiusKm ?? null),
                    deliveryAreaType: polygonMode ? "polygon" : "radius",
                    deliveryPolygon: polygonMode ? (savedDelivery?.deliveryPolygon ?? null) : null,
                  });
                  await queryClient.invalidateQueries({ queryKey: ["store", "branches"] });
                  await queryClient.invalidateQueries({
                    queryKey: qk.deliverySettings(branch.id),
                  });
                }, 8, () =>
                  channelsSaved
                    ? "Your ways to order were saved, but the delivery settings were not. Press Save and continue again to finish:"
                    : undefined,
                );
              }}
            >
              {busy ? "Please wait…" : "Save and continue"}
            </Button>
          </div>
        </section>
      ) : null}

      {step === 8 ? (
        <FirstItemStep
          currencyLabel={store.data?.defaultCurrency === "PKR" || !store.data?.defaultCurrency ? "Rs" : store.data.defaultCurrency}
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
          onBack={() => setStep(7)}
          onDone={(skip) => {
            // Validate first, then advance.
            if (!skip) {
              const errs: Record<string, string> = {};
              if (!itemName.trim()) errs.obItem = "Please write the item's name.";
              else if (itemName.trim().length > 160)
                errs.obItem = "The item's name can be at most 160 characters.";
              // Price is required: an unpriced item can never publish, so
              // empty used to dead-end this step with only Skip as escape.
              const priceError = firstItemPriceError(itemPrice);
              if (priceError) errs.obPrice = priceError;
              setErrors((p) => ({ ...p, ...errs }));
              if (Object.keys(errs).length > 0) return;
            }
            void next(async () => {
              if (!skip && itemName.trim()) {
                // Reuse the product if a previous attempt in this session
                // already created it (a later call failed) — never add the
                // same first item twice.
                let productId = createdItemId;
                const productBody = {
                  name: itemName.trim(),
                  description: null,
                  imageUrl: null,
                  basePrice: Number(itemPrice),
                  currency: store.data?.defaultCurrency ?? "PKR",
                  prepNotes: null,
                  discountEnabled: false,
                  discountType: null,
                  discountValue: null,
                  isDeal: false,
                  dealComponents: [],
                };
                if (!productId) {
                  const product = await catalogApi.createProduct(productBody);
                  productId = product.id;
                  setCreatedItemId(product.id);
                } else {
                  // Retry after a later call failed: push the current name
                  // and price onto the already-created product, otherwise
                  // fixing the price here changes nothing and publish
                  // fails forever.
                  await catalogApi.updateProduct(productId, productBody);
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
            }, 9);
          }}
        />
      ) : null}

      {step === 9 ? (
        <FinishStep
          slug={store.data?.slug ?? slug}
          onChoosePlan={() => setStep(4)}
          onGo={() => navigate("/app", { replace: true })}
        />
      ) : null}
    </div>
  );
}

function FirstItemStep({
  currencyLabel,
  busy,
  itemName,
  itemPrice,
  errors,
  onItemName,
  onItemPrice,
  onBack,
  onDone,
}: {
  currencyLabel: string;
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
      <h1 className="mb-2 text-xl font-semibold">Add your first food item</h1>
      <p className="mb-4 text-muted">Just one to start — you can add the rest of your menu after. On the next step we open your shop with this item on the menu.</p>
      <Field label="Item name" htmlFor="obItem" error={errors.obItem}>
        <Input id="obItem" value={itemName} onChange={(e) => onItemName(e.target.value)} placeholder="e.g. Chicken Burger" />
      </Field>
      <Field label={`Price (${currencyLabel})`} htmlFor="obPrice" error={errors.obPrice}>
        <Input id="obPrice" type="number" inputMode="decimal" min={0} value={itemPrice} onChange={(e) => onItemPrice(e.target.value)} placeholder="e.g. 450" />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button size="lg" variant="outline" onClick={onBack}>Back</Button>
        <Button size="lg" variant="ghost" onClick={() => onDone(true)}>Skip for now</Button>
        <Button size="lg" className="flex-1" disabled={busy} onClick={() => onDone(false)}>
          {busy ? "Please wait…" : "Add and finish"}
        </Button>
      </div>
    </section>
  );
}

/** Store/branch lifecycle: Draft=0, Active=1, Suspended=2, Closed=3
 *  (numeric enums; name strings tolerated). */
function lifecycleState(status: string | number | undefined): "draft" | "active" | "other" {
  if (status === 0 || status === "Draft") return "draft";
  if (status === 1 || status === "Active") return "active";
  return "other";
}

/** SubscriptionStatus: Pending=0, Trialing=1, Active=2, PastDue=3,
 *  Suspended=4, Expired=5, Cancelled=6. */
function subscriptionState(status: string | number | undefined): "trial" | "active" | "other" {
  if (status === 1 || status === "Trialing") return "trial";
  if (status === 2 || status === "Active") return "active";
  return "other";
}

function FinishStep({
  slug,
  onChoosePlan,
  onGo,
}: {
  slug: string;
  onChoosePlan: () => void;
  onGo: () => void;
}) {
  const queryClient = useQueryClient();
  const gate = usePlanGate();
  const sub = useQuery({ queryKey: ["subscription", "current"], queryFn: subscriptionApi.current });
  const store = useQuery({ queryKey: ["store"], queryFn: storeApi.getStore });
  const branches = useQuery({ queryKey: ["store", "branches"], queryFn: storeApi.listBranches });
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const openAttempted = useRef(false);

  const branch = branches.data?.items[0];
  const storeState = store.data ? lifecycleState(store.data.status) : null;
  const branchState = branch ? lifecycleState(branch.status) : null;
  const isOpen = storeState === "active" && branchState === "active" && store.data?.isPublic === true;
  const needsOpening = storeState === "draft" || branchState === "draft";

  // The wizard creates the store and branch as Draft; customers cannot
  // reach a Draft shop. Open both here (reading status first, so an
  // already-open shop is left alone) and only then call it ready. This
  // also covers resuming straight to this step with a Draft shop.
  const openShop = async () => {
    setOpening(true);
    setOpenError(null);
    try {
      // Branch first, then shop: the backend completeness gate refuses to
      // open a shop with no open branch (and a branch that is not finished
      // — address, map pin, hours, ordering way, delivery area). If either
      // is refused, the error below names what is still needed and the
      // shop is honestly "not open yet", never "ready".
      const freshBranches = await storeApi.listBranches();
      const first = freshBranches.items[0];
      if (first && lifecycleState(first.status) === "draft") {
        await storeApi.branchLifecycle(first.id, "activate");
      }
      const freshStore = await storeApi.getStore();
      if (lifecycleState(freshStore.status) === "draft") {
        await storeApi.lifecycle("activate");
      }
      await queryClient.invalidateQueries({ queryKey: ["store"] });
    } catch (e) {
      setOpenError(problemMessage(e));
    } finally {
      setOpening(false);
    }
  };
  useEffect(() => {
    // D-146F: never open the shop without an entitled plan — ordering and
    // the public menu would refuse anyway; say so plainly instead.
    if (!needsOpening || openAttempted.current || !gate.entitled) return;
    openAttempted.current = true;
    void openShop();
    // openShop reads fresh server state; run once when Draft is first seen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsOpening, gate.entitled]);

  const s = sub.data;
  const subState = s ? subscriptionState(s.status) : null;
  return (
    <section className="text-center">
      <PartyPopper className="mx-auto mb-3 h-12 w-12 text-brand" aria-hidden />
      {isOpen ? (
        <>
          <h1 className="mb-2 text-xl font-semibold">Your restaurant is ready!</h1>
          <p className="mb-4 text-muted">Your shop is open. Customers can find you at your online menu address:</p>
          <p className="mb-4">
            <a href={`/s/${slug}`} target="_blank" rel="noreferrer" className="break-all text-base font-bold text-brand">
              /s/{slug}
            </a>
          </p>
        </>
      ) : opening || (needsOpening && gate.entitled && !openError) ? (
        <>
          <h1 className="mb-2 text-xl font-semibold">Opening your shop…</h1>
          <p className="mb-4 text-muted">One moment — we are opening your shop so customers can order.</p>
        </>
      ) : (
        <>
          <h1 className="mb-2 text-xl font-semibold">Your shop is set up, but not open yet</h1>
          <p className="mb-4 text-muted">
            Customers cannot order yet. Your online menu address will be{" "}
            <span className="break-all font-semibold">/s/{slug}</span> once your shop is open and public.
          </p>
          {openError ? (
            <div className="mb-4 text-start">
              <ErrorState message={openError} />
            </div>
          ) : null}
          {needsOpening && !gate.entitled && gate.state !== "loading" ? (
            <Button size="lg" className="mb-4 w-full" onClick={onChoosePlan}>
              Choose a plan to open your shop
            </Button>
          ) : needsOpening ? (
            <Button
              size="lg"
              className="mb-4 w-full"
              disabled={opening || !gate.entitled}
              onClick={() => {
                openAttempted.current = true;
                void openShop();
              }}
            >
              {opening ? "Please wait…" : "Open my shop now"}
            </Button>
          ) : null}
          <p className="mb-4 text-sm text-muted">
            You can also open it later from My shop (Start shop) and Branches (Open branch).
          </p>
          <div className="mb-4 flex flex-col gap-2">
            {branch ? (
              <Link to={`/app/store/branches/${branch.id}/basics`}>
                <Button variant="outline" className="w-full">Finish my branch details</Button>
              </Link>
            ) : null}
            <Link to="/app/store">
              <Button variant="outline" className="w-full">Go to My shop</Button>
            </Link>
          </div>
        </>
      )}
      {s && subState === "trial" ? (
        <div className="mb-4 rounded-card border border-line bg-surface p-4 text-start">
          <p className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="h-5 w-5 text-success" aria-hidden /> Your free trial is on
          </p>
          <p className="mt-1 text-sm text-muted">
            Plan: {s.planName}
            {s.trialEndsAtUtc ? ` · trial ends ${new Date(s.trialEndsAtUtc).toLocaleDateString("en-PK")}` : ""}
          </p>
          <p className="mt-1 text-sm text-muted">
            When the trial ends, we will ask you to pay for this plan to keep your shop open. See “Plan &amp; bills” any time.
          </p>
        </div>
      ) : s && subState === "active" ? (
        <div className="mb-4 rounded-card border border-line bg-surface p-4 text-start">
          <p className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="h-5 w-5 text-success" aria-hidden /> Your plan is on
          </p>
          <p className="mt-1 text-sm text-muted">
            Plan: {s.planName}
            {s.currentPeriodEndsAtUtc ? ` · paid until ${new Date(s.currentPeriodEndsAtUtc).toLocaleDateString("en-PK")}` : ""}
          </p>
        </div>
      ) : sub.isLoading ? null : (
        <div className="mb-4 rounded-card border border-line bg-surface p-4 text-start">
          <p className="font-semibold">No plan yet</p>
          <p className="mt-1 text-sm text-muted">
            Your shop needs a plan before it can open and take orders.
          </p>
          <Button size="lg" className="mt-3 w-full" onClick={onChoosePlan}>
            Choose a plan
          </Button>
        </div>
      )}
      <div className="mt-4 flex flex-col gap-2">
        {isOpen ? (
          <a href={`/s/${slug}`} target="_blank" rel="noreferrer">
            <Button variant="outline" className="w-full">See my shop as customers see it</Button>
          </a>
        ) : null}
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

/**
 * Plan selection (D-146F, owner directive 2026-12-10): required to
 * complete setup, from the real public catalogue (GET /subscription/plans).
 * Backend mechanics, mirrored exactly:
 *  - No current subscription → POST /subscription/plans with the chosen
 *    published version. A plan with trial days starts Trialing at once
 *    (no payment now; the first bill comes when the trial ends). A plan
 *    without a trial starts Pending with an invoice: operations stay
 *    paused until the manual payment (bank / JazzCash / Easypaisa) is
 *    submitted and verified — there is no online payment to invent.
 *  - A current entitled subscription (e.g. an auto-trial from before
 *    D-146F) is kept as-is; choosing a different plan schedules the
 *    change for the next renewal, never mid-period.
 * Continue is enabled only with an entitled plan, because the next steps
 * (branch, menu, opening) are refused by the backend without one.
 */
function PlanStep({ onBack, onDone }: { onBack: () => void; onDone: () => void }) {
  const queryClient = useQueryClient();
  const gate = usePlanGate();
  const plans = useQuery({ queryKey: ["subscription", "plans"], queryFn: subscriptionApi.plans });
  const [cycle, setCycle] = useState(0); // 0 = monthly, 1 = yearly
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const purchasable = (plans.data ?? []).filter((p) => p.publishedVersionId);
  const current = gate.subscription;
  // Choosing is only possible with NO subscription (POST /subscription/plans
  // refuses when one exists) or changing at renewal from an entitled one
  // (plan-change refuses Pending/Suspended/ended rows). Offering "Change to
  // X" for an unpaid/paused plan promised what the backend always refuses.
  const canChoose = !current || gate.entitled;
  const chosen = purchasable.find((p) => p.publishedVersionId === selected) ?? null;
  const isCurrentChoice = !!chosen && !!current && chosen.id === current.planId;

  const choose = async () => {
    if (!chosen?.publishedVersionId) return;
    setBusy(true);
    setErr(null);
    setNotice(null);
    try {
      if (!current) {
        const created = await subscriptionApi.choosePlan(chosen.publishedVersionId, cycle, true);
        if (created.trialAlreadyUsed) {
          setNotice(
            "Your shop already had its free trial, so there is no trial this time — your shop opens after your payment is checked and confirmed under “Plan & bills”.",
          );
        }
      } else if (!isCurrentChoice) {
        await subscriptionApi.planChange(chosen.publishedVersionId, cycle, null);
        setNotice(
          `Done. ${chosen.name} will start when your current plan period ends. Until then your shop keeps its current plan.`,
        );
      }
      await queryClient.invalidateQueries({ queryKey: ["subscription", "current"] });
      gate.refetch();
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <h1 className="mb-2 text-xl font-semibold">Choose your plan</h1>
      <p className="mb-4 text-muted">
        Your shop needs a plan before it can open: the plan decides your branches, your menu and
        how customers can order. Nothing is charged online — when payment is due, you pay by bank
        transfer, JazzCash or Easypaisa and we confirm it.
      </p>
      {current && gate.entitled ? (
        <div className="mb-4 rounded-card border border-line bg-surface p-4">
          <p className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="h-5 w-5 text-success" aria-hidden /> Your plan is on: {current.planName}
          </p>
          <p className="mt-1 text-sm text-muted">
            You can continue with this plan, or pick a different one below — a different plan
            starts when the current period ends.
          </p>
        </div>
      ) : current && !gate.entitled && gate.state !== "pending-payment" ? (
        <div className="mb-4 rounded-card border border-line bg-surface p-4">
          <p className="font-semibold">Your plan ({current.planName}) is not on right now</p>
          <p className="mt-1 text-sm text-muted">
            {gate.state === "suspended"
              ? "Your plan is paused, so your shop cannot open yet. Please contact support, or see “Plan & bills”."
              : "Your plan has ended. Renew it under “Plan & bills” to open your shop — a new plan cannot be picked here while this one is on your account."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link to="/app/subscription">
              <Button size="lg">Go to Plan &amp; bills</Button>
            </Link>
            <Button size="lg" variant="outline" onClick={() => gate.refetch()}>
              Check again
            </Button>
          </div>
        </div>
      ) : gate.state === "pending-payment" && current ? (
        <div className="mb-4 rounded-card border border-line bg-surface p-4">
          <p className="font-semibold">You chose {current.planName} — payment is still needed</p>
          <p className="mt-1 text-sm text-muted">
            {current.trialAlreadyUsed
              ? "Your shop already had its free trial, so there is no trial this time. Your shop opens after your payment is checked and confirmed. Pay under “Plan & bills”, then come back here."
              : "This plan has no free trial, so your shop opens after your payment is checked and confirmed. Pay under “Plan & bills”, then come back here."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link to="/app/subscription">
              <Button size="lg">See how to pay</Button>
            </Link>
            <Button size="lg" variant="outline" onClick={() => gate.refetch()}>
              I paid — check again
            </Button>
          </div>
        </div>
      ) : null}
      {err ? (
        <div className="mb-4">
          <ErrorState message={err} />
        </div>
      ) : null}
      {notice ? (
        <div className="mb-4">
          <SuccessNote>{notice}</SuccessNote>
        </div>
      ) : null}
      {plans.isLoading ? (
        <p className="text-muted">Loading plans…</p>
      ) : plans.isError ? (
        <ErrorState
          message="We could not load the plans. Please check your connection and try again."
          onRetry={() => void plans.refetch()}
        />
      ) : purchasable.length === 0 ? (
        <ErrorState message="No plan is available to choose just now. Please try again later, or contact support." />
      ) : (
        <>
          <div className="mb-4 flex gap-2" role="group" aria-label="Pay monthly or yearly">
            <Button
              variant={cycle === 0 ? "primary" : "outline"}
              aria-pressed={cycle === 0}
              onClick={() => setCycle(0)}
            >
              Pay monthly
            </Button>
            <Button
              variant={cycle === 1 ? "primary" : "outline"}
              aria-pressed={cycle === 1}
              onClick={() => setCycle(1)}
            >
              Pay yearly
            </Button>
          </div>
          <div className="flex flex-col gap-3" role="radiogroup" aria-label="Plans">
            {purchasable.map((plan) => {
              const price = planPriceForCycle(plan, cycle);
              const isSelected = selected === plan.publishedVersionId;
              const trialDays = plan.trialDays ?? 0;
              return (
                <button
                  key={plan.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => setSelected(plan.publishedVersionId ?? null)}
                  className={`rounded-card border p-4 text-start ${
                    isSelected ? "border-brand bg-brand-soft" : "border-line bg-surface"
                  }`}
                >
                  <span className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-base font-semibold">
                      {plan.name}
                      {plan.recommended ? (
                        <span className="ms-2 rounded-badge bg-brand px-2 py-0.5 text-xs font-bold text-on-brand">
                          Recommended
                        </span>
                      ) : null}
                      {current && plan.id === current.planId ? (
                        <span className="ms-2 text-sm font-semibold text-brand">Your plan now</span>
                      ) : null}
                    </span>
                    <span className="font-semibold">
                      {price == null ? "" : `${money(price, plan.currency)} / ${cycle === 1 ? "year" : "month"}`}
                    </span>
                  </span>
                  {plan.description ? (
                    <span className="mt-1 block text-sm text-muted">{plan.description}</span>
                  ) : null}
                  <span className="mt-1 block text-sm font-medium">
                    {trialDays > 0 && current?.trialAlreadyUsed
                      ? `Your shop already had its free trial, so payment is due first: ${money(price, plan.currency)} every ${cycle === 1 ? "year" : "month"}, starting when we confirm your payment.`
                      : trialDays > 0
                        ? `Free for ${trialDays} days first — no payment now. After that, ${money(price, plan.currency)} every ${cycle === 1 ? "year" : "month"}.`
                        : "No free trial — your shop opens after your first payment is confirmed."}
                  </span>
                  {plan.entitlements && plan.entitlements.length > 0 ? (
                    <span className="mt-2 block text-sm text-muted">
                      {plan.entitlements
                        .map((e) => {
                          const v = entitlementView(e);
                          return v.state === "included" ? v.label : `${v.label}: ${v.text}`;
                        })
                        .join(" · ")}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </>
      )}
      <div className="mt-5 flex flex-wrap gap-2">
        <Button size="lg" variant="outline" onClick={onBack}>
          Back
        </Button>
        {chosen && !isCurrentChoice && canChoose ? (
          <Button size="lg" variant="outline" disabled={busy} onClick={() => void choose()}>
            {busy
              ? "Please wait…"
              : current
                ? `Change to ${chosen.name} at renewal`
                : `Choose ${chosen.name}`}
          </Button>
        ) : null}
        <Button
          size="lg"
          className="flex-1"
          disabled={!gate.entitled}
          onClick={onDone}
        >
          Continue
        </Button>
      </div>
      {!gate.entitled ? (
        <p className="mt-2 text-sm text-muted">
          {gate.state === "pending-payment"
            ? "Continue opens when your payment is confirmed."
            : canChoose
              ? "Choose a plan above to continue. Without a plan, your branch, menu and shop opening stay paused."
              : "Continue opens when your plan is on again. Without a plan, your branch, menu and shop opening stay paused."}
        </p>
      ) : null}
    </section>
  );
}
