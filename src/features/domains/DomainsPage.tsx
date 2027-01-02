import { useEffect, useMemo, useState } from "react";
import { PERM } from "@/lib/permissions";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Eye,
  Globe,
  HelpCircle,
  Info,
  Link2,
  ListOrdered,
  MapPin,
  QrCode,
  Search,
  SearchCheck,
  Send,
  ShieldCheck,
  Star,
  Store as StoreIcon,
  Trash2,
  Type,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { SkeletonPage } from "@/components/ui/misc";
import {
  ConfirmDialog,
  ErrorState,
  Field,
  PageHeader,
  SuccessNote,
  problemMessage,
} from "@/components/shared";
import { Link } from "react-router-dom";
import { usePermissions } from "@/lib/auth/useSession";
import { subscriptionApi } from "@/features/subscription/api";
import { formatDate } from "@/lib/format";
import { qk } from "@/lib/api/queryKeys";
import { storeApi } from "@/features/store-admin/api";
import { ShopOwnerOnlyLock, ShopPrototypeCard, ShopWholeShopRow } from "@/features/store-admin/shopPrototypeCard";
import { domainsApi, type DomainDto, type DomainVerification } from "./api";
import { DomainStatusBadge } from "./DomainStatusBadge";
import { domainOwnershipView, domainServingView, domainStatusView, normalizeHost } from "./status";
import { useUnsavedGuard } from "@/components/shared/unsavedGuard";
import type { StoreTabPageProps } from "@/features/store-admin/storeTabs";

const DOMAINS_KEY = ["store", "domains"] as const;

const GUIDES: Record<string, string[]> = {
  godaddy: [
    "Open GoDaddy and sign in.",
    "Open “My Products”, then your address.",
    "Open “DNS” → “Add New Record”.",
    "Add the proof line below — copy, paste, Save.",
  ],
  namecheap: [
    "Open Namecheap and sign in.",
    "Open “Domain List” → “Manage” beside your address.",
    "Open “Advanced DNS” → “Add New Record”.",
    "Add the proof line below — copy, paste, Save.",
  ],
  hostinger: [
    "Open Hostinger and sign in.",
    "Open “Domains”, then your address.",
    "Open “DNS / Nameservers” → “Add record”.",
    "Add the proof line below — copy, paste, Save.",
  ],
  other: [
    "Open the website where you bought your address and sign in.",
    "Find your address, then a page called “DNS”.",
    "Choose “Add record” (or “Add line”).",
    "Add the proof line below — copy, paste, Save.",
  ],
};

/**
 * Your web address (owner prototype 2027-01-02): ONE address for the
 * whole business — free /{slug} (business name once) and, when added
 * and live, the own domain shown on this page only. No branch links
 * anywhere: the customer chooses city + branch inside. Old /s/{slug}
 * links redirect to the clean address.
 *
 * Contract truth kept: the proof line (TXT) is shown once by
 * POST /store/domains; proved ≠ live until chosen as main AND the
 * plan includes store.custom_domain. No CNAME target is invented —
 * the backend contract gives no pointing target, so the page says
 * exactly that instead of printing a sample target.
 */
export default function DomainsPage({ embedded = false, onDirtyChange }: StoreTabPageProps = {}) {
  const queryClient = useQueryClient();
  const { canTenant, access, isLoading: accessLoading } = usePermissions();
  // Owner-only (prototype lock): real isOwner from GET /access/me,
  // never store.manage alone — a branch manager holding store
  // permissions must see the lock, not fire owner-only calls that
  // 403 (review 2027-01-02). Permission still required too:
  // isOwner grants nothing server-side by itself.
  const isOwner = access?.isOwner === true;
  const canManage = isOwner && canTenant(PERM.storeManage);
  const domains = useQuery({ queryKey: DOMAINS_KEY, queryFn: domainsApi.listDomains, enabled: canManage });
  const store = useQuery({ queryKey: qk.store, queryFn: storeApi.getStore, enabled: canManage, retry: false });
  const branches = useQuery({
    queryKey: ["store", "branches", "domain-preview"],
    queryFn: storeApi.listBranches,
    enabled: canManage,
    retry: false,
  });
  const canReadPlan = canTenant(PERM.subscriptionView);
  const currentSub = useQuery({
    queryKey: ["subscription", "current"],
    queryFn: subscriptionApi.current,
    enabled: canReadPlan,
    retry: false,
  });
  const entitled: boolean | null = currentSub.data
    ? (currentSub.data.entitlements ?? []).some(
        (e) => e.featureKey === "store.custom_domain" && (e.booleanValue === true || e.unlimited === true),
      )
    : null;

  const [host, setHost] = useState("");
  const [hostError, setHostError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [checkedId, setCheckedId] = useState<string | null>(null);
  const [proofs, setProofs] = useState<Record<string, DomainVerification>>({});
  const hostDirty = host.trim() !== "";
  const unsavedDialog = useUnsavedGuard(hostDirty && !busy, !embedded);
  useEffect(() => {
    onDirtyChange?.(hostDirty);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- report value only
  }, [hostDirty]);
  const [confirm, setConfirm] = useState<
    | { kind: "delete"; domain: DomainDto }
    | { kind: "primary"; domain: DomainDto }
    | null
  >(null);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setErr(null);
    setMsg(null);
    setBusy(true);
    try {
      await fn();
      setMsg(ok);
      await queryClient.invalidateQueries({ queryKey: DOMAINS_KEY });
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const add = () => {
    const cleaned = normalizeHost(host);
    if (!cleaned) {
      setHostError(
        "That does not look like a web address. It should look like www.myrestaurant.pk — letters, numbers and dots only.",
      );
      return;
    }
    setHostError(null);
    void run(async () => {
      const result = await domainsApi.addDomain(cleaned);
      if (result?.domain?.id && result.verification) {
        setProofs((prev) => ({ ...prev, [result.domain.id]: result.verification }));
      }
      setHost("");
    }, "Address added. Now step 2 — add the proof line shown below where you bought your address. Copy it now: for safety it is shown only once.");
  };

  if (accessLoading && !access) return <SkeletonPage />;
  if (!canManage)
    return (
      <ShopOwnerOnlyLock
        title="Web address is owner-only"
        body="Only the shop owner can change the web address, so it can never be changed by mistake. Your branch work stays in Branches, Delivery and Tables & QR."
      />
    );
  if (domains.isLoading) return <SkeletonPage />;
  if (domains.isError)
    return (
      <ErrorState message={problemMessage(domains.error)} onRetry={() => void domains.refetch()} />
    );

  const list = domains.data ?? [];
  const slug = store.data?.slug ?? "";
  const freeAddress = slug ? `${window.location.host}/${slug}` : "";
  const freeUrl = slug ? `${window.location.origin}/${slug}` : "";
  const liveDomain = list.find((d) => domainServingView(d, entitled).serving);
  const step = list.length === 0 ? 1 : list.some((d) => domainStatusView(d.status).key === "waiting") ? 2 : 3;

  return (
    <div className="space-y-3">
      {embedded ? (
        <ShopWholeShopRow note="One address for the whole business. Free address always works — own address is extra." />
      ) : (
        <PageHeader
          title="Your web address"
          scope="Whole shop"
          subtitle="One address for the whole business. Free address always works — own address is extra."
        />
      )}
      {entitled === false ? (
        <p className="flex items-start gap-2 rounded-card border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-sm font-medium text-ink" role="note">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
          <span>
            <b>Your plan does not include your own web address.</b> You can add and prove it now,
            but it will open your shop only after your plan includes it. The free address keeps
            working.{" "}
            <Link className="font-semibold text-brand" to="/app/subscription">
              See plans
            </Link>
          </span>
        </p>
      ) : null}
      {msg ? <SuccessNote>{msg}</SuccessNote> : null}
      {err ? <ErrorState message={err} /> : null}

      <div className="grid gap-2.5 sm:grid-cols-3">
        {[
          { icon: Type, title: "1 · Type your address", sub: "The address you bought, like www.myrestaurant.pk. No address yet? The free address is enough to start." },
          { icon: ListOrdered, title: "2 · Add the proof line", sub: "Where you bought the address, paste the line we give you — copy buttons, nothing to type." },
          { icon: SearchCheck, title: "3 · Check, then go live", sub: "We check for you. Then one tap makes it your main address. Free address keeps working." },
        ].map((c) => (
          <div key={c.title} className="flex items-start gap-2.5 rounded-card border border-line bg-surface p-3">
            <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[8px] bg-brand-soft text-brand">
              <c.icon className="h-[18px] w-[18px]" aria-hidden />
            </span>
            <span>
              <b className="block text-sm text-ink">{c.title}</b>
              <span className="block text-xs font-semibold leading-snug text-muted">{c.sub}</span>
            </span>
          </div>
        ))}
      </div>

      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1.55fr)_minmax(280px,1fr)]">
        <div className="min-w-0 space-y-3">
          <ShopPrototypeCard
            title="Address customers use now"
            subtitle="Your free address always works — own address is extra"
            icon={<Globe aria-hidden />}
            chip={liveDomain ? "Own address live" : "Free address live"}
          >
            <div className="divide-y divide-line">
              <AddressRow
                icon={<StoreIcon className="h-[18px] w-[18px]" aria-hidden />}
                address={freeAddress || "Free address"}
                sub={
                  slug
                    ? `Clean free address — business name once. Old link ${window.location.host}/s/${slug} still opens: it sends customers to the clean address automatically. Nothing to reprint or change.`
                    : "Your free address loads with your shop details."
                }
                chip="Live now"
                copyUrl={freeUrl}
                openUrl={freeUrl}
              />
              {list.length === 0 ? (
                <AddressRow
                  icon={<Globe className="h-[18px] w-[18px]" aria-hidden />}
                  address="No own address yet"
                  sub="Optional — add yours below when ready"
                  chip="Optional"
                  chipTone="grey"
                />
              ) : (
                list.map((d) => {
                  const view = domainStatusView(d.status);
                  const serving = domainServingView(d, entitled).serving;
                  return (
                    <AddressRow
                      key={d.id}
                      icon={<Globe className="h-[18px] w-[18px]" aria-hidden />}
                      address={d.host}
                      sub={
                        d.formerPrimaryAtUtc && !d.isPrimary
                          ? "Old address — sends customers to your main address automatically. Nothing to reprint."
                          : serving
                            ? "Main address · customers open your shop here"
                          : view.key === "waiting"
                            ? "Waiting for the proof line · finish within 7 days"
                            : view.key === "ready"
                              ? "Proved yours · not main yet, shop does not open here yet"
                              : "Not opening your shop yet — see the reason below"
                      }
                      chip={d.formerPrimaryAtUtc && !d.isPrimary ? "Old address — sends to main" : serving ? "Live — main address" : view.label}
                      chipTone={serving ? "green" : "amber"}
                      copyUrl={`https://${d.host}`}
                      openUrl={serving ? `https://${d.host}` : undefined}
                    />
                  );
                })
              )}
            </div>
          </ShopPrototypeCard>

          <OneAddressPreview
            freeAddress={freeAddress}
            freeUrl={freeUrl}
            ownHost={liveDomain?.host ?? list[0]?.host ?? null}
            ownLive={!!liveDomain}
            branches={(branches.data?.items ?? []).map((b) => ({
              id: b.id,
              name: b.name,
              city: b.address?.city ?? "",
            }))}
          />

          <ShopPrototypeCard
            title={list.length === 0 ? "Add your own address" : "Your own address"}
            subtitle="Three easy steps · about 5 minutes of your time"
            icon={<Link2 aria-hidden />}
            chip={list.length ? (step === 2 ? "Step 2 of 3" : liveDomain ? "Done · live" : "One tap left") : undefined}
            chipTone={liveDomain ? "green" : "amber"}
          >
            <ol className="mb-3 flex flex-col gap-1.5 min-[420px]:flex-row" aria-label="Steps">
              {["Type address", "Add proof line", "Check + go live"].map((label, i) => {
                const n = i + 1;
                const done = n < step || !!liveDomain;
                const on = n === step && !liveDomain;
                return (
                  <li
                    key={label}
                    aria-current={on ? "step" : undefined}
                    className={`flex flex-1 items-center gap-2 rounded-card border px-2.5 py-2 text-xs font-bold ${
                      on ? "border-brand bg-brand-soft text-brand-deep" : "border-line bg-surface text-muted"
                    }`}
                  >
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs ${
                        done || on ? "bg-brand text-white" : "bg-line/60 text-muted"
                      }`}
                    >
                      {done ? <Check className="h-3.5 w-3.5" aria-hidden /> : n}
                    </span>
                    {label}
                  </li>
                );
              })}
            </ol>

            <p className="mb-3 flex items-start gap-2 rounded-card border border-line bg-brand-soft px-3 py-2 text-xs font-semibold text-brand-deep" role="note">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand" aria-hidden />
              <span>
                You need an address you already bought (for example from GoDaddy or Namecheap).
                Dastarkhwan does not sell addresses — and you do not need one to start selling.
              </span>
            </p>
            <div className="flex flex-wrap items-start gap-2">
              <div className="min-w-0 flex-1 basis-60">
                <Field label="Your web address" htmlFor="host" error={hostError ?? undefined}>
                  <Input
                    id="host"
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder="www.myrestaurant.pk"
                    inputMode="url"
                    autoComplete="off"
                    aria-describedby={hostError ? "host-error" : undefined}
                  />
                </Field>
                <p className="mt-1 text-xs font-semibold text-muted">
                  Type it exactly as you bought it. “www.” at the start is best.
                </p>
              </div>
              <Button className="mt-6 min-h-touch" disabled={busy || !host.trim()} onClick={add}>
                Add address
              </Button>
            </div>

            {list.length ? (
              <ul className="mt-4 space-y-3">
                {list.map((d) => (
                  <DomainCard
                    key={d.id}
                    domain={d}
                    entitled={entitled}
                    busy={busy}
                    justChecked={checkedId === d.id}
                    verification={proofs[d.id] ?? null}
                    onVerify={() =>
                      void run(async () => {
                        const updated = await domainsApi.verifyDomain(d.id);
                        setCheckedId(d.id);
                        return updated;
                      }, "Check finished. If this address is now proved, tap “Choose as main address” to make it live.")
                    }
                    onPrimary={() => setConfirm({ kind: "primary", domain: d })}
                    onDelete={() => setConfirm({ kind: "delete", domain: d })}
                  />
                ))}
              </ul>
            ) : null}
          </ShopPrototypeCard>
        </div>

        <ShopPrototypeCard
          title="If something does not work"
          subtitle="Plain answers, no technical words needed"
          icon={<HelpCircle aria-hidden />}
        >
          <div className="divide-y divide-line">
            {[
              { icon: Clock, title: "Check says “not found yet”", sub: "Normal. New lines can take a few minutes, sometimes a few hours. Wait, then press Check now again. Nothing breaks meanwhile." },
              { icon: AlertTriangle, title: "Old website still opens", sub: "The address is not pointing to your shop yet. Ask support for the pointing details for your address, add them exactly, wait, then check again." },
              { icon: Star, title: "Proved, but shop does not open", sub: "Proved only means “yours”. Press “Choose as main address” — that is the tap that makes it live." },
              { icon: ShieldCheck, title: "Never share your password", sub: "We never ask for the password or code of the place you bought your address. Anyone asking is not us." },
            ].map((h) => (
              <div key={h.title} className="flex items-start gap-2.5 py-2.5 first:pt-0 last:pb-0">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-warning-soft text-warning">
                  <h.icon className="h-[17px] w-[17px]" aria-hidden />
                </span>
                <span>
                  <b className="block text-sm text-ink">{h.title}</b>
                  <span className="block text-xs font-semibold leading-snug text-muted">{h.sub}</span>
                </span>
              </div>
            ))}
          </div>
          <CopyButton
            className="mt-3"
            label="Copy details for support"
            icon={<Send className="h-4 w-4" aria-hidden />}
            text={`Own address: ${list[0]?.host ?? "none yet"} · State: ${list[0] ? domainStatusView(list[0].status).label : "none"} · Plan includes own address: ${entitled === null ? "not checked" : entitled ? "yes" : "no"}`}
            done="Details copied — paste them in your support message. No password needed."
          />
        </ShopPrototypeCard>
      </div>

      <ConfirmDialog
        open={confirm?.kind === "primary"}
        title="Choose this as your main address?"
        body={
          confirm?.kind === "primary"
            ? `${confirm.domain.host} becomes the main address for your shop. Your free address keeps working too.`
            : ""
        }
        confirmLabel="Yes, choose it"
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          const d = confirm?.kind === "primary" ? confirm.domain : null;
          setConfirm(null);
          if (d)
            void run(
              () => domainsApi.setPrimaryDomain(d.id),
              "Done — this is now your main address. Your free address keeps working.",
            );
        }}
      />
      <ConfirmDialog
        open={confirm?.kind === "delete"}
        title="Remove this address?"
        body={
          confirm?.kind === "delete"
            ? `${confirm.domain.host} will be removed from your shop. Your free address keeps working, and you can add this address again later.`
            : ""
        }
        confirmLabel="Yes, remove it"
        destructive
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          const d = confirm?.kind === "delete" ? confirm.domain : null;
          setConfirm(null);
          if (d)
            void run(async () => {
              await domainsApi.deleteDomain(d.id);
              setProofs((prev) => {
                const next = { ...prev };
                delete next[d.id];
                return next;
              });
            }, "Address removed.");
        }}
      />
      {unsavedDialog}
    </div>
  );
}

function CopyButton({
  text,
  label,
  done,
  icon,
  className,
}: {
  text: string;
  label: string;
  done: string;
  icon?: React.ReactNode;
  className?: string;
}) {
  const [note, setNote] = useState<string | null>(null);
  return (
    <span className={className}>
      <Button
        variant="outline"
        size="sm"
        className="min-h-touch lg:min-h-[40px]"
        onClick={() =>
          void navigator.clipboard
            .writeText(text)
            .then(() => setNote(done))
            .catch(() => setNote("Copy did not work here — press and hold the text to copy it."))
        }
      >
        {icon ?? <Copy className="h-4 w-4" aria-hidden />} {label}
      </Button>
      {note ? (
        <span className="ms-2 text-xs font-semibold text-muted" role="status">
          {note}
        </span>
      ) : null}
    </span>
  );
}

function AddressRow({
  icon,
  address,
  sub,
  chip,
  chipTone = "green",
  copyUrl,
  openUrl,
}: {
  icon: React.ReactNode;
  address: string;
  sub: string;
  chip: string;
  chipTone?: "green" | "amber" | "grey";
  copyUrl?: string;
  openUrl?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2.5 py-2.5 first:pt-0 last:pb-0">
      <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[8px] bg-brand-soft text-brand">
        {icon}
      </span>
      <span className="min-w-0 flex-1 basis-52">
        <b className="block break-all text-sm text-ink">
          <bdi>{address}</bdi>
        </b>
        <span className="block text-xs font-semibold leading-snug text-muted">{sub}</span>
      </span>
      <span
        className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${
          chipTone === "amber"
            ? "bg-[#F7E8C8] text-[#7A5410]"
            : chipTone === "grey"
              ? "bg-[#E8E4DA] text-[#5A5348]"
              : "bg-brand-soft text-brand-deep"
        }`}
      >
        {chip}
      </span>
      {copyUrl || openUrl ? (
        <span className="flex shrink-0 flex-wrap gap-1.5">
          {copyUrl ? <CopyButton text={copyUrl} label="Copy" done="Copied." /> : null}
          {openUrl ? (
            <a href={openUrl} target="_blank" rel="noreferrer">
              <Button variant="outline" size="sm" className="min-h-touch lg:min-h-[40px]">
                <Eye className="h-4 w-4" aria-hidden /> Open
              </Button>
            </a>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

/** One address for the whole business: customer chooses city +
 *  branch inside. Preview only — no branch link is ever made. */
function OneAddressPreview({
  freeAddress,
  freeUrl,
  ownHost,
  ownLive,
  branches,
}: {
  freeAddress: string;
  freeUrl: string;
  ownHost: string | null;
  ownLive: boolean;
  branches: { id: string; name: string; city: string }[];
}) {
  const cities = useMemo(
    () => [...new Set(branches.map((b) => b.city).filter(Boolean))],
    [branches],
  );
  const [city, setCity] = useState("");
  const [q, setQ] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const activeCity = city && cities.includes(city) ? city : (cities[0] ?? "");
  const inCity = branches.filter((b) => !activeCity || b.city === activeCity);
  const needle = q.trim().toLowerCase();
  const found = inCity.filter((b) => !needle || `${b.name} ${b.city}`.toLowerCase().includes(needle));
  const shown = found.slice(0, 8);
  const selected = branches.find((b) => b.id === selectedId) ?? shown[0] ?? branches[0];
  const qrUrl = ownLive && ownHost ? `https://${ownHost}` : freeUrl;

  return (
    <ShopPrototypeCard
      title="One address for the whole business"
      subtitle="Customer chooses branch inside — no different link for every branch"
      icon={<MapPin aria-hidden />}
      chip={branches.length === 1 ? "1 branch" : `${branches.length} branches`}
      chipTone="grey"
    >
      <p className="mb-3 flex items-start gap-2 rounded-card border border-line bg-brand-soft px-3 py-2 text-xs font-semibold text-brand-deep" role="note">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand" aria-hidden />
        <span>
          <b>No different link for every branch.</b> Share one address. After opening it, the
          customer chooses city and branch inside — adding a branch needs no new link.
        </span>
      </p>
      <div className="rounded-card border border-brand/30 bg-surface p-3">
        <p className="mb-2 flex items-center gap-2 text-sm font-extrabold text-brand-deep">
          <span className="flex h-[30px] w-[30px] items-center justify-center rounded-[7px] bg-brand-soft text-brand">
            <Eye className="h-4 w-4" aria-hidden />
          </span>
          What customer sees inside
        </p>
        <p className="mb-3 flex flex-wrap items-center gap-1.5 rounded-control border border-line bg-bg px-2.5 py-2 text-sm font-bold">
          <code className="break-all font-mono text-[13px] text-brand-deep">{freeAddress || "Your free address"}</code>
          <span aria-hidden>→</span> Choose city <span aria-hidden>→</span> Choose branch
        </p>
        {branches.length > 1 ? (
          <>
            <div className="grid gap-2 min-[560px]:grid-cols-2">
              <div>
                <label htmlFor="domainCity" className="mb-1 block text-label text-ink">
                  1 · Your city
                </label>
                <Select
                  id="domainCity"
                  value={activeCity}
                  onChange={(e) => {
                    setCity(e.target.value);
                    setQ("");
                  }}
                  className="min-h-touch w-full"
                >
                  {cities.map((c) => (
                    <option key={c} value={c}>
                      {c} · {branches.filter((b) => b.city === c).length} branch
                      {branches.filter((b) => b.city === c).length === 1 ? "" : "es"}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <label htmlFor="domainBranchSearch" className="mb-1 block text-label text-ink">
                  2 · Find your branch
                </label>
                <div className="relative">
                  <Search className="absolute start-3 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-muted" aria-hidden />
                  <Input
                    id="domainBranchSearch"
                    type="search"
                    placeholder="Search branch in this city"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    className="min-h-touch ps-10"
                  />
                </div>
              </div>
            </div>
            <p className="mb-2 mt-2 text-xs font-semibold text-muted" role="status">
              {found.length
                ? `Showing ${shown.length} of ${found.length} branches in ${activeCity}${found.length > 8 ? " — type to narrow" : ""}`
                : `No branch in ${activeCity} matches — clear search.`}
            </p>
            <div className="space-y-1.5">
              {shown.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  aria-pressed={selected?.id === b.id}
                  onClick={() => setSelectedId(b.id)}
                  className={`flex min-h-[52px] w-full items-center gap-2 rounded-card border px-3 py-2 text-start ${
                    selected?.id === b.id ? "border-brand bg-brand-soft" : "border-line bg-surface"
                  }`}
                >
                  <span className="min-w-0 flex-1">
                    <b className="block truncate text-sm text-ink">{b.name}</b>
                    <span className="block text-xs font-semibold text-muted">{b.city}</span>
                  </span>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${
                      selected?.id === b.id ? "bg-white text-brand-deep" : "bg-[#E8E4DA] text-[#5A5348]"
                    }`}
                  >
                    {selected?.id === b.id ? "✓ Selected" : "Choose inside"}
                  </span>
                </button>
              ))}
            </div>
          </>
        ) : null}
        <div className="mt-3 divide-y divide-line border-t border-line">
          <AddressRow
            icon={<StoreIcon className="h-[18px] w-[18px]" aria-hidden />}
            address={freeAddress || "Free address"}
            sub={
              branches.length <= 1
                ? "Only one branch, so no branch choice is needed."
                : selected
                  ? `Customer chose ${selected.name}${selected.city ? `, ${selected.city}` : ""} inside — the address stays the same for every branch.`
                  : "The address stays the same for every branch."
            }
            chip="One address"
            copyUrl={freeUrl}
            openUrl={freeUrl}
          />
          {ownHost ? (
            <AddressRow
              icon={<Globe className="h-[18px] w-[18px]" aria-hidden />}
              address={ownHost}
              sub={`Same one business address on your own domain · branch still chosen inside · ${ownLive ? "live now" : "works after own domain is live"}`}
              chip={ownLive ? "Live now" : "After domain live"}
              chipTone={ownLive ? "green" : "grey"}
              copyUrl={`https://${ownHost}`}
              openUrl={ownLive ? `https://${ownHost}` : undefined}
            />
          ) : null}
          <AddressRow
            icon={<QrCode className="h-[18px] w-[18px]" aria-hidden />}
            address="Shop QR uses this same business address"
            sub="Print one shop QR; scan opens the shop, then customer chooses branch inside. Table QR stays separate for each table."
            chip="One QR"
            copyUrl={qrUrl}
          />
        </div>
      </div>
    </ShopPrototypeCard>
  );
}

function DomainCard({
  domain: d,
  entitled,
  busy,
  justChecked,
  verification,
  onVerify,
  onPrimary,
  onDelete,
}: {
  domain: DomainDto;
  entitled: boolean | null;
  busy: boolean;
  justChecked: boolean;
  verification: DomainVerification | null;
  onVerify: () => void;
  onPrimary: () => void;
  onDelete: () => void;
}) {
  const view = domainStatusView(d.status);
  const showProof = view.key === "waiting" && verification;
  const [savedProof, setSavedProof] = useState(false);
  const [registrar, setRegistrar] = useState("godaddy");
  const ownership = domainOwnershipView(d);
  const serving = domainServingView(d, entitled);
  return (
    <li className="rounded-card border border-line bg-surface p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="break-all text-base font-semibold text-ink">
          <bdi>{d.host}</bdi>
        </p>
        <span className="flex flex-wrap items-center gap-2">
          {d.isPrimary ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2.5 py-1 text-xs font-bold text-brand-deep">
              <Star className="h-3.5 w-3.5" aria-hidden /> Main address
            </span>
          ) : null}
          <DomainStatusBadge status={d.status} />
        </span>
      </div>
      <p className="mt-1 text-sm text-muted">{view.hint}</p>
      {ownership ? (
        <p className="mt-2 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="alert">
          {ownership.text}
        </p>
      ) : d.lastOwnershipCheckAtUtc && view.key !== "waiting" ? (
        <p className="mt-1 text-sm text-muted">
          Ownership last checked {formatDate(d.lastOwnershipCheckAtUtc)} — we re-check it from
          time to time, and you can press Check now any time.
        </p>
      ) : null}
      {view.key === "waiting" && d.pendingExpiresAtUtc ? (
        <p className="mt-1 text-sm font-medium text-warning" role="note">
          Finish by {formatDate(d.pendingExpiresAtUtc)} — if the proof line is not found by
          then, this registration expires and you will need to add the address again.
        </p>
      ) : null}
      {serving.serving ? (
        <p className="mt-1 text-sm font-semibold text-ink">
          Customers can open your shop at <bdi>https://{d.host}</bdi>{" "}
          <a className="font-semibold text-brand underline" href={`https://${d.host}`} target="_blank" rel="noreferrer">
            Open it
          </a>
        </p>
      ) : view.key !== "waiting" ? (
        <p className="mt-2 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          {serving.unknown ? serving.reason : `Not opening your shop yet: ${serving.reason}`}
        </p>
      ) : null}

      {showProof && verification ? (
        <div className="mt-4 space-y-3">
          <p className="flex items-start gap-2 rounded-card border border-warning/40 bg-warning/10 px-3 py-2.5 text-sm font-semibold text-ink" role="alert">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
            <span>
              The proof line is shown <b>only once</b> — copy it now. If you lose it, remove the
              address and add it again to get a new line.
            </span>
          </p>
          <div className="rounded-card border border-line bg-surface p-3">
            <p className="mb-2 flex flex-wrap items-center gap-2 text-sm font-bold text-ink">
              Proof line · Proves the address is yours
              <span className="rounded-full bg-[#F7E8C8] px-2 py-0.5 text-[11px] font-extrabold text-[#7A5410]">
                Copy now · shown once
              </span>
            </p>
            <RecordRow label="Type" value={verification.recordType || "TXT"} />
            <RecordRow label="Name" value={verification.recordName} />
            <RecordRow label="Value" value={verification.recordValue} />
          </div>
          <div className="rounded-card border border-dashed border-brand/40 bg-surface p-3">
            <label htmlFor={`registrar-${d.id}`} className="mb-1 block text-label text-ink">
              Where did you buy your address?
            </label>
            <Select
              id={`registrar-${d.id}`}
              value={registrar}
              onChange={(e) => setRegistrar(e.target.value)}
              className="min-h-touch w-full"
            >
              <option value="godaddy">GoDaddy</option>
              <option value="namecheap">Namecheap</option>
              <option value="hostinger">Hostinger</option>
              <option value="other">Somewhere else / not sure</option>
            </Select>
            <ol className="mt-2 list-decimal space-y-1 ps-5 text-sm font-medium text-ink">
              {(GUIDES[registrar] ?? GUIDES.other)!.map((g) => (
                <li key={g}>{g}</li>
              ))}
            </ol>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <CopyButton
                label="Copy steps for my helper"
                icon={<Send className="h-4 w-4" aria-hidden />}
                text={`Please add this DNS line for ${d.host}:\nType ${verification.recordType || "TXT"} · Name ${verification.recordName} · Value ${verification.recordValue}\nThen tell me — I will press Check now in Dastarkhwan.`}
                done="Steps copied — paste them in WhatsApp or a message to your helper."
              />
              <span className="text-xs font-semibold text-muted">
                Send to a family member or computer person. Never send your password.
              </span>
            </div>
          </div>
          <label className="flex min-h-touch items-start gap-2.5 text-sm font-bold text-ink">
            <input
              type="checkbox"
              className="mt-0.5 h-5 w-5 shrink-0"
              checked={savedProof}
              onChange={(e) => setSavedProof(e.target.checked)}
            />
            I added the proof line and saved it where I bought the address.
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={busy || !savedProof} onClick={onVerify} className="min-h-touch">
              <SearchCheck className="h-5 w-5" aria-hidden /> Check now
            </Button>
            <span className="text-xs font-semibold text-muted">
              {savedProof
                ? justChecked
                  ? "Checked just now — not found yet. Lines can take a few minutes to a few hours. Wait, then check again."
                  : "We look for the proof line. This takes a few seconds."
                : "Tick the box above after you add and save the proof line."}
            </span>
          </div>
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        {view.key === "waiting" && !verification ? (
          <>
            <p className="w-full text-sm text-muted">
              The proof line for this address was shown only once, when it was added, and cannot be
              shown again. If you already added the line where you bought the address, press Check
              now. If you did not copy it, remove this address and add it again to get a new line.
            </p>
            <Button variant="outline" disabled={busy} onClick={onVerify} className="min-h-touch">
              <SearchCheck className="h-5 w-5" aria-hidden /> Check now
            </Button>
          </>
        ) : null}
        {view.key === "ready" || view.key === "live" ? (
          <Button variant="outline" disabled={busy} onClick={onVerify} className="min-h-touch">
            <SearchCheck className="h-5 w-5" aria-hidden /> Check now
          </Button>
        ) : null}
        {(view.key === "ready" || view.key === "live") && !d.isPrimary ? (
          <Button disabled={busy} onClick={onPrimary} className="min-h-touch">
            <Star className="h-5 w-5" aria-hidden /> Choose as main address
          </Button>
        ) : null}
        <Button variant="ghost" disabled={busy} onClick={onDelete} className="min-h-touch text-danger">
          <Trash2 className="h-5 w-5" aria-hidden /> Remove
        </Button>
      </div>
      {view.key === "waiting" && d.pendingExpiresAtUtc ? (
        <p className="mt-2 text-xs font-semibold text-muted">
          Finish within 7 days, or add the address again to get a new proof line.
        </p>
      ) : null}
    </li>
  );
}

function RecordRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="mb-2 grid grid-cols-[52px_minmax(0,1fr)] items-center gap-2 last:mb-0 min-[560px]:grid-cols-[64px_minmax(0,1fr)_auto]">
      <span className="text-xs font-extrabold text-muted">{label}</span>
      <code className="min-w-0 overflow-x-auto whitespace-nowrap rounded-control border border-line bg-bg px-2.5 py-2 font-mono text-[13px] font-semibold text-ink">
        <bdi>{value}</bdi>
      </code>
      <span className="col-start-2 justify-self-start min-[560px]:col-start-auto">
        <CopyButton text={value} label="Copy" done="Copied — paste it exactly, do not change anything." />
      </span>
    </div>
  );
}
