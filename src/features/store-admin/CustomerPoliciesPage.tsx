import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ConfirmDialog, ErrorState, SectionCard, problemMessage } from "@/components/shared";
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
  // Re-render on session change so the tenant-scoped key below always
  // names the business the token actually runs in.
  useTenantSession();
  const queryKey = qk.customerPolicies(getSessionTenantId());
  const query = useQuery({ queryKey, queryFn: getCustomerPolicies });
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

  if (query.isLoading)
    return <div className="p-4 text-sm text-muted">Loading customer policies…</div>;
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
  // Mirror of the server placeholder guard: any "[...]" pair (even
  // empty "[]") or a "{{" / "}}" template marker blocks publishing.
  const prompts =
    content.match(/\[[^\]]*\]|\{\{[^}]*\}\}|\{\{|\}\}/g) ?? [];
  const hasAngleBracket = content.includes("<");
  const canPublish =
    content.trim().length > 0 && prompts.length === 0 && !hasAngleBracket;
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

  return (
    <div className="max-w-4xl space-y-3">
      <p className="text-sm text-muted">
        Privacy, terms and other customer policies. Customers see policies after publishing. The starter outline is a starting point you must check — it is a guide, not legal advice. Replace prompts, remove unused sections and have the text checked for your location.
      </p>
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Customer policies">
        {kinds.map((item) => (
          <button
            key={item.kind}
            type="button"
            role="tab"
            aria-selected={kind === item.kind}
            onClick={() => switchKind(item.kind)}
            className={`min-h-touch rounded-control border px-4 text-sm font-bold ${kind === item.kind ? "border-brand bg-brand-soft text-brand-deep" : "border-line bg-surface text-ink"}`}
          >
            {item.label}
          </button>
        ))}
      </div>

      <SectionCard title={label}>
        <div className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2 text-sm">
            <div>
              <p className="font-semibold text-ink">
                {published
                  ? `Live now — published version ${published.version}, customers see this`
                  : history.length > 0
                    ? "Not live — customers cannot see it"
                    : "Draft — not live yet, customers cannot see it"}
              </p>
              <p className="text-muted">
                {published
                  ? `Published ${formatWhen(published.publishedAtUtc)} · reference ${shortHash(published.contentSha256)}`
                  : history.length > 0
                    ? "It was taken offline. Restore a version below to put it back."
                    : "Customers cannot see a draft."}
              </p>
            </div>
            {published ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setConfirmUnpublish(true)}
              >
                Take offline (unpublish)
              </Button>
            ) : null}
          </div>

          {unpublishedChanges ? (
            <p
              role="status"
              className="rounded-control bg-warning/10 px-3 py-2 text-sm font-semibold text-ink"
            >
              Draft changes — not live yet. Customers still see published version{" "}
              {published.version} until you publish.
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                if (content.trim().length > 0 && content !== policyStarterTemplate(kind))
                  setConfirmStarter(true);
                else applyStarter();
              }}
            >
              Use starter outline — a starting point to check
            </Button>
            <Button
              type="button"
              variant="outline"
              aria-pressed={preview}
              onClick={() => setPreview((value) => !value)}
            >
              {preview ? "Edit draft" : "Preview draft"}
            </Button>
          </div>

          {preview ? (
            <div>
              <p className="mb-1 text-xs font-semibold text-muted">
                Preview — customers see this only after you publish it.
              </p>
              <article className="min-h-40 whitespace-pre-wrap break-words rounded-control border border-line bg-warm p-3 text-sm leading-relaxed text-ink">
                {content || "Your draft is empty."}
              </article>
            </div>
          ) : (
            <label
              className="block text-sm font-semibold text-ink"
              htmlFor="customer-policy-content"
            >
              Draft content
              <textarea
                id="customer-policy-content"
                value={content}
                maxLength={40000}
                onChange={(event) => setContent(event.target.value)}
                rows={16}
                className="mt-1 block min-h-56 w-full rounded-control border border-line bg-surface p-3 text-base font-normal leading-relaxed text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand"
              />
            </label>
          )}

          <p className="text-xs text-muted">
            Plain text only. Do not include private account details.{" "}
            {content.length}/40,000
          </p>
          {hasAngleBracket ? (
            <p role="status" className="text-sm font-semibold text-ink">
              Remove the &lt; character — policies are plain text only, so the
              server will not save it.
            </p>
          ) : null}
          {prompts.length > 0 ? (
            <p role="status" className="text-sm font-semibold text-ink">
              {prompts.length} placeholder prompt{prompts.length === 1 ? "" : "s"}{" "}
              still to replace or delete before publishing — check for
              square brackets [like this] and double braces.
            </p>
          ) : null}

          {dirty ? (
            <p role="status" className="text-sm font-semibold text-ink">
              Unsaved changes — this text is not saved yet.
            </p>
          ) : document.draftUpdatedAtUtc ? (
            <p role="status" className="text-sm text-muted">
              Draft saved {formatWhen(document.draftUpdatedAtUtc)}.
            </p>
          ) : (
            <p role="status" className="text-sm text-muted">
              No draft saved yet.
            </p>
          )}
          {notice ? (
            <p role="status" className="text-sm font-semibold text-ink">
              {notice}
            </p>
          ) : null}

          {conflict ? (
            <div
              role="alert"
              className="rounded-control bg-warning/10 px-3 py-2 text-sm text-ink"
            >
              <p className="font-semibold">
                Someone else changed this {label} while you were editing.
              </p>
              <p className="mt-1">
                Your text is still in the editor and nothing was overwritten.
                Load the latest draft to see their version. Loading it
                replaces the text in this editor, so copy anything you want
                to keep first.
              </p>
              <Button
                type="button"
                variant="outline"
                className="mt-2"
                onClick={() => setConfirmReload(true)}
              >
                Load latest draft
              </Button>
            </div>
          ) : mutationError ? (
            <p role="alert" className="text-sm font-semibold text-danger">
              {policyProblemMessage(mutationError)}
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2 border-t border-line pt-3">
            <Button
              type="button"
              variant="outline"
              disabled={!dirty || hasAngleBracket || busy}
              onClick={() => saveMutation.mutate()}
            >
              {saveMutation.isPending ? "Saving…" : "Save draft"}
            </Button>
            <Button
              type="button"
              disabled={!canPublish || busy}
              onClick={() => setConfirmPublish(true)}
            >
              Publish
            </Button>
          </div>

          <ConfirmDialog
            open={confirmPublish}
            title={
              identicalToPublished
                ? "This text is already published"
                : `Publish version ${nextVersion}?`
            }
            body={
              identicalToPublished
                ? `This text is the same as published version ${published.version}, so publishing will not create a new version. Customers keep seeing version ${published.version}.`
                : `Customers will see version ${nextVersion} of the ${label} right away${publishHash ? ` (reference ${shortHash(publishHash)})` : ""}. Older accepted terms stay attached to their orders, and previous versions stay in history below.`
            }
            confirmLabel={
              identicalToPublished ? "Keep current version" : `Publish version ${nextVersion}`
            }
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
            confirmLabel={
              restoreVersion !== null ? `Restore version ${restoreVersion}` : "Restore"
            }
            busy={restoreMutation.isPending}
            onClose={() => setRestoreVersion(null)}
            onConfirm={() => {
              if (restoreVersion !== null) restoreMutation.mutate(restoreVersion);
            }}
          />
        </div>
      </SectionCard>

      {history.length > 0 ? (
        <SectionCard title={`${label} history`}>
          <ul className="divide-y divide-line">
            {history.map((entry) => (
              <li
                key={entry.version}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
              >
                <div>
                  <p className="font-semibold text-ink">
                    Version {entry.version}
                    {entry.isCurrent ? (
                      <span className="ms-2 rounded-control bg-brand-soft px-2 py-0.5 text-xs font-bold text-brand-deep">
                        Current — customers see this
                      </span>
                    ) : null}
                  </p>
                  <p className="text-muted">
                    Published {formatWhen(entry.publishedAtUtc)} · reference{" "}
                    {shortHash(entry.contentSha256)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-expanded={viewVersion === entry.version}
                    onClick={() =>
                      setViewVersion((current) =>
                        current === entry.version ? null : entry.version,
                      )
                    }
                  >
                    {viewVersion === entry.version ? "Hide" : `View version ${entry.version}`}
                  </Button>
                  {!entry.isCurrent ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => setRestoreVersion(entry.version)}
                    >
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
                <p role="status" className="text-sm text-muted">
                  Loading version {viewVersion}…
                </p>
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
                    Version {versionQuery.data.version} · published{" "}
                    {formatWhen(versionQuery.data.publishedAtUtc)} · reference{" "}
                    {shortHash(versionQuery.data.contentSha256)}
                  </p>
                  <article className="max-h-96 overflow-y-auto whitespace-pre-wrap break-words rounded-control border border-line bg-warm p-3 text-sm leading-relaxed text-ink">
                    {versionQuery.data.content}
                  </article>
                </>
              )}
            </div>
          ) : null}
        </SectionCard>
      ) : null}
    </div>
  );
}
