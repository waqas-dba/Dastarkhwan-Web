import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ConfirmDialog, ErrorState, SectionCard, problemMessage } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { getCustomerPolicies, publishCustomerPolicy, saveCustomerPolicyDraft, type CustomerPolicyKind, type CustomerPolicyManagementDocument } from "@/features/storefront/customerPolicies";
import type { StoreTabPageProps } from "./storeTabs";

const kinds: { kind: CustomerPolicyKind; label: string }[] = [
  { kind: "PrivacyPolicy", label: "Privacy Policy" },
  { kind: "OrderingTerms", label: "Ordering Terms" },
];

const starter = (kind: CustomerPolicyKind) => kind === "PrivacyPolicy"
  ? "Who operates this shop?\n[Add your shop name and contact details]\n\nWhat information do you collect when customers place an order?\n[Describe the information you request]\n\nHow do you use and protect that information?\n[Explain your shop's practices]\n\nHow can customers contact you about privacy?\n[Add a public contact method]"
  : "Who can place an order?\n[Describe any requirements]\n\nHow are orders confirmed and fulfilled?\n[Describe your shop's process]\n\nHow do changes or cancellations work?\n[Describe your shop's process]\n\nHow can customers contact you about an order?\n[Add a public contact method]";

export default function CustomerPoliciesPage({ onDirtyChange }: StoreTabPageProps) {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["store", "customer-policies"], queryFn: getCustomerPolicies });
  const [kind, setKind] = useState<CustomerPolicyKind>("PrivacyPolicy");
  const document = kind === "PrivacyPolicy" ? query.data?.privacyPolicy : query.data?.orderingTerms;
  const [content, setContent] = useState("");
  const [workingCopies, setWorkingCopies] = useState<Partial<Record<CustomerPolicyKind, string>>>({});
  const [preview, setPreview] = useState(false);
  const [showPublished, setShowPublished] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [saved, setSaved] = useState(true);
  const dirty = !!document && content !== (document.draftContent ?? "");
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);
  useEffect(() => {
    setContent(workingCopies[kind] ?? document?.draftContent ?? "");
    setSaved(true);
    setPreview(false);
    setShowPublished(false);
    setConfirmPublish(false);
  }, [kind, document?.draftContent, document?.draftUpdatedAtUtc, workingCopies]);

  const saveMutation = useMutation({
    mutationFn: () => saveCustomerPolicyDraft(kind, content),
    onSuccess: async () => {
      setSaved(true);
      setWorkingCopies((copies) => { const next = { ...copies }; delete next[kind]; return next; });
      await queryClient.invalidateQueries({ queryKey: ["store", "customer-policies"] });
    },
  });
  const publishMutation = useMutation({
    mutationFn: async () => {
      if (dirty) await saveCustomerPolicyDraft(kind, content);
      return publishCustomerPolicy(kind);
    },
    onSuccess: async () => {
      setConfirmPublish(false);
      setSaved(true);
      setWorkingCopies((copies) => { const next = { ...copies }; delete next[kind]; return next; });
      await queryClient.invalidateQueries({ queryKey: ["store", "customer-policies"] });
    },
  });

  const current: CustomerPolicyManagementDocument | undefined = document;
  if (query.isLoading) return <div className="p-4 text-sm text-muted">Loading customer policies…</div>;
  if (query.isError || !query.data) return <ErrorState message={problemMessage(query.error)} onRetry={() => void query.refetch()} />;
  const hasUnfilledPrompt = /\[[^\]]+\]/.test(content.trim());
  const canPublish = content.trim().length > 0 && !hasUnfilledPrompt;

  return (
    <div className="max-w-4xl space-y-3">
      <p className="text-sm text-muted">Write the policies customers see for this shop. Only published text is public. Starter outlines are prompts, not legal advice; add wording that fits your shop and the places where you operate.</p>
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Customer policies">
        {kinds.map((item) => <button key={item.kind} type="button" role="tab" aria-selected={kind === item.kind} onClick={() => setKind(item.kind)} className={`min-h-touch rounded-control border px-4 text-sm font-bold ${kind === item.kind ? "border-brand bg-brand-soft text-brand-deep" : "border-line bg-surface text-ink"}`}>{item.label}</button>)}
      </div>
      <SectionCard title={kind === "PrivacyPolicy" ? "Privacy Policy" : "Ordering Terms"}>
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <div>
              <p className="font-semibold text-ink">{current?.published ? `Published version ${current.published.version}` : "Not published yet"}</p>
              <p className="text-muted">{current?.published ? `Published ${new Date(current.published.publishedAtUtc).toLocaleString()}` : "Customers cannot see a draft."}</p>
            </div>
            {current?.published ? <button type="button" className="min-h-touch inline-flex items-center text-brand underline" aria-pressed={showPublished} onClick={() => { setShowPublished((value) => !value); setPreview(false); }}>{showPublished ? "Return to draft" : "View published version"}</button> : null}
          </div>
          {!showPublished ? <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => { const next = starter(kind); setContent(next); setWorkingCopies((copies) => ({ ...copies, [kind]: next })); setSaved(false); setPreview(false); }}>Use starter outline</Button>
            <Button type="button" variant="outline" aria-pressed={preview} onClick={() => setPreview((value) => !value)}>{preview ? "Edit draft" : "Preview draft"}</Button>
          </div> : null}
          {showPublished ? (
            <article className="min-h-40 whitespace-pre-wrap rounded-control border border-line bg-warm p-3 text-sm leading-relaxed text-ink">{current?.published?.content}</article>
          ) : preview ? (
            <article className="min-h-40 whitespace-pre-wrap rounded-control border border-line bg-warm p-3 text-sm leading-relaxed text-ink">{content || "Your draft is empty."}</article>
          ) : (
            <label className="block text-sm font-semibold text-ink" htmlFor="customer-policy-content">
              Draft content
              <textarea id="customer-policy-content" value={content} maxLength={40000} onChange={(event) => { setContent(event.target.value); setWorkingCopies((copies) => ({ ...copies, [kind]: event.target.value })); setSaved(false); }} rows={12} className="mt-1 block min-h-56 w-full rounded-control border border-line bg-surface p-3 text-base font-normal leading-relaxed text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand" />
            </label>
          )}
          {!showPublished ? <p className="text-xs text-muted">Plain text only. Do not include private account details. {content.length}/40,000</p> : null}
          {!showPublished && hasUnfilledPrompt ? <p role="status" className="text-sm font-semibold text-ink">Replace the bracketed prompts before publishing.</p> : null}
          {!showPublished && (saveMutation.isError || publishMutation.isError) ? <p role="alert" className="text-sm text-danger">{problemMessage(saveMutation.error ?? publishMutation.error)}</p> : null}
          {!showPublished && saved && !dirty ? <p role="status" className="text-sm text-muted">Draft saved.</p> : null}
          {!showPublished ? <div className="flex flex-wrap gap-2 border-t border-line pt-3">
            <Button type="button" variant="outline" disabled={!dirty || saveMutation.isPending} onClick={() => saveMutation.mutate()}>{saveMutation.isPending ? "Saving…" : "Save draft"}</Button>
            <Button type="button" disabled={!canPublish || publishMutation.isPending} onClick={() => setConfirmPublish(true)}>Publish</Button>
          </div> : null}
          {!showPublished ? <ConfirmDialog
            open={confirmPublish}
            title="Publish this version?"
            body="Customers will see it right away. Older accepted terms stay attached to their orders."
            confirmLabel="Publish version"
            busy={publishMutation.isPending}
            onClose={() => setConfirmPublish(false)}
            onConfirm={() => publishMutation.mutate()}
          /> : null}
        </div>
      </SectionCard>
    </div>
  );
}
