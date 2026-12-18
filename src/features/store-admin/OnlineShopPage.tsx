import { useEffect, useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, ExternalLink, Globe, MessageCircle, Palette, QrCode } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SkeletonPage } from "@/components/ui/misc";
import {
  ConfirmDialog,
  ErrorState,
  Field,
  PageHeader,
  ScopeBanner,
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
import { shopPath, shopUrl, whatsAppShareUrl } from "./shopAddress";
import { normalizeSlug, slugError } from "./validate";
import type { StoreTabPageProps } from "./storeTabs";
import { ShowMeHow } from "@/features/tutorials/Tutorials";

const STORE_STATUS = ["Draft", "Active", "Suspended", "Closed"] as const;

/**
 * Online shop (redesign P5 hub): the single home for the public web
 * address (slug), with shop look (theme) and own web address (domain)
 * linked as their own screens. Internal admin vs public appearance stay
 * clearly separated.
 */
export default function OnlineShopPage({ embedded = false, onDirtyChange }: StoreTabPageProps = {}) {
  const queryClient = useQueryClient();
  const { canTenant } = usePermissions();
  const canManage = canTenant(PERM.storeManage);
  const { busy, guard } = useBusyGuard();
  const store = useQuery({ queryKey: qk.store, queryFn: storeApi.getStore });
  const [slug, setSlug] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [confirmSlug, setConfirmSlug] = useState<string | null>(null);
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
            title="Online shop"
            subtitle="The shop page customers see — its web address, look and sharing."
          />
      <ShowMeHow section="storefront-settings" />
          <ScopeBanner scope="shop" />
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

      <SectionCard title="Your shop's web address">
        <p className="mb-3 text-sm text-muted">
          Your shop has one web address. This is the address you print on tables and share with customers:
        </p>
        <p className="mb-3 break-all rounded-control bg-brand-soft/50 px-3 py-2.5 text-base font-semibold text-ink">
          <bdi>{shopUrl(window.location.origin, s.slug)}</bdi>
        </p>
        <p className="mb-3 text-sm text-muted">
          {s.isPublic
            ? "Customers can see your shop online (when it is open)."
            : "Your shop is hidden from customers online."}{" "}
          Turn this on or off in{" "}
          <Link className="font-semibold text-brand" to="/app/store?tab=details">
            Details &amp; pictures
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
          <a href={live ? whatsAppShareUrl(window.location.origin, s.slug, s.name) : undefined} target="_blank" rel="noreferrer" aria-disabled={!live}>
            <Button variant="outline" disabled={!live}>
              <MessageCircle className="h-4 w-4" aria-hidden /> Share on WhatsApp
            </Button>
          </a>
          {live ? (
            <a href={shopPath(s.slug)} target="_blank" rel="noreferrer">
              <Button variant="outline">
                <ExternalLink className="h-4 w-4" aria-hidden /> Open my shop page
              </Button>
            </a>
          ) : null}
        </div>
        {copyFailed ? (
          <p className="mb-3 text-sm text-warning">Copying did not work on this device — please copy the address by hand.</p>
        ) : null}
        <p className="mb-4 text-sm text-muted">
          You can change the last part of the address below. If you change it, your old address keeps working
          too — printed links and QR codes never break, and nobody else can take your old address.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[220px] flex-1">
            <Field
              label="Address name"
              htmlFor="slug"
              helper="3 to 80 small letters, numbers or dashes, like my-restaurant."
            >
              <Input id="slug" value={slug} onChange={(e) => setSlug(e.target.value)} disabled={!canManage} />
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
                  setErr(problem);
                  return;
                }
                setConfirmSlug(next);
              }}
            >
              {busy ? "Saving…" : "Change address"}
            </Button>
          ) : null}
        </div>
      </SectionCard>

      <SectionCard title="Shop look and own web address">
        <ul className="grid gap-2 sm:grid-cols-2">
          <li>
            <Link to="/app/store?tab=look" className="flex min-h-touch sm:min-h-[38px] items-start gap-3 rounded-card border border-line p-4 hover:bg-brand-soft/60">
              <Palette className="mt-0.5 h-6 w-6 shrink-0 text-brand" aria-hidden />
              <span>
                <span className="block font-semibold text-ink">Shop look & colours</span>
                <span className="block text-sm text-muted">Colours, layout and what customers see first.</span>
              </span>
            </Link>
          </li>
          <li>
            <Link to="/app/store?tab=domain" className="flex min-h-touch sm:min-h-[38px] items-start gap-3 rounded-card border border-line p-4 hover:bg-brand-soft/60">
              <Globe className="mt-0.5 h-6 w-6 shrink-0 text-brand" aria-hidden />
              <span>
                <span className="block font-semibold text-ink">Your own web address</span>
                <span className="block text-sm text-muted">Connect a domain you own — once proved, customers can open your shop at it.</span>
              </span>
            </Link>
          </li>
          <li>
            <Link to="/app/store?tab=tables-qr" className="flex min-h-touch sm:min-h-[38px] items-start gap-3 rounded-card border border-line p-4 hover:bg-brand-soft/60">
              <QrCode className="mt-0.5 h-6 w-6 shrink-0 text-brand" aria-hidden />
              <span>
                <span className="block font-semibold text-ink">Shop &amp; table QR codes</span>
                <span className="block text-sm text-muted">Make, print or stop QR codes in Tables &amp; QR.</span>
              </span>
            </Link>
          </li>
        </ul>
      </SectionCard>

      <ConfirmDialog
        open={confirmSlug !== null}
        title="Change your shop address?"
        body={`Customers will find you at the new address: /s/${confirmSlug ?? ""}. Your old address (/s/${s.slug}) keeps working too, so printed links and QR codes do not break.`}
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
