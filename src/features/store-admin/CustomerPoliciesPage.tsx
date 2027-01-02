import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ConfirmDialog, ErrorState, problemMessage } from "@/components/shared";
import { StickyActionBar, stickyActionBarContentClass } from "@/components/shared/guidance";
import { Dialog } from "@/components/ui/dialog";
import { CheckCircle2, Eye, FileText, History, ListChecks, PencilLine, ShieldCheck, TriangleAlert } from "lucide-react";
import { PERM } from "@/lib/permissions";
import { usePermissions } from "@/lib/auth/useSession";
import { ShopOwnerOnlyLock, ShopPrototypeCard, ShopWholeShopRow } from "./shopPrototypeCard";
import { Button } from "@/components/ui/button";
import { ApiProblem } from "@/lib/api/problem";
import { qk } from "@/lib/api/queryKeys";
import { getSessionTenantId } from "@/lib/auth/session";
import { useTenantSession } from "@/lib/auth/useSession";
import {
  getCustomerPolicies,
  getCustomerPolicyVersion,
  publishCustomerPolicy,
  restoreCustomerPolicy,
  saveCustomerPolicyDraft,
  unpublishCustomerPolicy,
  type CustomerPolicyKind,
  type CustomerPolicyManagement,
  type CustomerPolicyManagementDocument,
} from "@/features/storefront/customerPolicies";
import { policyStarterTemplate } from "./policyTemplates";
import type { StoreTabPageProps } from "./storeTabs";

const kinds: { kind: CustomerPolicyKind; label: string }[] = [
  { kind: "PrivacyPolicy", label: "Privacy Policy" },
  { kind: "OrderingTerms", label: "Ordering Terms" },
];

/** Backend draft-save refuses control/bidi/zero-width characters. */
// eslint-disable-next-line no-control-regex -- exact backend character set
const HIDDEN_POLICY_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/;

const labelOf = (kind: CustomerPolicyKind) =>
  kind === "PrivacyPolicy" ? "Privacy Policy" : "Ordering Terms";

const formatWhen = (iso: string) => new Date(iso).toLocaleString();
const shortHash = (hash: string) => hash.slice(0, 12);

/** The server's text normalization: CRLF/CR become LF, then trim.
 *  Applied before hashing and before the identical-to-published
 *  comparison so pasted Windows text names the same reference the
 *  published version will carry. */
const normalizePolicyText = (text: string) =>
  text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();

/** SHA-256 of the normalized text, matching how the server hashes
 *  the published version, so the publish confirmation can name the
 *  exact version about to go live. Null where WebCrypto is
 *  unavailable (the confirmation then simply omits the hash). */
async function sha256Hex(text: string): Promise<string | null> {
  try {
    if (!globalThis.crypto?.subtle) return null;
    const digest = await globalThis.crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(normalizePolicyText(text)),
    );
    return [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return null;
  }
}

/** Plain words for the policy error codes (kept in this lazy chunk,
 *  not the shared entry bundle). */
function policyProblemMessage(err: unknown): string {
  if (err instanceof ApiProblem) {
    if (err.code === "store.policy_placeholder")
      return "Some placeholder prompts are still in the text. Replace or delete every prompt in square brackets or double braces, then publish again.";
    if (err.code === "store.policy_not_published")
      return "This policy is not published, so there is nothing to take offline. Refresh the page to see its current state.";
  }
  return problemMessage(err);
}

function isPolicyConflict(err: unknown): boolean {
  return err instanceof ApiProblem && err.code === "store.policy_conflict";
}

export default function CustomerPoliciesPage({ onDirtyChange }: StoreTabPageProps) {
  const queryClient = useQueryClient();
  const { canTenant } = usePermissions();
  const canManage = canTenant(PERM.storeManage);
  // Re-render on session change so the tenant-scoped key below always
  // names the business the token actually runs in.
  useTenantSession();
  const queryKey = qk.customerPolicies(getSessionTenantId());
  const query = useQuery({ queryKey, queryFn: getCustomerPolicies, enabled: canManage });
  const [kind, setKind] = useState<CustomerPolicyKind>("PrivacyPolicy");
  const document: CustomerPolicyManagementDocument | undefined =
    kind === "PrivacyPolicy" ? query.data?.privacyPolicy : query.data?.orderingTerms;

  // Unsaved editor text per policy. Absent = show the saved draft.
  // Keeping both copies means switching Privacy/Terms never loses typing.
  const [edits, setEdits] = useState<Partial<Record<CustomerPolicyKind, string>>>({});
  const content = edits[kind] ?? document?.draftContent ?? "";
  const dirty = !!document && content !== (document.draftContent ?? "");
  const anyDirty = useMemo(() => {
    if (!query.data) return false;
    return kinds.some(({ kind: k }) => {
      const doc = k === "PrivacyPolicy" ? query.data.privacyPolicy : query.data.orderingTerms;
      const text = edits[k] ?? doc.draftContent ?? "";
      return text !== (doc.draftContent ?? "");
    });
  }, [edits, query.data]);
  useEffect(() => onDirtyChange?.(anyDirty), [anyDirty, onDirtyChange]);

  const [preview, setPreview] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [confirmStarter, setConfirmStarter] = useState(false);
  const [confirmUnpublish, setConfirmUnpublish] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);
  const [restoreVersion, setRestoreVersion] = useState<number | null>(null);
  const [viewVersion, setViewVersion] = useState<number | null>(null);
  const [publishHash, setPublishHash] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [blockedOpen, setBlockedOpen] = useState(false);

  const setContent = (next: string) => {
    setEdits((prev) => ({ ...prev, [kind]: next }));
    setNotice(null);
  };

  const clearEdit = (k: CustomerPolicyKind) =>
    setEdits((prev) => {
      const next = { ...prev };
      delete next[k];
      return next;
    });

  // Merge by the known tab kind the request was made for — never by
  // the document's wire `kind`, which the real API sends as a number
  // (0/1). Routing on the wire value once sent every Privacy document
  // into the Ordering Terms slot until the refetch repaired it.
  const mergeDocument = (
    forKind: CustomerPolicyKind,
    doc: CustomerPolicyManagementDocument,
  ) => {
    queryClient.setQueryData<CustomerPolicyManagement>(queryKey, (prev) =>
      prev
        ? {
            ...prev,
            ...(forKind === "PrivacyPolicy"
              ? { privacyPolicy: doc }
              : { orderingTerms: doc }),
          }
        : prev,
    );
  };

  const refresh = () => queryClient.invalidateQueries({ queryKey });

  const saveMutation = useMutation({
    mutationFn: async () => {
      const forKind = kind;
      const doc = await saveCustomerPolicyDraft(
        forKind,
        content,
        document?.draftConcurrencyStamp,
      );
      return { forKind, doc };
    },
    onSuccess: async ({ forKind, doc }) => {
      mergeDocument(forKind, doc);
      clearEdit(forKind);
      setNotice(
        doc.published
          ? `Draft saved. Customers still see published version ${doc.published.version} until you publish.`
          : "Draft saved. It is not public until you publish it.",
      );
      await refresh();
    },
  });

  const publishMutation = useMutation({
    mutationFn: async () => {
      // Publish binds to the draft stamp: save first when dirty so the
      // confirmation publishes exactly the text on screen, and a second
      // editor's intervening save answers 409 instead of going live
      // under this click.
      const forKind = kind;
      let stamp = document?.draftConcurrencyStamp;
      if (dirty) {
        const saved = await saveCustomerPolicyDraft(forKind, content, stamp);
        mergeDocument(forKind, saved);
        stamp = saved.draftConcurrencyStamp;
      }
      const published = await publishCustomerPolicy(forKind, stamp);
      return { forKind, published };
    },
    onSuccess: async ({ forKind, published }) => {
      setConfirmPublish(false);
      clearEdit(forKind);
      setNotice(
        published.unchanged
          ? `Version ${published.version} is already published. Customers keep seeing it — no new version was created.`
          : `Published version ${published.version}. Customers see it now.`,
      );
      await refresh();
    },
  });

  const unpublishMutation = useMutation({
    mutationFn: async () => {
      const forKind = kind;
      const doc = await unpublishCustomerPolicy(forKind);
      return { forKind, doc };
    },
    onSuccess: async ({ forKind, doc }) => {
      setConfirmUnpublish(false);
      mergeDocument(forKind, doc);
      setNotice(
        `${labelOf(forKind)} is offline. Customers no longer see it. History is kept below, and you can restore a version any time.`,
      );
      await refresh();
    },
  });

  const restoreMutation = useMutation({
    mutationFn: async (version: number) => {
      const forKind = kind;
      const doc = await restoreCustomerPolicy(forKind, version);
      return { forKind, doc };
    },
    onSuccess: async ({ forKind, doc }, version) => {
      setRestoreVersion(null);
      mergeDocument(forKind, doc);
      setNotice(`Version ${version} is live again. Customers see it now.`);
      await refresh();
    },
  });

  const switchKind = (next: CustomerPolicyKind) => {
    saveMutation.reset();
    publishMutation.reset();
    unpublishMutation.reset();
    restoreMutation.reset();
    setKind(next);
    setPreview(false);
    setViewVersion(null);
    setNotice(null);
  };

  const versionQuery = useQuery({
    queryKey: [...queryKey, kind, "version", viewVersion],
    queryFn: () => getCustomerPolicyVersion(kind, viewVersion as number),
    enabled: viewVersion !== null,
  });

  // Hash of the text about to publish, for the confirmation dialog.
  useEffect(() => {
    if (!confirmPublish) return;
    let live = true;
    void sha256Hex(content).then((hash) => {
      if (live) setPublishHash(hash);
    });
    return () => {
      live = false;
    };
  }, [confirmPublish, content]);

  if (!canManage)
    return (
      <ShopOwnerOnlyLock
        title="Policies are owner-only"
        body="Privacy Policy and Ordering Terms are published by the shop owner. Published policies stay live for customers."
      />
    );
  if (query.isLoading)
    return <div className="p-4 text-sm text-muted">Loading policies…</div>;
  if (query.isError || !query.data || !document)
    return (
      <ErrorState
        message={problemMessage(query.error)}
        onRetry={() => void query.refetch()}
      />
    );

  const label = labelOf(kind);
  const published = document.published;
  const history = [...document.history].sort((a, b) => b.version - a.version);
  const nextVersion = (history[0]?.version ?? published?.version ?? 0) + 1;
  const identicalToPublished =
    !!published &&
    normalizePolicyText(content) === normalizePolicyText(published.content);
  const promptMatches = [...content.matchAll(/\[[^\]]*\]|\{\{[^}]*\}\}|\{\{|\}\}/g)];
  const prompts = promptMatches.map((m) => m[0]);
  const hasAngleBracket = content.includes("<");
  const hasHiddenChars = HIDDEN_POLICY_CHARS.test(content);
  const checks = [
    {
      key: "text",
      ok: content.trim().length > 0,
      okText: "Policy text is written",
      badText: "Policy text is empty — write it or use the starter outline",
      action: "Use starter outline",
      fix: () => startStarter(),
    },
    {
      key: "prompts",
      ok: prompts.length === 0,
      okText: "No starter prompts left",
      badText: `${prompts.length} starter prompt${prompts.length === 1 ? "" : "s"} left — replace or delete every [...] and {{...}}`,
      action: "Show first prompt",
      fix: () => jumpTo(promptMatches[0]?.index ?? 0, prompts[0]?.length ?? 0),
    },
    {
      key: "plain",
      ok: !hasAngleBracket,
      okText: "Plain text only",
      badText: "Remove the < character — policies are plain text only, so it will not save",
      action: "Show it",
      fix: () => jumpTo(content.indexOf("<"), 1),
    },
    ...(hasHiddenChars
      ? [{
          key: "hidden",
          ok: false,
          okText: "",
          badText: "Hidden characters from pasted text must be removed — the server will not save them",
          action: "Remove them",
          fix: () => setContent(content.replace(new RegExp(HIDDEN_POLICY_CHARS.source, "g"), "")),
        }]
      : []),
  ];
  const fixes = checks.filter((c) => !c.ok);
  const canPublish = fixes.length === 0;
  const unpublishedChanges =
    !!published &&
    (document.hasDraftChanges || (dirty && !identicalToPublished));
  const busy =
    saveMutation.isPending ||
    publishMutation.isPending ||
    unpublishMutation.isPending ||
    restoreMutation.isPending;
  const mutationError =
    saveMutation.error ??
    publishMutation.error ??
    unpublishMutation.error ??
    restoreMutation.error;
  const conflict = isPolicyConflict(mutationError);

  const applyStarter = () => {
    setConfirmStarter(false);
    setContent(policyStarterTemplate(kind));
    setPreview(false);
  };
  const startStarter = () => {
    if (content.trim().length > 0 && content !== policyStarterTemplate(kind))
      setConfirmStarter(true);
    else applyStarter();
  };
  const jumpTo = (index: number, length: number) => {
    setPreview(false);
    setBlockedOpen(false);
    requestAnimationFrame(() => {
      const el = window.document.getElementById("customer-policy-content") as HTMLTextAreaElement | null;
      if (!el) return;
      el.focus();
      el.setSelectionRange(index, index + Math.max(length, 1));
      const line = content.slice(0, index).split("\n").length;
      el.scrollTop = Math.max(0, (line - 3) * 24);
    });
  };

  const reloadDraft = async () => {
    setConfirmReload(false);
    saveMutation.reset();
    publishMutation.reset();
    const result = await query.refetch();
    if (result.isSuccess) {
      clearEdit(kind);
      setNotice("Latest draft loaded. The text in the editor is the saved draft.");
    }
  };

  const docFor = (k: CustomerPolicyKind) =>
    k === "PrivacyPolicy" ? query.data.privacyPolicy : query.data.orderingTerms;

  return (
    <div className={stickyActionBarContentClass}>
      <div className="space-y-3">
        <ShopWholeShopRow note="Customers see a policy only after you publish it. Saving a draft never changes the customer version." />
        <div className="grid gap-3 sm:grid-cols-2" role="tablist" aria-label="Policies">
          {kinds.map((item) => {
            const doc = docFor(item.kind);
            const selected = kind === item.kind;
            return (
              <button
                key={item.kind}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => switchKind(item.kind)}
                className={`flex min-h-touch items-start gap-3 rounded-card border p-3.5 text-left ${selected ? "border-brand bg-brand-soft" : "border-line bg-surface"}`}
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] bg-brand text-white">
                  {item.kind === "PrivacyPolicy" ? <ShieldCheck className="h-5 w-5" aria-hidden /> : <FileText className="h-5 w-5" aria-hidden />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-[15px] font-extrabold text-ink">{item.label}</span>
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${doc.published ? "bg-brand-soft text-brand-deep" : "bg-[#F7E8C8] text-[#7A5410]"}`}>
                      {doc.published ? `Live version ${doc.published.version}` : "Not live"}
                    </span>
                  </span>
                  <span className="mt-0.5 block text-sm text-muted">
                    {item.kind === "PrivacyPolicy"
                      ? "How you use customer information"
                      : "Rules customers agree to at checkout"}
                  </span>
                  <span className="mt-1 block text-sm font-semibold text-ink">
                    {doc.published
                      ? "Next: edit the draft, then publish a new version"
                      : "Next: write the text, then publish it"}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        <div
          role="status"
          className={`flex flex-wrap items-center gap-2.5 rounded-card border px-3.5 py-3 text-sm ${published ? "border-brand/30 bg-brand-soft" : "border-warning/40 bg-warning/10"}`}
        >
          {published ? (
            <CheckCircle2 className="h-5 w-5 shrink-0 text-brand" aria-hidden />
          ) : (
            <TriangleAlert className="h-5 w-5 shrink-0 text-warning" aria-hidden />
          )}
          <span className="min-w-0 flex-1">
            <b className="text-ink">
              {published
                ? `Live now — version ${published.version}. Customers see this ${label}.`
                : `Not live — customers cannot see this ${label}.`}
            </b>
            <span className="block text-muted">
              {published
                ? `Published ${formatWhen(published.publishedAtUtc)} · reference ${shortHash(published.contentSha256)}`
                : history.length > 0
                  ? "It was taken offline. Publish the draft or restore a version below to put it back."
                  : fixes.length > 0
                    ? `Next step: fix ${fixes.length} thing${fixes.length === 1 ? "" : "s"} below, then publish.`
                    : "Next step: publish it below."}
            </span>
          </span>
          {published ? (
            <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirmUnpublish(true)}>
              Take offline
            </Button>
          ) : null}
        </div>

        {unpublishedChanges ? (
          <p role="status" className="rounded-control bg-warning/10 px-3 py-2 text-sm font-semibold text-ink">
            Draft changes — not live yet. Customers still see published version {published.version} until you publish.
          </p>
        ) : null}
        {notice ? (
          <p role="status" className="rounded-control bg-brand-soft px-3 py-2 text-sm font-semibold text-ink">{notice}</p>
        ) : null}
        {conflict ? (
          <div role="alert" className="rounded-control bg-warning/10 px-3 py-2 text-sm text-ink">
            <p className="font-semibold">Someone else changed this {label} while you were editing.</p>
            <p className="mt-1">
              Your text is still in the editor and nothing was overwritten. Load the latest draft to
              see their version. Loading it replaces the text in this editor, so copy anything you
              want to keep first.
            </p>
            <Button type="button" variant="outline" className="mt-2" onClick={() => setConfirmReload(true)}>
              Load latest draft
            </Button>
          </div>
        ) : mutationError ? (
          <p role="alert" className="text-sm font-semibold text-danger">{policyProblemMessage(mutationError)}</p>
        ) : null}

        <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1.55fr)_minmax(300px,1fr)]">
          <aside className="order-first min-w-0 lg:order-none lg:sticky lg:top-3">
            <ShopPrototypeCard
              title="Customer sees"
              subtitle={preview ? "Preview of your draft — customers see it only after publish" : published ? `Live version ${published.version}${unpublishedChanges ? " · draft changes not live" : ""}` : "Not live — customers cannot see it"}
              icon={<Eye aria-hidden />}
              chip={published ? `Live version ${published.version}` : "Not live"}
              chipTone={published ? "green" : "amber"}
            >
              {content.trim() ? (
                <article className="max-h-[480px] overflow-y-auto whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">
                  {content}
                </article>
              ) : (
                <p className="text-sm text-muted">Nothing written yet. Customers see nothing for this policy.</p>
              )}
              <p className="mt-3 border-t border-line pt-2 text-xs text-muted">
                {unpublishedChanges
                  ? `This shows your draft typing. Customers still see published version ${published.version} until you publish.`
                  : "Saving a draft never changes the customer version — only Publish does."}
              </p>
            </ShopPrototypeCard>
          </aside>

          <div className="min-w-0 space-y-3">
            <ShopPrototypeCard
              title="Before you publish"
              subtitle="Publish opens when every line is green"
              icon={<ListChecks aria-hidden />}
              chip={fixes.length === 0 ? "Ready" : `${fixes.length} to fix`}
              chipTone={fixes.length === 0 ? "green" : "amber"}
            >
              <ul className="space-y-2">
                {checks.map((check) => (
                  <li
                    key={check.key}
                    className={`flex flex-wrap items-center gap-2 rounded-control px-3 py-2 text-sm ${check.ok ? "bg-brand-soft" : "bg-warning/10"}`}
                  >
                    {check.ok ? (
                      <CheckCircle2 className="h-5 w-5 shrink-0 text-brand" aria-hidden />
                    ) : (
                      <TriangleAlert className="h-5 w-5 shrink-0 text-warning" aria-hidden />
                    )}
                    <span className="min-w-0 flex-1 font-semibold text-ink">{check.ok ? check.okText : check.badText}</span>
                    {!check.ok ? (
                      <Button type="button" variant="outline" size="sm" onClick={check.fix}>
                        {check.action}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </ShopPrototypeCard>

            <ShopPrototypeCard
              title={`${label} text`}
              subtitle="Plain words customers can read"
              icon={<PencilLine aria-hidden />}
              chip={dirty ? "Unsaved changes" : document.draftUpdatedAtUtc ? "Draft saved" : "No draft yet"}
              chipTone={dirty ? "blue" : "green"}
            >
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" variant="outline" disabled={busy} onClick={startStarter}>
                    Use starter outline
                  </Button>
                  <Button type="button" variant="outline" aria-pressed={preview} onClick={() => setPreview((v) => !v)}>
                    {preview ? "Edit text" : "Preview as customer"}
                  </Button>
                  <span className="ms-auto text-xs font-semibold text-muted">
                    {content.length.toLocaleString()} / 40,000
                  </span>
                </div>
                <div>
                  <label className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink" htmlFor="customer-policy-content">
                    Policy text
                    <span className="rounded-full bg-[#DCEBF7] px-2 py-0.5 text-[11px] font-bold text-[#1D5C8A]">
                      customers see after publish
                    </span>
                  </label>
                  {preview ? (
                    <article className="mt-1.5 min-h-[300px] whitespace-pre-wrap break-words rounded-control border border-line bg-warm p-3 text-sm leading-relaxed text-ink">
                      {content || "Your draft is empty."}
                    </article>
                  ) : (
                    <textarea
                      id="customer-policy-content"
                      value={content}
                      maxLength={40000}
                      onChange={(event) => setContent(event.target.value)}
                      rows={16}
                      className="mt-1.5 block min-h-[300px] w-full rounded-control border border-line bg-surface p-3 text-base font-normal leading-relaxed text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand"
                    />
                  )}
                </div>
                {prompts.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-bold text-muted">Prompts left:</span>
                    {promptMatches.slice(0, 6).map((m, i) => (
                      <button
                        key={`${m.index}-${i}`}
                        type="button"
                        onClick={() => jumpTo(m.index ?? 0, m[0].length)}
                        className="min-h-touch max-w-full truncate rounded-full bg-[#F7E8C8] px-3 text-xs font-bold text-[#7A5410]"
                      >
                        {m[0]}
                      </button>
                    ))}
                    {prompts.length > 6 ? (
                      <span className="text-xs font-bold text-muted">+{prompts.length - 6} more</span>
                    ) : null}
                  </div>
                ) : null}
                <p className="text-xs text-muted">
                  The starter outline is a guide, not legal advice. Check every section, delete what
                  you do not offer, and have the text checked for your location. Plain text only — do
                  not include private account details. Saving a draft never changes the customer
                  version; only Publish does.
                </p>
                <p role="status" className="text-sm text-muted">
                  {dirty
                    ? "Unsaved changes — this text is not saved yet."
                    : document.draftUpdatedAtUtc
                      ? `Draft saved ${formatWhen(document.draftUpdatedAtUtc)}.`
                      : "No draft saved yet."}
                </p>
              </div>
            </ShopPrototypeCard>

            {history.length > 0 ? (
              <ShopPrototypeCard
                title="Old versions"
                subtitle="Kept safe — restore any time"
                icon={<History aria-hidden />}
                chip={`${history.length} version${history.length === 1 ? "" : "s"}`}
              >
                <ul className="divide-y divide-line">
                  {history.map((entry) => (
                    <li key={entry.version} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                      <div className="min-w-0">
                        <p className="font-semibold text-ink">
                          Version {entry.version}
                          {entry.isCurrent ? (
                            <span className="ms-2 rounded-full bg-brand-soft px-2 py-0.5 text-xs font-bold text-brand-deep">
                              Current — customers see this
                            </span>
                          ) : null}
                        </p>
                        <p className="text-muted">
                          Published {formatWhen(entry.publishedAtUtc)} · reference {shortHash(entry.contentSha256)}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-expanded={viewVersion === entry.version}
                          onClick={() => setViewVersion((current) => (current === entry.version ? null : entry.version))}
                        >
                          {viewVersion === entry.version ? "Hide" : `View version ${entry.version}`}
                        </Button>
                        {!entry.isCurrent ? (
                          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setRestoreVersion(entry.version)}>
                            Restore version {entry.version}
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
                {viewVersion !== null ? (
                  <div className="mt-3">
                    {versionQuery.isLoading ? (
                      <p role="status" className="text-sm text-muted">Loading version {viewVersion}…</p>
                    ) : versionQuery.isError || !versionQuery.data ? (
                      <p role="alert" className="text-sm font-semibold text-danger">
                        We could not load version {viewVersion}.{" "}
                        <button
                          type="button"
                          className="inline-flex min-h-touch items-center font-bold text-brand underline"
                          onClick={() => void versionQuery.refetch()}
                        >
                          Try again
                        </button>
                      </p>
                    ) : (
                      <>
                        <p className="mb-1 text-xs font-semibold text-muted">
                          Version {versionQuery.data.version} · published {formatWhen(versionQuery.data.publishedAtUtc)} · reference {shortHash(versionQuery.data.contentSha256)}
                        </p>
                        <article className="max-h-96 overflow-y-auto whitespace-pre-wrap break-words rounded-control border border-line bg-warm p-3 text-sm leading-relaxed text-ink">
                          {versionQuery.data.content}
                        </article>
                      </>
                    )}
                  </div>
                ) : null}
              </ShopPrototypeCard>
            ) : null}
          </div>
        </div>

        <StickyActionBar
          label="Save draft and publish"
          inset="form"
          status={
            <span className="text-sm font-semibold text-ink" role="status">
              {dirty ? "Unsaved changes" : document.draftUpdatedAtUtc ? "Draft saved" : "No draft yet"}
              <span className="block text-xs font-normal text-muted">
                {canPublish
                  ? identicalToPublished
                    ? `Already live as version ${published.version} — publishing makes no new version`
                    : `Ready — Publish makes version ${nextVersion} live`
                  : `Publish needs: ${fixes.map((f) => f.badText.split(" — ")[0]).join("; ")}`}
              </span>
            </span>
          }
        >
          <Button
            type="button"
            variant="outline"
            disabled={!dirty || hasAngleBracket || hasHiddenChars || busy}
            onClick={() => saveMutation.mutate()}
          >
            {saveMutation.isPending ? "Saving…" : "Save draft"}
          </Button>
          <Button
            type="button"
            disabled={busy}
            onClick={() => (canPublish ? setConfirmPublish(true) : setBlockedOpen(true))}
          >
            {canPublish ? "Publish now" : `Publish — ${fixes.length} to fix`}
          </Button>
        </StickyActionBar>
      </div>

      <Dialog open={blockedOpen} onClose={() => setBlockedOpen(false)} title={`Publish needs ${fixes.length} fix${fixes.length === 1 ? "" : "es"}`}>
        <ul className="space-y-2 text-sm">
          {fixes.map((fix) => (
            <li key={fix.key} className="flex items-start gap-2">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
              <span>{fix.badText}</span>
            </li>
          ))}
        </ul>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setBlockedOpen(false)}>Cancel</Button>
          <Button type="button" onClick={() => fixes[0]?.fix()}>Take me to first fix</Button>
        </div>
      </Dialog>
      <ConfirmDialog
        open={confirmPublish}
        title={identicalToPublished ? "This text is already published" : `Publish version ${nextVersion}?`}
        body={
          identicalToPublished
            ? `This text is the same as published version ${published.version}, so publishing will not create a new version. Customers keep seeing version ${published.version}.`
            : `Customers will see version ${nextVersion} of the ${label} right away${kind === "OrderingTerms" ? " and agree to it at checkout" : ""}${publishHash ? ` (reference ${shortHash(publishHash)})` : ""}. Older accepted terms stay attached to their orders, and previous versions stay in history below.`
        }
        confirmLabel={identicalToPublished ? "Keep current version" : `Publish version ${nextVersion}`}
        busy={publishMutation.isPending}
        onClose={() => setConfirmPublish(false)}
        onConfirm={() => publishMutation.mutate()}
      />
      <ConfirmDialog
        open={confirmStarter}
        title="Replace your text with the starter outline?"
        body="The starter outline will replace everything in this editor. Text you have not saved will be lost. A draft you already saved stays saved until you save over it."
        confirmLabel="Replace with starter outline"
        destructive
        onClose={() => setConfirmStarter(false)}
        onConfirm={applyStarter}
      />
      <ConfirmDialog
        open={confirmUnpublish}
        title={`Take the ${label} offline?`}
        body={
          kind === "OrderingTerms"
            ? "Customers will stop seeing the Ordering Terms right away: the footer link disappears and checkout will no longer ask customers to agree to terms. Orders already placed keep the terms they accepted. History is kept below, and you can restore a version to put it back."
            : "Customers will stop seeing the Privacy Policy right away and the footer link will disappear. History is kept below, and you can restore a version to put it back."
        }
        confirmLabel="Take offline"
        destructive
        busy={unpublishMutation.isPending}
        onClose={() => setConfirmUnpublish(false)}
        onConfirm={() => unpublishMutation.mutate()}
      />
      <ConfirmDialog
        open={confirmReload}
        title="Load the latest draft?"
        body="The text in this editor will be replaced by the latest saved draft. Anything you typed here and did not save will be lost."
        confirmLabel="Load latest draft"
        destructive
        onClose={() => setConfirmReload(false)}
        onConfirm={() => void reloadDraft()}
      />
      <ConfirmDialog
        open={restoreVersion !== null}
        title={restoreVersion !== null ? `Restore version ${restoreVersion}?` : ""}
        body={
          restoreVersion !== null
            ? `Customers will see version ${restoreVersion} of the ${label} right away${published ? ` instead of version ${published.version}` : ""}. Your draft stays as it is, and every version stays in history below.`
            : ""
        }
        confirmLabel={restoreVersion !== null ? `Restore version ${restoreVersion}` : "Restore"}
        busy={restoreMutation.isPending}
        onClose={() => setRestoreVersion(null)}
        onConfirm={() => {
          if (restoreVersion !== null) restoreMutation.mutate(restoreVersion);
        }}
      />
    </div>
  );
}
