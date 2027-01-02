import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, IdCard, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ErrorState, SectionCard, problemMessage } from "@/components/shared";
import { cn } from "@/lib/utils";
import { subscriptionApi, type BillingDetails } from "./api";

/**
 * Plan & bills → Details (owner 2027-01-02 prototype): billing
 * details form beside agreed terms, balanced fields — paired
 * inputs share one top baseline, name radio cards equal height,
 * both cards share one bottom on desktop. Optional empty fields
 * are fine, no error; filled-wrong says "or clear it".
 */

export interface AgreedTermsRow {
  label: string;
  value: string;
}

const emailError = (v: string) =>
  v.trim() === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())
    ? null
    : "This email does not look right — or clear it. Empty is fine.";
const mobileError = (v: string) => {
  if (v.trim() === "") return null;
  const digits = v.replace(/\D/g, "");
  return /^[+\d][\d\s-]*$/.test(v.trim()) && digits.length >= 10 && digits.length <= 15
    ? null
    : "This mobile number does not look right — or clear it. Empty is fine.";
};

function PairedField({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint: string;
  error?: string | null;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col">
      <span className="text-sm font-semibold text-ink">{label}</span>
      <span className="min-h-[20px] text-sm text-muted">{hint}</span>
      <div className="mt-auto pt-1">{children}</div>
      {error ? (
        <span role="alert" className="mt-1 text-sm font-medium text-danger">
          {error}
        </span>
      ) : null}
    </div>
  );
}

export default function BillingDetailsTab({
  canManage,
  terms,
  copyText,
  billDetail,
}: {
  canManage: boolean;
  terms: AgreedTermsRow[];
  copyText: string;
  billDetail?: React.ReactNode;
}) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["subscription", "billing-details"],
    queryFn: subscriptionApi.billingDetails,
  });
  const [form, setForm] = useState<Omit<BillingDetails, "shopName"> | null>(null);
  const [differentName, setDifferentName] = useState(false);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => {
    if (query.data && form === null) {
      const { shopName: _ignoredShopName, ...rest } = query.data; void _ignoredShopName;
      setForm(rest);
      setDifferentName(rest.legalName != null && rest.legalName.trim() !== "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query.data]);

  const save = useMutation({
    mutationFn: (body: Omit<BillingDetails, "shopName">) =>
      subscriptionApi.updateBillingDetails(body),
    onSuccess: async (data) => {
      const { shopName: _ignoredShopName, ...rest } = data; void _ignoredShopName;
      setForm(rest);
      setDifferentName(rest.legalName != null && rest.legalName.trim() !== "");
      setSavedNote("Billing details saved.");
      await queryClient.invalidateQueries({ queryKey: ["subscription"] });
    },
  });

  if (query.isLoading || (query.data && form === null)) {
    return (
      <SectionCard ariaLabel="Billing details">
        <p className="text-sm text-muted" role="status">
          Loading billing details…
        </p>
      </SectionCard>
    );
  }
  if (query.isError || !query.data || !form) {
    return (
      <SectionCard ariaLabel="Billing details">
        <ErrorState
          inCard
          message={problemMessage(query.error)}
          onRetry={() => void query.refetch()}
        />
      </SectionCard>
    );
  }

  const shopName = query.data.shopName;
  const baseline: Omit<BillingDetails, "shopName"> = {
    legalName: query.data.legalName,
    billingEmail: query.data.billingEmail,
    billingMobile: query.data.billingMobile,
    address: query.data.address,
    taxNumber: query.data.taxNumber,
  };
  const effective: Omit<BillingDetails, "shopName"> = {
    ...form,
    legalName: differentName ? form.legalName : null,
  };
  const dirty = JSON.stringify(effective) !== JSON.stringify(baseline);
  const eErr = emailError(form.billingEmail ?? "");
  const mErr = mobileError(form.billingMobile ?? "");
  const set = (patch: Partial<Omit<BillingDetails, "shopName">>) => {
    setSavedNote(null);
    setForm((f) => (f ? { ...f, ...patch } : f));
  };
  const discard = () => {
    setForm(baseline);
    setDifferentName(baseline.legalName != null && baseline.legalName.trim() !== "");
    setSavedNote(null);
  };

  return (
    <div>
      {billDetail}
      <div className="grid items-stretch gap-4 lg:grid-cols-2">
        <SectionCard ariaLabel="Billing details" className="flex flex-col">
          <h2 className="mb-1 flex items-center gap-2 text-base font-semibold">
            <IdCard className="h-5 w-5 text-brand" aria-hidden /> Billing details
          </h2>
          <p className="mb-4 text-sm text-muted">
            Name and contact used on your bills. Customers never see these.
          </p>
          <fieldset disabled={!canManage || save.isPending} className="flex flex-1 flex-col gap-4">
            <div>
              <p className="text-sm font-semibold text-ink">Name for bills</p>
              <p className="mb-2 text-sm text-muted">
                Same as shop name by default — do not type it again.
              </p>
              <div className="grid items-stretch gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Name for bills">
                {[
                  {
                    value: false,
                    title: "Same as shop name",
                    sub: `${shopName} — recommended`,
                  },
                  {
                    value: true,
                    title: "Different legal name",
                    sub: "Optional, only if needed",
                  },
                ].map((opt) => {
                  const active = differentName === opt.value;
                  return (
                    <button
                      key={opt.title}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => {
                        setSavedNote(null);
                        setDifferentName(opt.value);
                      }}
                      className={cn(
                        "flex min-h-touch items-start gap-2 rounded-control border px-3 py-2 text-left lg:min-h-control",
                        active
                          ? "border-brand bg-brand-soft"
                          : "border-line bg-surface hover:bg-brand-soft/50",
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2",
                          active ? "border-brand bg-brand text-on-brand" : "border-line bg-surface",
                        )}
                      >
                        {active ? <Check className="h-3.5 w-3.5" aria-hidden /> : null}
                      </span>
                      <span className="min-w-0">
                        <span className="block font-semibold text-ink">{opt.title}</span>
                        <span className="block break-words text-sm text-muted">{opt.sub}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
              {differentName ? (
                <div className="mt-3">
                  <PairedField label="Legal business name (optional)" hint="Empty is fine — shop name is used.">
                    <Input
                      aria-label="Legal business name (optional)"
                      maxLength={160}
                      value={form.legalName ?? ""}
                      placeholder={shopName}
                      onChange={(e) => set({ legalName: e.target.value || null })}
                    />
                  </PairedField>
                </div>
              ) : null}
            </div>
            <div className="grid items-stretch gap-3 sm:grid-cols-2">
              <PairedField label="Billing email" hint="Bills go here." error={eErr}>
                <Input
                  aria-label="Billing email"
                  type="email"
                  autoComplete="email"
                  maxLength={254}
                  value={form.billingEmail ?? ""}
                  placeholder="you@example.com"
                  onChange={(e) => set({ billingEmail: e.target.value || null })}
                />
              </PairedField>
              <PairedField label="Billing mobile" hint="Billing questions only." error={mErr}>
                <Input
                  aria-label="Billing mobile"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  maxLength={20}
                  value={form.billingMobile ?? ""}
                  placeholder="0300 1234567"
                  onChange={(e) => set({ billingMobile: e.target.value || null })}
                />
              </PairedField>
            </div>
            <div className="grid items-stretch gap-3 sm:grid-cols-2">
              <PairedField label="Address (optional)" hint="Empty is fine.">
                <Input
                  aria-label="Address (optional)"
                  maxLength={500}
                  value={form.address ?? ""}
                  placeholder="Shop address for bills"
                  onChange={(e) => set({ address: e.target.value || null })}
                />
              </PairedField>
              <PairedField label="Tax / NTN number (optional)" hint="Only if wanted on bills.">
                <Input
                  aria-label="Tax / NTN number (optional)"
                  maxLength={40}
                  value={form.taxNumber ?? ""}
                  placeholder="Optional"
                  onChange={(e) => set({ taxNumber: e.target.value || null })}
                />
              </PairedField>
            </div>
            {!canManage ? (
              <p className="text-sm text-muted">
                Ask the shop owner to change billing details — your job does not include
                managing the plan.
              </p>
            ) : null}
          </fieldset>
          {save.isError ? (
            <div className="mt-3">
              <ErrorState inCard message={problemMessage(save.error)} />
            </div>
          ) : null}
          {savedNote && !dirty ? (
            <p className="mt-3 text-sm font-medium text-success" role="status">
              {savedNote}
            </p>
          ) : null}
          {dirty && canManage ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-control border border-warning bg-warning-soft px-3 py-2">
              <span className="font-semibold">Unsaved billing details</span>
              <span className="flex gap-2">
                <Button size="sm" variant="outline" disabled={save.isPending} onClick={discard}>
                  Discard
                </Button>
                <Button
                  size="sm"
                  disabled={save.isPending || !!eErr || !!mErr}
                  onClick={() => save.mutate(effective)}
                >
                  {save.isPending ? "Please wait…" : "Save details"}
                </Button>
              </span>
            </div>
          ) : null}
        </SectionCard>

        <SectionCard ariaLabel="Your agreed terms" className="flex flex-col">
          <h2 className="mb-3 flex items-center gap-2 text-base font-semibold">
            <ShieldCheck className="h-5 w-5 text-brand" aria-hidden /> Your agreed terms
          </h2>
          <dl className="flex flex-1 flex-col">
            {terms.map((row) => (
              <div
                key={row.label}
                className="flex flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 border-b border-line py-2 last:border-b-0"
              >
                <dt className="text-muted">{row.label}</dt>
                <dd className="min-w-0 break-words text-right font-semibold">{row.value}</dd>
              </div>
            ))}
          </dl>
          <Button
            variant="outline"
            className="mt-4 w-full"
            onClick={() => {
              void (async () => {
                try {
                  await navigator.clipboard.writeText(copyText);
                  setCopyState("copied");
                } catch {
                  setCopyState("failed");
                }
              })();
            }}
          >
            {copyState === "copied" ? (
              <Check className="h-4 w-4" aria-hidden />
            ) : (
              <Copy className="h-4 w-4" aria-hidden />
            )}
            {copyState === "copied" ? "Copied" : "Copy details for support"}
          </Button>
          <p className="mt-2 text-sm text-muted" aria-live="polite">
            {copyState === "failed"
              ? "Copy did not work — please write the details down instead. "
              : ""}
            Never share your password with anyone, including support. We only need your PAY-
            or BILL- number.
          </p>
        </SectionCard>
      </div>
    </div>
  );
}
