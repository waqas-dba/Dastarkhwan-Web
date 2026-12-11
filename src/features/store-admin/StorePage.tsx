import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, ExternalLink, MessageCircle, Store as StoreIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/input";
import { Switch } from "@/components/ui/misc";
import { Field, PageHeader, ConfirmDialog, SuccessNote, ErrorState, problemMessage } from "@/components/shared";
import { SkeletonPage } from "@/components/ui/misc";
import { qk } from "@/lib/api/queryKeys";
import { BUSINESS_TYPES, enumIndex } from "@/lib/enums";
import { enumName } from "@/lib/utils";
import { usePermissions } from "@/lib/auth/useSession";
import { ImageUpload } from "@/features/media/ImageUpload";
import { storeApi } from "./api";
import { BusinessSettings } from "./BusinessSettings";
import { BeforeYouOpen } from "./BeforeYouOpen";
import { checklistComplete, storeChecklist } from "./completeness";
import { catalogApi } from "@/features/catalog/api";
import { subscriptionApi } from "@/features/subscription/api";
import { shopPath, shopUrl, whatsAppShareUrl } from "./shopAddress";
import {
  brandingUrlToSave,
  brandingUrlWillBeRefused,
  emailError,
  percentError,
  normalizeSlug,
  phoneError,
  whatsAppError,
  slugError,
  websiteError,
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
const STORE_STATUS = ["Draft", "Active", "Suspended", "Closed"] as const;

export default function StorePage() {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const canManage = can("store.manage");
  const store = useQuery({ queryKey: qk.store, queryFn: storeApi.getStore });
  // "Before you open" inputs: branches, published menu and plan (enforced
  // at order/channel time, shown here before opening). Reads the user may
  // not make stay "unknown" and are not shown as missing.
  const branches = useQuery({ queryKey: qk.branches, queryFn: storeApi.listBranches });
  const mayReadPlan = can("subscription.view");
  const plan = useQuery({
    queryKey: qk.subscriptionCurrent,
    queryFn: subscriptionApi.current,
    enabled: mayReadPlan,
    retry: false,
  });
  const defaultMenu = useQuery({
    queryKey: qk.defaultMenu,
    queryFn: catalogApi.getDefaultMenu,
    retry: false,
  });
  const menuDetail = useQuery({
    queryKey: qk.menu(defaultMenu.data?.id ?? ""),
    queryFn: () => catalogApi.getMenu(defaultMenu.data!.id),
    enabled: !!defaultMenu.data?.id,
    retry: false,
  });
  const [form, setForm] = useState<Record<string, string>>({});
  const [isPublic, setIsPublic] = useState(false);
  const [businessType, setBusinessType] = useState<string>("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"suspend" | "close" | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  useEffect(() => {
    if (store.data) {
      const s = store.data;
      setForm({
        name: s.name ?? "",
        descriptionShort: s.descriptionShort ?? "",
        descriptionFull: s.descriptionFull ?? "",
        phone: s.phone ?? "",
        whatsAppNumber: s.whatsAppNumber ?? "",
        email: s.email ?? "",
        websiteUrl: s.websiteUrl ?? "",
        logoUrl: s.logoUrl ?? "",
        coverUrl: s.coverUrl ?? "",
        slug: s.slug ?? "",
        taxRatePercent: String(s.taxRatePercent ?? 0),
        serviceChargeRatePercent: String(s.serviceChargeRatePercent ?? 0),
        discountApprovalThresholdPercent:
          s.discountApprovalThresholdPercent == null ? "" : String(s.discountApprovalThresholdPercent),
      });
      setIsPublic(!!s.isPublic);
      setBusinessType(s.businessType == null ? "" : enumName(s.businessType, BUSINESS_TYPES));
    }
  }, [store.data]);

  if (store.isLoading) return <SkeletonPage />;
  if (store.isError || !store.data)
    return <ErrorState message={problemMessage(store.error)} onRetry={() => void store.refetch()} />;

  const s = store.data;
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setErr(null);
    setMsg(null);
    try {
      await fn();
      setMsg(ok);
      await queryClient.invalidateQueries({ queryKey: qk.store });
    } catch (e) {
      setErr(e instanceof Error && !(e as { code?: unknown }).code ? e.message : problemMessage(e));
    }
  };

  const statusName = enumName(s.status, STORE_STATUS);
  const shopLive = statusName === "Active" && s.isPublic;
  const planStatus = plan.data?.status;
  const checklist = storeChecklist(s, branches.data?.items ?? [], {
    menuReady:
      defaultMenu.isSuccess && menuDetail.isSuccess
        ? !!defaultMenu.data?.isPublished && (menuDetail.data?.items.length ?? 0) > 0
        : undefined,
    planActive:
      mayReadPlan && plan.isSuccess
        ? planStatus === 1 || planStatus === 2 || planStatus === "Trialing" || planStatus === "Active"
        : mayReadPlan && plan.isError
          ? false
          : undefined,
  });
  // The backend gate (store.incomplete) covers business type + contact, and
  // branch opening covers branch completeness. Start stays blocked in the
  // UI until the whole checklist is done (open branch, published menu,
  // active plan, public) — complete before public, per owner directive.
  const allReady = checklistComplete(checklist);

  const fail = (message: string) => {
    setMsg(null);
    setErr(message);
  };

  /** Validate-first (audit M11 + minors): business type may stay empty
   *  while Draft/Closed, but an open/paused shop may not clear it. */
  const profileError = (): string | null => {
    if (!form.name?.trim()) return "Please write your shop name.";
    if (form.name.trim().length > 160) return "The shop name is too long — at most 160 letters.";
    if ((form.descriptionShort ?? "").trim().length > 300)
      return "The short description is too long — at most 300 letters.";
    if ((form.descriptionFull ?? "").trim().length > 2000)
      return "The full description is too long — at most 2000 letters.";
    if (!businessType && (statusName === "Active" || statusName === "Suspended"))
      return "Please choose the kind of business — an open shop must keep one.";
    return (
      phoneError("phone number", form.phone ?? "") ??
      whatsAppError("WhatsApp number", form.whatsAppNumber ?? "") ??
      emailError(form.email ?? "") ??
      websiteError(form.websiteUrl ?? "")
    );
  };

  return (
    <div>
      <PageHeader
        title="My shop"
        subtitle={
          shopLive
            ? `Customers see your shop at /s/${s.slug}`
            : statusName === "Closed"
              ? "This shop is closed."
              : `Your shop is not open to customers yet — when you start it below, customers will see it at /s/${s.slug}`
        }
        action={
          <a href={`/s/${s.slug}`} target="_blank" rel="noreferrer">
            <Button variant="outline">
              <ExternalLink className="h-5 w-5" aria-hidden /> See my shop as customers see it
            </Button>
          </a>
        }
      />
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}

      <section className="mb-6 rounded-xl border border-line bg-surface p-5" aria-label="Shop details">
        <h2 className="mb-4 flex items-center gap-2 text-lg font-semibold">
          <StoreIcon className="h-5 w-5 text-brand" aria-hidden /> Shop details
        </h2>
        <Field label="Shop name" htmlFor="name">
          <Input id="name" value={form.name ?? ""} onChange={set("name")} disabled={!canManage} />
        </Field>
        <Field
          label="Kind of business"
          htmlFor="businessType"
          helper="Needed before your shop can open for orders."
        >
          <Select id="businessType" value={businessType} onChange={(e) => setBusinessType(e.target.value)} disabled={!canManage}>
            <option value="">Choose…</option>
            {BUSINESS_TYPES.map((b) => (
              <option key={b} value={b}>
                {BUSINESS_LABELS[b]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Short description" htmlFor="descriptionShort" optional helper="One line customers see first.">
          <Input id="descriptionShort" value={form.descriptionShort ?? ""} onChange={set("descriptionShort")} disabled={!canManage} />
        </Field>
        <Field label="Full description" htmlFor="descriptionFull" optional>
          <Textarea id="descriptionFull" value={form.descriptionFull ?? ""} onChange={set("descriptionFull")} disabled={!canManage} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Phone number customers call" htmlFor="phone" optional>
            <Input id="phone" type="tel" inputMode="tel" value={form.phone ?? ""} onChange={set("phone")} disabled={!canManage} />
          </Field>
          <Field label="WhatsApp number" htmlFor="whatsAppNumber" optional>
            <Input id="whatsAppNumber" type="tel" inputMode="tel" value={form.whatsAppNumber ?? ""} onChange={set("whatsAppNumber")} disabled={!canManage} />
          </Field>
          <Field label="Email" htmlFor="email" optional>
            <Input id="email" type="email" inputMode="email" value={form.email ?? ""} onChange={set("email")} disabled={!canManage} />
          </Field>
          <Field label="Website" htmlFor="websiteUrl" optional helper="A full secure link starting with https://">
            <Input id="websiteUrl" type="url" value={form.websiteUrl ?? ""} onChange={set("websiteUrl")} disabled={!canManage} />
          </Field>
        </div>
        <Switch checked={isPublic} onChange={setIsPublic} disabled={!canManage} label="Customers can see my shop online" />
        {canManage ? (
          <Button
            className="mt-3"
            onClick={() => {
              const problem = profileError();
              if (problem) {
                fail(problem);
                return;
              }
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
                    defaultCurrency: s.defaultCurrency ?? "PKR",
                    defaultLocale: s.defaultLocale ?? "en-PK",
                    isPublic,
                    businessType: businessType ? enumIndex(BUSINESS_TYPES, businessType) : null,
                  }),
                businessType
                  ? "Shop details saved."
                  : "Shop details saved. Choose the kind of business before you start the shop — it cannot open without one.",
              );
            }}
          >
            Save shop details
          </Button>
        ) : null}
      </section>

      <section className="mb-6 rounded-xl border border-line bg-surface p-5" aria-label="Pictures">
        <h2 className="mb-2 text-lg font-semibold">Pictures</h2>
        <p className="mb-4 text-sm text-muted">
          Choose a picture from your phone or computer — customers see it on your shop page. If you paste a
          link instead, it must be a secure link starting with https://.
        </p>
        <div className="mb-5">
          <p className="mb-1 text-sm font-medium text-ink" id="logoLabel">Shop logo <span className="font-normal text-muted">(optional)</span></p>
          <ImageUpload
            id="logoUpload"
            purpose="store-logo"
            value={form.logoUrl || null}
            onChange={(url) => setForm((f) => ({ ...f, logoUrl: url ?? "" }))}
            disabled={!canManage}
            previewClassName="h-20 w-20 rounded-xl object-cover"
          />
        </div>
        <div className="mb-4">
          <p className="mb-1 text-sm font-medium text-ink" id="coverLabel">Cover picture <span className="font-normal text-muted">(optional)</span></p>
          <ImageUpload
            id="coverUpload"
            purpose="store-cover"
            value={form.coverUrl || null}
            onChange={(url) => setForm((f) => ({ ...f, coverUrl: url ?? "" }))}
            disabled={!canManage}
            previewClassName="aspect-[3/1] w-full rounded-xl object-cover"
          />
        </div>
        {canManage ? (
          <Button
            variant="outline"
            onClick={() => {
              // D-146B: uploaded pictures save by their relative
              // /media/files/… url on any origin; a pasted link must be
              // https. Flag a certainly-refused value before round-trip.
              if (brandingUrlWillBeRefused(form.logoUrl) || brandingUrlWillBeRefused(form.coverUrl)) {
                fail(
                  "Picture links must start with https:// — or upload the picture here and it will save as it is.",
                );
                return;
              }
              void run(
                () =>
                  storeApi.updateBranding({
                    logoUrl: brandingUrlToSave(form.logoUrl),
                    coverUrl: brandingUrlToSave(form.coverUrl),
                  }),
                "Pictures saved.",
              );
            }}
          >
            Save pictures
          </Button>
        ) : null}
      </section>

      <section className="mb-6 rounded-xl border border-line bg-surface p-5" aria-label="Money settings">
        <h2 className="mb-4 text-lg font-semibold">Money settings</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Tax percent" htmlFor="tax" helper="Added to new orders only.">
            <Input id="tax" type="number" inputMode="decimal" min={0} max={100} step="0.01" value={form.taxRatePercent ?? ""} onChange={set("taxRatePercent")} disabled={!canManage} />
          </Field>
          <Field label="Service charge percent" htmlFor="serviceCharge" helper="Added to new orders only.">
            <Input id="serviceCharge" type="number" inputMode="decimal" min={0} max={100} step="0.01" value={form.serviceChargeRatePercent ?? ""} onChange={set("serviceChargeRatePercent")} disabled={!canManage} />
          </Field>
          <Field label="Large discount needs approval above %" htmlFor="threshold" optional helper="Leave empty for no limit.">
            <Input id="threshold" type="number" inputMode="decimal" min={0} max={100} step="0.01" value={form.discountApprovalThresholdPercent ?? ""} onChange={set("discountApprovalThresholdPercent")} disabled={!canManage} />
          </Field>
        </div>
        {canManage ? (
          <Button
            variant="outline"
            onClick={() => {
              const problem =
                percentError("tax percent", form.taxRatePercent ?? "") ??
                percentError("service charge percent", form.serviceChargeRatePercent ?? "") ??
                percentError(
                  "large-discount approval percent",
                  form.discountApprovalThresholdPercent ?? "",
                  true,
                );
              if (problem) {
                fail(problem);
                return;
              }
              void run(async () => {
                const steps: [string, () => Promise<unknown>][] = [
                  ["tax percent", () => storeApi.setTax(Number(form.taxRatePercent))],
                  [
                    "service charge percent",
                    () => storeApi.setServiceCharge(Number(form.serviceChargeRatePercent)),
                  ],
                  [
                    "large-discount approval percent",
                    () =>
                      storeApi.setDiscountThreshold(
                        (form.discountApprovalThresholdPercent ?? "").trim() === ""
                          ? null
                          : Number(form.discountApprovalThresholdPercent),
                      ),
                  ],
                ];
                for (const [label, step] of steps) {
                  try {
                    await step();
                  } catch (e) {
                    throw new Error(
                      `The ${label} could not be saved: ${problemMessage(e)} Settings before it in this list were saved; please fix this one and save again.`,
                    );
                  }
                }
              }, "Money settings saved.");
            }}
          >
            Save money settings
          </Button>
        ) : null}
      </section>

      <section className="mb-6 rounded-xl border border-line bg-surface p-5" aria-label="Your shop's web address">
        <h2 className="mb-2 text-lg font-semibold">Your shop&apos;s web address</h2>
        <p className="mb-3 text-sm text-muted">
          Your shop has one web address. This is the address you print on tables and share with customers:
        </p>
        <p className="mb-3 break-all rounded-lg bg-brand-soft/50 px-3 py-2.5 text-base font-semibold text-ink">
          <bdi>{shopUrl(window.location.origin, s.slug)}</bdi>
        </p>
        <div className="mb-4 flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() =>
              void navigator.clipboard
                .writeText(shopUrl(window.location.origin, s.slug))
                .then(() => {
                  setCopied(true);
                  setCopyFailed(false);
                  window.setTimeout(() => setCopied(false), 2000);
                })
                .catch(() => setCopyFailed(true))
            }
          >
            {copied ? (
              <>
                <Check className="h-4 w-4" aria-hidden /> Copied
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" aria-hidden /> Copy address
              </>
            )}
          </Button>
          <a href={whatsAppShareUrl(window.location.origin, s.slug, s.name)} target="_blank" rel="noreferrer">
            <Button variant="outline">
              <MessageCircle className="h-4 w-4" aria-hidden /> Share on WhatsApp
            </Button>
          </a>
          <a href={shopPath(s.slug)} target="_blank" rel="noreferrer">
            <Button variant="outline">
              <ExternalLink className="h-4 w-4" aria-hidden /> Open my shop page
            </Button>
          </a>
        </div>
        {copyFailed ? (
          <p className="mb-3 text-sm text-warning">Copying did not work on this device — please copy the address by hand.</p>
        ) : null}
        <p className="mb-4 text-sm text-muted">
          You can change the last part of the address below. If you change it, your old address keeps working too —
          printed links and QR codes never break, and nobody else can take your old address.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[220px] flex-1">
            <Field
              label="Address name"
              htmlFor="slug"
              helper="3 to 80 small letters, numbers or dashes, like my-restaurant."
            >
              <Input id="slug" value={form.slug ?? ""} onChange={set("slug")} disabled={!canManage} />
            </Field>
          </div>
          {canManage ? (
            <Button
              variant="outline"
              onClick={() => {
                // Mirror backend NormalizeSlug: spaces/punctuation become
                // dashes instead of being refused by a stricter UI rule.
                const next = normalizeSlug(form.slug ?? "");
                if (next === s.slug) {
                  fail("That is already your address — nothing to change.");
                  return;
                }
                const problem = slugError(next);
                if (problem) {
                  fail(problem);
                  return;
                }
                void run(() => storeApi.changeSlug(next), "Address changed. Your old address still works.");
              }}
            >
              Change address
            </Button>
          ) : null}
        </div>
        <p className="mt-2 text-sm">
          <Link className="font-semibold text-brand" to="/app/store/branches">
            Go to branches to print QR codes
          </Link>
          {" · "}
          <Link className="font-semibold text-brand" to="/app/store/domains">
            Connect your own web address
          </Link>
        </p>
      </section>

      <BusinessSettings />

      {statusName === "Draft" || statusName === "Suspended" ? (
        <BeforeYouOpen items={checklist} />
      ) : null}

      {canManage ? (
        <section className="rounded-xl border border-danger/40 bg-surface p-5" aria-label="Shop status">
          <h2 className="mb-2 text-lg font-semibold">Shop status: {statusName}</h2>
          <p className="mb-4 text-sm text-muted">Closing the shop is final. Pausing hides your shop from customers until you start it again.</p>
          <div className="flex flex-wrap gap-2">
            {statusName === "Draft" ? (
              <Button
                disabled={!allReady}
                onClick={() => {
                  // The SAVED type is what the backend checks (M11): a type
                  // picked above but not saved does not count yet.
                  if (s.businessType == null) {
                    fail(
                      businessType
                        ? "Press “Save shop details” above first — the kind of business must be saved before the shop can start."
                        : "Choose the kind of business in Shop details above and save — your shop cannot open for orders without it.",
                    );
                    return;
                  }
                  void run(() => storeApi.lifecycle("activate"), "Your shop is now open for customers.");
                }}
              >
                Start shop
              </Button>
            ) : null}
            {statusName === "Suspended" ? (
              <Button disabled={!allReady} onClick={() => void run(() => storeApi.lifecycle("reactivate"), "Your shop is open again.")}>Re-open shop</Button>
            ) : null}
            {statusName === "Active" ? (
              <Button variant="outline" onClick={() => setConfirm("suspend")}>
                Pause shop
              </Button>
            ) : null}
            {statusName !== "Closed" ? (
              <Button variant="destructive" onClick={() => setConfirm("close")}>
                Close shop forever
              </Button>
            ) : null}
          </div>
        </section>
      ) : null}

      <ConfirmDialog
        open={confirm === "suspend"}
        title="Pause your shop?"
        body="Customers will not see your shop or be able to order until you start it again."
        confirmLabel="Pause shop"
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          void run(() => storeApi.lifecycle("suspend"), "Your shop is paused.");
        }}
      />
      <ConfirmDialog
        open={confirm === "close"}
        title="Close your shop forever?"
        body="This cannot be undone. Your shop, menu and ordering will stop permanently."
        confirmLabel="Close forever"
        destructive
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          void run(() => storeApi.lifecycle("close"), "Your shop is closed.");
        }}
      />
    </div>
  );
}
