import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ErrorState, problemMessage } from "@/components/shared";
import { formatDateTime } from "@/lib/format";
import { ordersApi, type OrderDetail } from "./api";
import {
  SUSPICIOUS_OUTCOMES,
  suspiciousOutcomeLabel,
  suspiciousReasonLabel,
  suspiciousReasonsOf,
} from "./suspicious";

/**
 * MVP-04 Needs-check panel on the order detail: plain reasons, link to
 * the matched earlier order, one-tap outcomes with an optional note,
 * and the recorded check history (who/when). Recording a check never
 * accepts or cancels the order — that stays on the normal buttons.
 */
export default function SuspiciousPanel({
  order,
  canReview,
}: {
  order: OrderDetail;
  canReview: boolean;
}) {
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const reasons = suspiciousReasonsOf(order);
  const reviews = order.suspiciousReviews ?? [];
  const needsCheck = order.needsSuspiciousCheck ?? (reasons.length > 0 && reviews.length === 0);

  const reviewMut = useMutation({
    mutationFn: (outcome: number) =>
      ordersApi.reviewSuspicious(order.id, outcome, note.trim() || null),
    onSuccess: () => {
      setNote("");
      setError(null);
      void qc.invalidateQueries({ queryKey: ["orders"] });
    },
    onError: (e) => setError(problemMessage(e)),
  });

  if (reasons.length === 0) return null;

  return (
    <section
      className="mb-4 rounded-card border border-warning/50 bg-warning/10 px-4 py-3"
      aria-label="Needs check"
    >
      <h2 className="text-base font-bold text-ink">
        {needsCheck ? "Needs check before cooking" : "Checked order"}
      </h2>
      <ul className="mt-1 list-disc ps-5 text-sm font-medium text-ink">
        {reasons.map((code) => (
          <li key={code}>{suspiciousReasonLabel(code)}</li>
        ))}
      </ul>
      {order.suspiciousMatchedOrderId && order.suspiciousMatchedOrderNumber ? (
        <p className="mt-1 text-sm text-ink">
          Earlier order:{" "}
          <Link
            className="font-semibold text-brand underline"
            to={`/app/orders/${order.suspiciousMatchedOrderId}`}
          >
            Order {order.suspiciousMatchedOrderNumber}
          </Link>
        </p>
      ) : order.suspiciousMatchedOrderNumber ? (
        <p className="mt-1 text-sm text-ink">
          Earlier order: {order.suspiciousMatchedOrderNumber}
        </p>
      ) : null}
      <p className="mt-1 text-sm text-muted">
        The order is not refused — check it, record what you found, then accept or cancel as usual.
      </p>

      {reviews.length > 0 ? (
        <ul className="mt-2 space-y-1 text-sm text-ink" aria-label="Check history">
          {reviews.map((r) => (
            <li key={r.id}>
              <span className="font-semibold">{suspiciousOutcomeLabel(r.outcome)}</span>
              {" · "}
              {formatDateTime(r.createdAtUtc)}
              {r.note ? <span className="block text-muted">{r.note}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}

      {needsCheck && canReview ? (
        <div className="mt-3 space-y-2">
          <Input
            aria-label="Note about your check (optional)"
            placeholder="Note (optional) — e.g. customer confirmed on phone"
            maxLength={500}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="min-h-touch lg:min-h-control"
          />
          <div className="flex flex-wrap gap-2">
            {SUSPICIOUS_OUTCOMES.map((o) => (
              <Button
                key={o.value}
                size="sm"
                variant="outline"
                className="min-h-touch lg:min-h-control"
                disabled={reviewMut.isPending}
                onClick={() => reviewMut.mutate(o.value)}
              >
                {o.label}
              </Button>
            ))}
          </div>
          {error ? <ErrorState message={error} /> : null}
        </div>
      ) : needsCheck ? (
        <p className="mt-2 text-sm text-muted">
          Ask a team member who can update orders to record the check.
        </p>
      ) : null}
    </section>
  );
}
