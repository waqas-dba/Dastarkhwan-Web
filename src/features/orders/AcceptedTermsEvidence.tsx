import { SectionCard } from "@/components/shared";
import { formatDateTime } from "@/lib/format";
import type { AcceptedOrderingTerms } from "./api";

/**
 * Accepted Ordering Terms evidence on the staff order detail: the
 * exact version the customer agreed to when the order was placed,
 * snapshotted on the order. Rendered only when the snapshot exists —
 * staff/walk-in orders, orders placed before terms were published,
 * and pre-feature orders have none, and no section is invented for
 * them. The timestamp is placement time (when acceptance was
 * recorded with the order), labelled as such.
 */
export function AcceptedTermsEvidence({
  accepted,
}: {
  accepted: AcceptedOrderingTerms | null | undefined;
}) {
  if (!accepted) return null;
  return (
    <SectionCard ariaLabel="Accepted Ordering Terms" className="mb-0">
      <h2 className="mb-2 text-base font-semibold">Accepted Ordering Terms</h2>
      <p className="text-sm text-ink">
        The customer agreed to Ordering Terms version {accepted.version} when
        this order was placed, on {formatDateTime(accepted.acceptedAtUtc)}.
      </p>
      <p className="mt-1 text-sm text-muted">
        Reference {accepted.contentSha256.slice(0, 12)}
      </p>
      <details className="mt-2 rounded-control border border-line bg-warm px-3 py-2">
        <summary className="flex min-h-touch cursor-pointer items-center py-2 text-sm font-bold text-ink">
          View the accepted terms (version {accepted.version})
        </summary>
        <div className="max-h-72 overflow-y-auto whitespace-pre-wrap break-words border-t border-line py-2 text-sm leading-relaxed text-ink">
          {accepted.content}
        </div>
      </details>
    </SectionCard>
  );
}
