import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Copy,
  ListOrdered,
  MousePointerClick,
  SearchCheck,
  Star,
  Trash2,
  Type,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import {
  ConfirmDialog,
  ErrorState,
  Field,
  PageHeader,
  SuccessNote,
  problemMessage,
} from "@/components/shared";
import { usePermissions } from "@/lib/auth/useSession";
import { domainsApi, type DomainDto, type DomainVerification } from "./api";
import { DomainStatusBadge } from "./DomainStatusBadge";
import { domainStatusView, normalizeHost } from "./status";

const DOMAINS_KEY = ["store", "domains"] as const;

export default function DomainsPage() {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const canManage = can("store.manage");
  const domains = useQuery({ queryKey: DOMAINS_KEY, queryFn: domainsApi.listDomains });

  const [host, setHost] = useState("");
  const [hostError, setHostError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [checkedId, setCheckedId] = useState<string | null>(null);
  // B1: the TXT proof is returned ONCE by POST /store/domains and is never
  // in the list response — keep it here, keyed by domain id, or it is lost.
  const [proofs, setProofs] = useState<Record<string, DomainVerification>>({});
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
    }, "Address added. Now do step 2 — add the proof line shown below where you bought your address. Copy it now: for safety it is shown only once.");
  };

  if (domains.isLoading) return <SkeletonPage />;
  if (domains.isError)
    return (
      <ErrorState message={problemMessage(domains.error)} onRetry={() => void domains.refetch()} />
    );

  const list = domains.data ?? [];

  return (
    <div>
      <PageHeader
        title="Connect your own web address"
        subtitle="Register an address you own, like www.myrestaurant.pk, and prove it is yours."
      />
      <p className="mb-6 rounded-lg bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
        Please read: pointing your own address at your shop is not live yet. You can register and prove your address
        now, and choose it as your main address, but customers cannot open your shop at it yet — they keep using
        your free /s/ address, which keeps working. We will tell you when your own address starts opening your shop.
      </p>
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}

      {/* The three steps, in plain words */}
      <ol className="mb-6 grid gap-3 sm:grid-cols-3">
        {[
          {
            icon: Type,
            title: "1. Type your address",
            body: "The address you bought, for example www.myrestaurant.pk.",
          },
          {
            icon: ListOrdered,
            title: "2. Add one proof line",
            body: "Where you bought your address, add the one line we show you. This proves the address is yours.",
          },
          {
            icon: SearchCheck,
            title: "3. Press Check now",
            body: "We look for the line. When we find it, your address is proved as yours.",
          },
        ].map(({ icon: Icon, title, body }) => (
          <li key={title} className="rounded-xl border border-line bg-surface p-4">
            <p className="mb-1 flex items-center gap-2 font-semibold text-ink">
              <Icon className="h-5 w-5 text-brand" aria-hidden /> {title}
            </p>
            <p className="text-sm text-muted">{body}</p>
          </li>
        ))}
      </ol>

      {/* Step 1 — add */}
      {canManage ? (
        <section className="mb-6 rounded-xl border border-line bg-surface p-5" aria-label="Add your address">
          <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold">
            <MousePointerClick className="h-5 w-5 text-brand" aria-hidden /> Add your address
          </h2>
          <div className="flex max-w-xl flex-wrap items-start gap-2">
            <div className="min-w-[240px] flex-1">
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
            </div>
            <Button className="mt-6" disabled={busy || !host.trim()} onClick={add}>
              Add address
            </Button>
          </div>
        </section>
      ) : (
        <p className="mb-6 rounded-lg bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          You can see the addresses, but only someone with permission to manage the shop can change them.
        </p>
      )}

      {/* Existing addresses */}
      {list.length === 0 ? (
        <p className="rounded-xl border border-dashed border-strong/50 bg-surface p-6 text-center text-base text-muted">
          No own address yet. Add one above to get started.
        </p>
      ) : (
        <ul className="space-y-4">
          {list.map((d) => (
            <DomainCard
              key={d.id}
              domain={d}
              canManage={canManage}
              busy={busy}
              justChecked={checkedId === d.id}
              verification={proofs[d.id] ?? null}
              onVerify={() =>
                void run(async () => {
                  await domainsApi.verifyDomain(d.id);
                  setCheckedId(d.id);
                }, "Checked — we found the proof line. This address is proved as yours.")
              }
              onPrimary={() => setConfirm({ kind: "primary", domain: d })}
              onDelete={() => setConfirm({ kind: "delete", domain: d })}
            />
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={confirm?.kind === "primary"}
        title="Choose this as your main address?"
        body={
          confirm?.kind === "primary"
            ? `${confirm.domain.host} becomes the main address you have chosen for your shop. Pointing it at your shop is not live yet, so customers still reach your shop at your free /s/ address, which keeps working.`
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
              "Done — this is now your chosen main address. Your /s/ address keeps working.",
            );
        }}
      />
      <ConfirmDialog
        open={confirm?.kind === "delete"}
        title="Remove this address?"
        body={
          confirm?.kind === "delete"
            ? `${confirm.domain.host} will be removed from your shop. Your free /s/ address keeps working, and you can add this address again later.`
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
    </div>
  );
}

function DomainCard({
  domain: d,
  canManage,
  busy,
  justChecked,
  verification,
  onVerify,
  onPrimary,
  onDelete,
}: {
  domain: DomainDto;
  canManage: boolean;
  busy: boolean;
  justChecked: boolean;
  verification: DomainVerification | null;
  onVerify: () => void;
  onPrimary: () => void;
  onDelete: () => void;
}) {
  const view = domainStatusView(d.status);
  const showProof = view.key === "waiting" && verification;
  return (
    <li className="rounded-xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-lg font-semibold text-ink">
          <bdi>{d.host}</bdi>
        </p>
        <span className="flex flex-wrap items-center gap-2">
          {d.isPrimary ? (
            <Badge tone="brand">
              <Star className="h-3.5 w-3.5" aria-hidden /> Chosen main address
            </Badge>
          ) : null}
          <DomainStatusBadge status={d.status} />
        </span>
      </div>
      <p className="mt-1 text-sm text-muted">{view.hint}</p>

      {showProof && verification ? (
        <div className="mt-4 rounded-lg bg-brand-soft/50 p-4">
          <h3 className="mb-1 font-semibold text-ink">Step 2 — add this one line</h3>
          <p className="mb-3 text-sm text-muted">
            Go to the website where you bought your address (for example GoDaddy or Namecheap).
            Find the page called <strong>DNS</strong>, add a new line of type{" "}
            <strong>{verification.recordType || "TXT"}</strong>, and copy these two things into it:
          </p>
          <p className="mb-3 rounded-lg bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
            Copy this line now — for safety we show it only once and cannot show it again.
          </p>
          <RecordRow label="Name" value={verification.recordName} />
          <RecordRow label="Value" value={verification.recordValue} />
          <h3 className="mb-1 mt-4 font-semibold text-ink">Step 3 — check</h3>
          <p className="mb-3 text-sm text-muted">
            After saving the line, wait a few minutes, then press this button.
            {justChecked ? " We checked just now and could not find it yet — proof lines can take a little time. Try again soon." : ""}
          </p>
          {canManage ? (
            <Button disabled={busy} onClick={onVerify}>
              <SearchCheck className="h-5 w-5" aria-hidden /> Check now
            </Button>
          ) : null}
        </div>
      ) : null}

      {canManage ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {view.key === "waiting" && !verification ? (
            <>
              <p className="w-full text-sm text-muted">
                The proof line for this address was shown only once, when it was added, and cannot be
                shown again. If you already added the line where you bought the address, press Check
                now. If you did not copy it, remove this address and add it again to get a new line.
              </p>
              <Button variant="outline" disabled={busy} onClick={onVerify}>
                <SearchCheck className="h-5 w-5" aria-hidden /> Check now
              </Button>
            </>
          ) : null}
          {(view.key === "ready" || view.key === "live") && !d.isPrimary ? (
            <Button variant="outline" disabled={busy} onClick={onPrimary}>
              <Star className="h-5 w-5" aria-hidden /> Choose as main address
            </Button>
          ) : null}
          <Button variant="ghost" disabled={busy} onClick={onDelete}>
            <Trash2 className="h-5 w-5" aria-hidden /> Remove
          </Button>
        </div>
      ) : null}
    </li>
  );
}

function RecordRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setFailed(false);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setFailed(true);
    }
  };
  return (
    <div className="mb-2">
      <p className="mb-1 text-sm font-medium text-ink">{label}</p>
      <div className="flex items-stretch gap-2">
        <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-lg border border-strong bg-surface px-3 py-2.5 font-mono text-sm text-ink">
          <bdi>{value}</bdi>
        </code>
        <Button variant="outline" onClick={() => void copy()} aria-label={`Copy the ${label.toLowerCase()}`}>
          {copied ? (
            <>
              <Check className="h-4 w-4" aria-hidden /> Copied
            </>
          ) : (
            <>
              <Copy className="h-4 w-4" aria-hidden /> Copy
            </>
          )}
        </Button>
      </div>
      {failed ? (
        <p className="mt-1 text-sm text-warning">
          Copying did not work on this device — please copy the text by hand.
        </p>
      ) : null}
    </div>
  );
}
