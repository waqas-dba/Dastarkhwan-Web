import { useEffect, useState } from "react";
import { PERM } from "@/lib/permissions";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, ErrorState, SuccessNote, problemMessage, SaveStatus } from "@/components/shared";
import { useBusyGuard } from "@/features/catalog/catalogUi";
import { useCurrentTenant, usePermissions } from "@/lib/auth/useSession";
import { auditApi, downloadCsv, tenantApi, type AuditEntry } from "./api";

/**
 * "Shop settings" extras that live under My shop (there is no separate
 * business-settings route yet): the business (tenant) name, store + menu
 * activity, and CSV downloads. (No tenant key/value settings editor: the
 * backend store has zero consumers, so it would imply an effect that does
 * not exist — 01 §4.2.) Every block is
 * permission-gated with the same permission the backend enforces — a block
 * the signed-in person may not use is not rendered at all.
 */
export function BusinessSettings({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void } = {}) {
  const { can, canTenant } = usePermissions();
  const tenant = useCurrentTenant();
  const tenantId = tenant?.tenantId ?? "";
  if (!tenantId) return null;
  return (
    <>
      {can(PERM.tenantsRead) ? <BusinessProfile tenantId={tenantId} canUpdate={can(PERM.tenantsUpdate)} onDirtyChange={onDirtyChange} /> : null}
      {canTenant(PERM.catalogManage) ? <Downloads /> : null}
      {can(PERM.storeView) || can(PERM.catalogView) ? (
        <ShopActivity showStore={can(PERM.storeView)} showCatalog={can(PERM.catalogView)} />
      ) : null}
    </>
  );
}

function BusinessProfile({ tenantId, canUpdate, onDirtyChange }: { tenantId: string; canUpdate: boolean; onDirtyChange?: (dirty: boolean) => void }) {
  const queryClient = useQueryClient();
  const { busy, guard } = useBusyGuard();
  const profile = useQuery({
    queryKey: ["tenants", tenantId, "profile"],
    queryFn: () => tenantApi.getTenant(tenantId),
  });
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const dirty = !!profile.data && name !== (profile.data.name ?? "");
  useEffect(() => {
    onDirtyChange?.(dirty);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- report value only
  }, [dirty]);
  useEffect(() => {
    // A refetch must never overwrite an unsaved business-name edit.
    if (profile.data && !dirty) setName(profile.data.name ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dirty read at refetch time
  }, [profile.data]);

  return (
    <section className="mb-6 rounded-card border border-line bg-surface p-4" aria-label="Your business">
      <h2 className="mb-2 text-base font-semibold">Your business</h2>
      <p className="mb-4 text-sm text-muted">
        This is the name of your business account with Dastarkhwan — for bills and records.
        Customers don&apos;t see this; they see your shop name in Profile.
      </p>
      {profile.data ? (
        <p className="mb-4 text-sm text-ink" role="status">
          Business account: <strong>{businessStatusWords(profile.data.status)}</strong>
          {profile.data.statusReason ? ` — ${profile.data.statusReason}` : ""}
        </p>
      ) : null}
      {msg ? <div className="mb-3"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      {profile.isError ? (
        <ErrorState message={problemMessage(profile.error)} onRetry={() => void profile.refetch()} />
      ) : (
        <>
          <Field
            label="Business name"
            htmlFor="tenantName"
            error={name.trim().length > 200 ? "Your business name can be at most 200 characters." : undefined}
          >
            <Input id="tenantName" value={name} onChange={(e) => setName(e.target.value)} disabled={!canUpdate} />
          </Field>
          {canUpdate ? (
            <Button
              variant="outline"
              disabled={busy || !name.trim() || name.trim().length > 200 || name.trim() === (profile.data?.name ?? "")}
              onClick={() =>
                void guard(async () => {
                  setErr(null);
                  setMsg(null);
                  try {
                    await tenantApi.updateTenant(tenantId, name.trim());
                    setMsg("Business name saved.");
                    await queryClient.invalidateQueries({ queryKey: ["tenants"] });
                  } catch (e) {
                    setErr(problemMessage(e));
                  }
                })
              }
            >
              {busy ? "Saving…" : "Save business name"}
            </Button>
          ) : null}
          {canUpdate ? (
            <span className="ms-3 inline-block align-middle">
              <SaveStatus
                state={busy ? "saving" : name.trim() !== (profile.data?.name ?? "") ? "unsaved" : "saved"}
                what="Business name"
              />
            </span>
          ) : null}
        </>
      )}
    </section>
  );
}

function Downloads() {
  const [err, setErr] = useState<string | null>(null);
  const { busy, guard } = useBusyGuard();
  return (
    <section className="mb-6 rounded-card border border-line bg-surface p-4" aria-label="Downloads">
      <h2 className="mb-2 text-base font-semibold">Downloads</h2>
      <p className="mb-4 text-sm text-muted">
        Your menu as a spreadsheet file (CSV) — open it in Excel or Google Sheets. Deals and discounts are not in
        this file — bringing it back in makes plain foods at full price. To download orders, use the button on the
        Reports page.
      </p>
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      <Button
        variant="outline"
        disabled={busy}
        onClick={() =>
          void guard(async () => {
            try {
              await downloadCsv("/catalog/export.csv", "dastarkhwan-menu.csv");
            } catch (e) {
              setErr(problemMessage(e));
            }
          })
        }
      >
        <Download className="h-5 w-5" aria-hidden /> Download my menu (CSV)
      </Button>
    </section>
  );
}

function ShopActivity({ showStore, showCatalog }: { showStore: boolean; showCatalog: boolean }) {
  // Real paging (50/page per source) with an honest Show more — never a
  // silent slice of page 1 presented as the whole history.
  const store = useInfiniteQuery({
    queryKey: ["store", "audit", "pages"],
    queryFn: ({ pageParam }) => auditApi.storeAudit(pageParam),
    initialPageParam: 1,
    getNextPageParam: (last, pages) =>
      pages.reduce((n, p) => n + p.items.length, 0) < last.totalCount ? pages.length + 1 : undefined,
    enabled: showStore,
  });
  const catalog = useInfiniteQuery({
    queryKey: ["catalog", "audit", "pages"],
    queryFn: ({ pageParam }) => auditApi.catalogAudit(pageParam),
    initialPageParam: 1,
    getNextPageParam: (last, pages) =>
      pages.reduce((n, p) => n + p.items.length, 0) < last.totalCount ? pages.length + 1 : undefined,
    enabled: showCatalog,
  });
  const rows: { entry: AuditEntry; source: string }[] = [
    ...(showStore ? (store.data?.pages.flatMap((p) => p.items) ?? []).map((entry) => ({ entry, source: "Shop" })) : []),
    ...(showCatalog ? (catalog.data?.pages.flatMap((p) => p.items) ?? []).map((entry) => ({ entry, source: "Menu" })) : []),
  ].sort((a, b) => (a.entry.occurredAtUtc < b.entry.occurredAtUtc ? 1 : -1));
  const hasMore = (showStore && store.hasNextPage) || (showCatalog && catalog.hasNextPage);
  const loadingMore = store.isFetchingNextPage || catalog.isFetchingNextPage;

  return (
    <section className="mb-6 rounded-card border border-line bg-surface p-4" aria-label="Recent shop and menu activity">
      <h2 className="mb-2 flex items-center gap-2 text-base font-semibold">
        <History className="h-5 w-5 text-brand" aria-hidden /> Recent shop &amp; menu activity
      </h2>
      <p className="mb-3 text-sm text-muted">The latest changes to your shop and menu — so you can always see what changed.</p>
      {store.isError || catalog.isError ? (
        <ErrorState
          message={problemMessage(store.error ?? catalog.error)}
          onRetry={() => {
            void store.refetch();
            void catalog.refetch();
          }}
        />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted">Nothing to show yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map(({ entry, source }) => (
            <li key={`${source}-${entry.id}`} className="py-2 text-sm">
              <span className="font-medium">{plainOperation(entry.operation)}</span>{" "}
              <span className="text-muted">
                · {source} · {plainEntity(entry.entityType)}
                {entry.occurredAtUtc ? ` · ${new Date(entry.occurredAtUtc).toLocaleString("en-PK")}` : ""}
                {entry.reason ? ` · ${entry.reason}` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
      {hasMore ? (
        <Button
          variant="outline"
          className="mt-3 min-h-touch lg:min-h-control"
          disabled={loadingMore}
          onClick={() => {
            if (showStore && store.hasNextPage) void store.fetchNextPage();
            if (showCatalog && catalog.hasNextPage) void catalog.fetchNextPage();
          }}
        >
          {loadingMore ? "Loading…" : "Show older activity"}
        </Button>
      ) : rows.length > 0 ? (
        <p className="mt-3 text-sm text-muted">That is all the activity we have.</p>
      ) : null}
    </section>
  );
}

/** Plain words for audit codes — owners never see raw operation names. */
function plainOperation(op: string): string {
  const words = op.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[._-]/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
function plainEntity(entity: string): string {
  return plainOperation(entity.replace(/^Store/, "").replace(/^Catalog/, "") || entity).toLowerCase();
}

/** Tenant (business account) status in plain words — the axis is named
 *  so it is never confused with shop open/paused or plan state. */
export function businessStatusWords(status: string | undefined): string {
  switch (status) {
    case "Active":
      return "Active";
    case "Pending":
      return "Waiting to start";
    case "Suspended":
      return "Suspended by Dastarkhwan — contact support";
    case "Archived":
      return "Closed";
    default:
      return status ? "Status unknown — ask support" : "Status not shown";
  }
}
