import { useEffect, useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, ExternalLink, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SkeletonPage } from "@/components/ui/misc";
import {
  ConfirmDialog,
  ErrorState,
  Field,
  PageHeader,
  SectionCard,
  SuccessNote,
  problemMessage,
} from "@/components/shared";
import { qk } from "@/lib/api/queryKeys";
import { enumName } from "@/lib/utils";
import { usePermissions } from "@/lib/auth/useSession";
import { useBusyGuard } from "@/features/catalog/catalogUi";
import { useUnsavedGuard } from "@/components/shared/unsavedGuard";
import { storeApi } from "./api";
import { shopPath, shopUrl } from "./shopAddress";
import { domainsApi } from "@/features/domains/api";
import { domainServingView } from "@/features/domains/status";
import { usePlanEntitlements } from "./planEntitlements";
import { normalizeSlug, slugError } from "./validate";
import type { StoreTabPageProps } from "./storeTabs";

const STORE_STATUS = ["Draft", "Active", "Suspended", "Closed"] as const;

/**
 * Shop link & sharing: the single home for the shop link (address
 * name/slug) and sharing it. Look & colours and Own web address are
 * their own destinations.
 */
export default function OnlineShopPage({ embedded = false, onDirtyChange }: StoreTabPageProps = {}) {
  const queryClient = useQueryClient();
  const { canTenant } = usePermissions();
  const canManage = canTenant(PERM.storeManage);
  const { busy, guard } = useBusyGuard();
  const store = useQuery({ queryKey: qk.store, queryFn: storeApi.getStore });
  const domains = useQuery({ queryKey: ["store", "domains"], queryFn: domainsApi.listDomains, retry: false });
  const plan = usePlanEntitlements();
  const [slug, setSlug] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [confirmSlug, setConfirmSlug] = useState<string | null>(null);
  const [slugErr, setSlugErr] = useState<string | null>(null);
  const initializedFor = useRef<string | null>(null);
  const dirty = !!store.data && slug !== store.data.slug;
  const unsavedDialog = useUnsavedGuard(dirty && !busy, !embedded);
  useEffect(() => {
    onDirtyChange?.(dirty);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- report value only
  }, [dirty]);

  useEffect(() => {
    if (store.data && initializedFor.current !== store.data.slug) {
      setSlug(store.data.slug);
      initializedFor.current = store.data.slug;
    }
  }, [store.data]);

  if (store.isLoading) return <SkeletonPage />;
  if (store.isError || !store.data)
    return <ErrorState message={problemMessage(store.error)} onRetry={() => void store.refetch()} />;
  const s = store.data;
  const live = enumName(s.status, STORE_STATUS) === "Active" && s.isPublic;
  const entitled = plan.known ? plan.has("store.custom_domain") : null;
  const liveDomain = (domains.data ?? []).find(
    (d) => domainServingView(d, entitled).serving,
  );
  const shareAddress = liveDomain ? `https://${liveDomain.host}` : shopUrl(window.location.origin, s.slug);

  const changeSlug = (next: string) =>
    guard(async () => {
      setErr(null);
      setMsg(null);
      try {
        await storeApi.changeSlug(next);
        setMsg("Address changed. Your old address still works.");
        initializedFor.current = next;
        await queryClient.invalidateQueries({ queryKey: qk.store });
      } catch (e) {
        setErr(problemMessage(e));
      }
    });

  return (
    <div>
      {embedded ? null : (
        <>
          <PageHeader
            title="Shop link & sharing"
            scope="Whole shop"
            subtitle="Your shop link and sharing it with customers."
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

      <SectionCard
        title="Shop link & sharing"
        help="The address name is the last part of your shop link. Changing it makes a new link — your old link keeps working, so printed QR codes do not break."
        helpWord
      >
        <p className="mb-3 text-sm text-muted">
          {liveDomain
            ? "Your own web address is live — this is the address to print and share with customers:"
            : "Your shop has one web address. This is the address you print on tables and share with customers:"}
        </p>
        <p className="mb-3 break-all rounded-control bg-brand-soft/50 px-3 py-2.5 text-base font-semibold text-ink">
          <bdi>{shareAddress}</bdi>
        </p>
        {liveDomain ? (
          <p className="mb-3 text-sm text-muted">
            Your free address <bdi className="font-semibold text-ink">{shopUrl(window.location.origin, s.slug)}</bdi>{" "}
            keeps working too.
          </p>
        ) : null}
        <p className="mb-3 text-sm text-muted">
          {s.isPublic
            ? "Customers can see your shop online (when it is open)."
            : "Your shop is hidden from customers online."}{" "}
          Turn this on or off in{" "}
          <Link className="font-semibold text-brand" to="/app/store?tab=details">
            Shop profile
          </Link>
          .
        </p>
        {!live ? (
          <p className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
            This address does not work for customers yet — your shop must be open and set to “Customers can
            see my shop online” first.
          </p>
        ) : null}
        <div className="mb-4 flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={!live}
            onClick={() =>
              void navigator.clipboard
                .writeText(shareAddress)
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
          <a href={live ? `https://wa.me/?text=${encodeURIComponent(`See our menu and order from ${s.name}: ${shareAddress}`)}` : undefined} target="_blank" rel="noreferrer" aria-disabled={!live}>
            <Button variant="outline" disabled={!live}>
              <MessageCircle className="h-4 w-4" aria-hidden /> Share on WhatsApp
            </Button>
          </a>
          {live ? (
            <a href={liveDomain ? shareAddress : shopPath(s.slug)} target="_blank" rel="noreferrer">
              <Button variant="outline">
                <ExternalLink className="h-4 w-4" aria-hidden /> Open my shop page
              </Button>
            </a>
          ) : null}
        </div>
        {copyFailed ? (
          <p className="mb-3 text-sm text-warning">Could not copy. Select and copy the address.</p>
        ) : null}
        <p className="mb-4 text-sm text-muted">
          Change the last part of your address. Old links and QR codes keep working, and your old address stays reserved.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1 basis-56">
            <Field
              label="Address name"
              htmlFor="slug"
              helper="3 to 80 small letters, numbers or dashes, like my-restaurant."
              error={slugErr ?? undefined}
            >
              <Input id="slug" value={slug} onChange={(e) => { setSlug(e.target.value); setSlugErr(null); }} disabled={!canManage} />
            </Field>
          </div>
          {canManage ? (
            <Button
              variant="outline"
              disabled={busy || !dirty}
              onClick={() => {
                const next = normalizeSlug(slug);
                const problem = slugError(next);
                if (problem) {
                  setSlugErr(problem);
                  document.getElementById("slug")?.focus();
                  return;
                }
                setSlugErr(null);
                setConfirmSlug(next);
              }}
            >
              {busy ? "Saving…" : "Change address"}
            </Button>
          ) : null}
        </div>
      </SectionCard>

      <ConfirmDialog
        open={confirmSlug !== null}
        title="Change your shop address?"
        body="Your old address keeps working too, so printed links and QR codes do not break."
        summary={[{ label: "Shop link", from: `/s/${s.slug}`, to: `/s/${confirmSlug ?? ""}` }]}
        confirmLabel="Yes, change address"
        busy={busy}
        onClose={() => setConfirmSlug(null)}
        onConfirm={() => {
          const next = confirmSlug;
          setConfirmSlug(null);
          if (next) void changeSlug(next);
        }}
      />
      {unsavedDialog}
    </div>
  );
}
