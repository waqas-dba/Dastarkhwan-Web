import { useState } from "react";
import { ConfirmDialog, ErrorState, Field, SectionCard } from "@/components/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Badge, Skeleton } from "@/components/ui/misc";
import { formatDate } from "@/lib/format";
import { money } from "@/features/subscription/model";
import {
  endTenantAgreement,
  getTenantAgreement,
  listPlanVersions,
  listTenantAgreementHistory,
  recordTenantAgreement,
  type SubscriptionAgreementDto,
} from "./api";
import { billingCycleName } from "./contract";
import { errText } from "./shared";
import type { Notify } from "./TenantDetailBilling";

/**
 * J-09 Commercial Terms: the explicit private agreement record for one
 * business (platform.subscriptions.manage — the parent mounts this
 * only for canSubs, the same permission the API requires). Summary
 * first (status / agreed price / validity / renewal); terms, record/
 * replace, end, and full history sit behind "View / manage
 * agreement". A reason is
 * required for every change and is audited server-side with
 * before/after facts; history rows are never deleted. The agreement
 * governs the subscription price only, never commission.
 *
 * Legacy truth: a business assigned a different price BEFORE
 * agreement records existed has no agreement row, yet that older
 * price still applies and stays at renewal (the backend infers the
 * deal from the price differing from the pinned version's catalogue
 * price). "No agreement recorded" must therefore never be worded as
 * "the plan's normal price applies" unless the price actually
 * equals the catalogue price — or an ended/replaced agreement
 * record governs, which returns renewal to catalogue terms.
 */

export function agreementStatusLabel(status: number | string): string {
  if (status === 0 || status === "Active") return "Current";
  if (status === 1 || status === "Ended") return "Ended";
  if (status === 2 || status === "Superseded") return "Replaced";
  return "—";
}

export function renewalBehaviourLabel(behaviour: number | string): string {
  if (behaviour === 0 || behaviour === "KeepAgreedPrice")
    return "This agreed price stays at renewal while the agreement runs";
  if (behaviour === 1 || behaviour === "FollowCatalogue")
    return "At renewal the price follows the plan's normal price";
  return "—";
}

function AgreementFacts({ agreement }: { agreement: SubscriptionAgreementDto }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
      <div className="flex justify-between gap-3 border-b border-line/60 pb-1">
        <dt className="text-muted">Agreed price</dt>
        <dd className="font-medium">
          {money(agreement.agreedPrice, agreement.currency)}{" "}
          {billingCycleName(agreement.billingCycle).toLowerCase()}
        </dd>
      </div>
      <div className="flex justify-between gap-3 border-b border-line/60 pb-1">
        <dt className="text-muted">Runs</dt>
        <dd className="font-medium">
          {formatDate(agreement.validFromUtc)} –{" "}
          {agreement.validUntilUtc ? formatDate(agreement.validUntilUtc) : "until ended"}
        </dd>
      </div>
      <div className="border-b border-line/60 pb-1 sm:col-span-2">
        <dt className="text-muted">At renewal</dt>
        <dd className="font-medium">
          {agreement.validUntilUtc && new Date(agreement.validUntilUtc).getTime() <= Date.now()
            ? "This agreement has reached its end date — renewals follow the plan's normal price"
            : renewalBehaviourLabel(agreement.renewalBehaviour)}
        </dd>
      </div>
    </dl>
  );
}

export interface SubscriptionPriceFacts {
  subscriptionId: string;
  planId: string;
  planVersionId: string;
  billingCycle: number | string;
  agreedPrice: number;
  currency: string;
}

export default function CommercialTermsCard({
  tenantId,
  tenantName,
  hasCurrentSubscription,
  subscriptionPrice = null,
  active,
  notify,
  onChanged,
}: {
  tenantId: string;
  tenantName: string;
  /** The current subscription's price facts, for the legacy
   *  inferred-deal check when no agreement is recorded. */
  subscriptionPrice?: SubscriptionPriceFacts | null;
  /** Recording needs a current subscription server-side; without one
   *  the record action is explained, not offered as a dead button. */
  hasCurrentSubscription: boolean;
  active: boolean;
  notify: Notify;
  onChanged: () => void;
}) {
  const qc = useQueryClient();
  const [recordOpen, setRecordOpen] = useState(false);
  const [endOpen, setEndOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [price, setPrice] = useState("");
  const [terms, setTerms] = useState("");
  const [reason, setReason] = useState("");
  const [validFrom, setValidFrom] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [renewal, setRenewal] = useState<0 | 1>(0);
  const [endReason, setEndReason] = useState("");

  const current = useQuery({
    queryKey: ["platform", "tenant", tenantId, "agreement"],
    queryFn: () => getTenantAgreement(tenantId),
    enabled: active,
  });
  const agreement = current.data ?? null;
  // History is also needed (not just for the history list) when no
  // active agreement exists: an ended/replaced record for this
  // subscription+plan+cycle governs over legacy price inference.
  const history = useQuery({
    queryKey: ["platform", "tenant", tenantId, "agreement", "history"],
    queryFn: () => listTenantAgreementHistory(tenantId),
    enabled: active && (manageOpen || (current.isSuccess && !agreement)),
  });
  // Pinned version's catalogue price — the exact comparison the
  // backend's legacy inference makes (agreed ≠ catalogue = deal).
  const versions = useQuery({
    queryKey: ["platform", "plans", subscriptionPrice?.planId, "versions"],
    queryFn: () => listPlanVersions(subscriptionPrice!.planId),
    enabled: active && current.isSuccess && !agreement && !!subscriptionPrice,
  });
  const pinnedVersion = (versions.data ?? []).find(
    (v) => v.id === subscriptionPrice?.planVersionId,
  );
  const cataloguePrice = pinnedVersion
    ? billingCycleName(subscriptionPrice?.billingCycle) === "Annual"
      ? pinnedVersion.annualPrice
      : pinnedVersion.monthlyPrice
    : null;
  const cycleWord = subscriptionPrice
    ? billingCycleName(subscriptionPrice.billingCycle).toLowerCase()
    : "";
  const governingRecord = subscriptionPrice
    ? (history.data ?? []).find(
        (row) =>
          row.subscriptionId === subscriptionPrice.subscriptionId &&
          row.planId === subscriptionPrice.planId &&
          billingCycleName(row.billingCycle) ===
            billingCycleName(subscriptionPrice.billingCycle),
      )
    : undefined;
  const legacyDeal =
    !!subscriptionPrice &&
    cataloguePrice != null &&
    history.isSuccess &&
    !governingRecord &&
    Math.abs(subscriptionPrice.agreedPrice - cataloguePrice) > 0.001;
  const cataloguePriceApplies =
    !!subscriptionPrice &&
    cataloguePrice != null &&
    history.isSuccess &&
    Math.abs(subscriptionPrice.agreedPrice - cataloguePrice) <= 0.001;

  function refresh() {
    void qc.invalidateQueries({ queryKey: ["platform", "tenant", tenantId, "agreement"] });
    onChanged();
  }

  // Validation mirrors the backend (SubscriptionAgreementOperations):
  // terms required ≤2000, reason required, price ≥0 with ≤2 decimals,
  // end date after start date.
  const priceError =
    price.trim() && (!/^\d+(\.\d{1,2})?$/.test(price.trim()) || Number(price) < 0)
      ? "Agreed price must be 0 or more, with at most two decimal places."
      : undefined;
  const termsError = !terms.trim()
    ? "Write what was agreed, in plain words."
    : terms.trim().length > 2000
      ? "Terms can be at most 2000 characters."
      : undefined;
  const reasonError = !reason.trim()
    ? "A reason is required — it is kept in the audit record."
    : undefined;
  const datesError =
    validFrom && validUntil && validUntil <= validFrom
      ? "The end date must be after the start date."
      : undefined;
  const formValid = !priceError && !termsError && !reasonError && !datesError;

  const recordMut = useMutation({
    mutationFn: () =>
      recordTenantAgreement(tenantId, {
        agreedPrice: price.trim() ? Number(price) : null,
        terms: terms.trim(),
        reason: reason.trim(),
        validFromUtc: validFrom ? new Date(`${validFrom}T00:00:00`).toISOString() : null,
        validUntilUtc: validUntil ? new Date(`${validUntil}T00:00:00`).toISOString() : null,
        renewalBehaviour: renewal,
      }),
    onSuccess: (saved) => {
      setRecordOpen(false);
      setFormError(null);
      refresh();
      notify(
        "success",
        `Commercial terms recorded for ${tenantName}: ${money(saved.agreedPrice, saved.currency)} ${billingCycleName(saved.billingCycle).toLowerCase()}. A changed price applies from the next invoice; bills already issued do not change.`,
      );
    },
    onError: (err) => setFormError(errText(err)),
  });

  const endMut = useMutation({
    mutationFn: () => endTenantAgreement(tenantId, endReason.trim()),
    onSuccess: () => {
      setEndOpen(false);
      setEndReason("");
      refresh();
      notify(
        "success",
        `Agreement ended for ${tenantName}. Renewals follow the plan's normal price from now on; the current price stays until renewal.`,
      );
    },
    onError: (err) => notify("error", errText(err)),
  });

  function openRecord() {
    setPrice("");
    setTerms("");
    setReason("");
    setValidFrom("");
    setValidUntil("");
    setRenewal(0);
    setFormError(null);
    setRecordOpen(true);
  }

  return (
    <SectionCard title="Commercial agreement" className="mb-0">
      <p className="mb-3 text-sm text-muted">
        A private price agreement with {tenantName}. It covers the plan price only — commission
        is separate.
      </p>
      {current.isLoading ? (
        <Skeleton className="h-16 w-full" />
      ) : current.isError ? (
        <ErrorState
          message="The current agreement could not be loaded."
          onRetry={() => void current.refetch()}
        />
      ) : agreement ? (
        <AgreementFacts agreement={agreement} />
      ) : legacyDeal && subscriptionPrice && cataloguePrice != null ? (
        <p className="rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="status">
          No private agreement is recorded, but this business pays{" "}
          {money(subscriptionPrice.agreedPrice, subscriptionPrice.currency)} {cycleWord} —
          different from the plan's normal price of{" "}
          {money(cataloguePrice, subscriptionPrice.currency)} {cycleWord} for their plan
          version. That older price still applies and stays at renewal. Record the agreement
          here to write the terms down and choose what happens at renewal.
        </p>
      ) : governingRecord && subscriptionPrice && history.isSuccess ? (
        <p className="text-sm text-muted" role="status">
          No current private agreement is recorded for this business. The price they pay now (
          {money(subscriptionPrice.agreedPrice, subscriptionPrice.currency)} {cycleWord}) stays
          until renewal; renewals follow the plan's normal price.
        </p>
      ) : cataloguePriceApplies && subscriptionPrice ? (
        <p className="text-sm text-muted" role="status">
          No private agreement is recorded for this business — they pay the plan's normal
          price ({money(subscriptionPrice.agreedPrice, subscriptionPrice.currency)} {cycleWord}
          ), including at renewal.
        </p>
      ) : (
        <p className="text-sm text-muted" role="status">
          No private agreement is recorded for this business. If they were given a different
          price before agreements were recorded, that price still applies and stays at renewal
          — record the agreement here to make the terms explicit.
        </p>
      )}

      {agreement ? (
        <p className="mt-2 text-sm">
          <Badge tone="success">Current agreement</Badge>
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          aria-expanded={manageOpen}
          onClick={() => setManageOpen((v) => !v)}
        >
          {manageOpen ? "Hide agreement details" : "View / manage agreement"}
        </Button>
      </div>
      {!hasCurrentSubscription ? (
        <p className="mt-2 text-sm text-muted">
          An agreement belongs to a current subscription — assign a plan first, then record the
          terms here.
        </p>
      ) : null}

      {manageOpen ? (
        <div className="mt-3 space-y-3">
          {agreement ? (
            <div className="text-sm">
              <p className="font-semibold text-ink">What was agreed</p>
              <p className="whitespace-pre-wrap break-words">{agreement.terms}</p>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {hasCurrentSubscription ? (
              <Button size="sm" disabled={current.isLoading} onClick={openRecord}>
                {agreement ? "Replace agreement" : "Record agreement"}
              </Button>
            ) : null}
            {agreement ? (
              <Button size="sm" variant="outline" onClick={() => setEndOpen(true)}>
                End agreement
              </Button>
            ) : null}
          </div>
          <h3 className="text-sm font-semibold text-ink">Agreement history</h3>
          {history.isLoading ? (
            <Skeleton className="h-16 w-full" />
          ) : history.isError ? (
            <ErrorState
              message="Agreement history could not be loaded."
              onRetry={() => void history.refetch()}
            />
          ) : (history.data ?? []).length === 0 ? (
            <p className="text-sm text-muted">No agreement has ever been recorded here.</p>
          ) : (
            <ul className="space-y-2">
              {(history.data ?? []).map((row) => (
                <li key={row.id} className="rounded-control border border-line p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={agreementStatusLabel(row.status) === "Current" ? "success" : "neutral"}>
                      {agreementStatusLabel(row.status)}
                    </Badge>
                    <span className="font-medium">
                      {money(row.agreedPrice, row.currency)}{" "}
                      {billingCycleName(row.billingCycle).toLowerCase()}
                    </span>
                    <span className="text-muted">
                      {formatDate(row.validFromUtc)} –{" "}
                      {row.validUntilUtc ? formatDate(row.validUntilUtc) : "until ended"}
                    </span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap break-words">{row.terms}</p>
                  <p className="mt-1 text-muted">{renewalBehaviourLabel(row.renewalBehaviour)}</p>
                  {row.endedAtUtc ? (
                    <p className="mt-1 text-muted">
                      {agreementStatusLabel(row.status)} on {formatDate(row.endedAtUtc)}
                      {row.endReason ? ` — ${row.endReason}` : ""}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      <Dialog
        open={recordOpen}
        onClose={() => (recordMut.isPending ? undefined : setRecordOpen(false))}
        title={agreement ? `Replace agreement — ${tenantName}` : `Record agreement — ${tenantName}`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (formValid) {
              setFormError(null);
              recordMut.mutate();
            }
          }}
        >
          {agreement ? (
            <p className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="note">
              This replaces the current agreement ({money(agreement.agreedPrice, agreement.currency)}{" "}
              {billingCycleName(agreement.billingCycle).toLowerCase()}). The old one stays in
              history; it is not deleted.
            </p>
          ) : null}
          <Field
            label="Agreed price"
            htmlFor="ct-price"
            optional
            error={priceError}
            helper="Leave empty to keep the price they pay now and only write the terms down. A different price applies from the next invoice."
          >
            <Input
              id="ct-price"
              type="text"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </Field>
          <Field
            label="What was agreed"
            htmlFor="ct-terms"
            error={terms.trim() ? termsError : undefined}
            helper="Plain words the business would recognise, for example “Rs. 1,000 a month fixed while this agreement runs.”"
          >
            <Textarea
              id="ct-terms"
              rows={3}
              maxLength={2000}
              value={terms}
              onChange={(e) => setTerms(e.target.value)}
            />
          </Field>
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="Starts on" htmlFor="ct-from" optional helper="Empty means today.">
              <Input
                id="ct-from"
                type="date"
                value={validFrom}
                onChange={(e) => setValidFrom(e.target.value)}
              />
            </Field>
            <Field
              label="Ends on"
              htmlFor="ct-until"
              optional
              error={datesError}
              helper="Empty means it runs until you end it here. The agreed price stops applying on this date."
            >
              <Input
                id="ct-until"
                type="date"
                value={validUntil}
                onChange={(e) => setValidUntil(e.target.value)}
              />
            </Field>
          </div>
          <Field label="At renewal" htmlFor="ct-renewal">
            <Select
              id="ct-renewal"
              value={renewal}
              onChange={(e) => setRenewal(Number(e.target.value) as 0 | 1)}
            >
              <option value={0}>Keep this agreed price at renewal</option>
              <option value={1}>Follow the plan's normal price at renewal</option>
            </Select>
          </Field>
          <Field
            label="Reason"
            htmlFor="ct-reason"
            error={reason.trim() ? reasonError : undefined}
            helper="Required — kept in the audit record with the before and after price."
          >
            <Input
              id="ct-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          {formError ? (
            <p role="alert" className="mb-3 rounded-control bg-danger/10 px-3 py-2 text-sm font-medium text-danger">
              {formError}
            </p>
          ) : null}
          <Button type="submit" className="w-full" disabled={!formValid || recordMut.isPending}>
            {recordMut.isPending ? "Saving…" : agreement ? "Replace agreement" : "Record agreement"}
          </Button>
          {!formValid ? (
            <p className="mt-2 text-sm text-muted">
              Write what was agreed and a reason first — both are required.
            </p>
          ) : null}
        </form>
      </Dialog>

      <ConfirmDialog
        open={endOpen}
        title={`End the agreement for ${tenantName}?`}
        body="Renewals will follow the plan's normal price from now on. The price they pay today stays until renewal, and the ended agreement stays in history. This does not change commission."
        confirmLabel="End agreement"
        destructive
        busy={endMut.isPending}
        confirmDisabled={!endReason.trim()}
        onClose={() => setEndOpen(false)}
        onConfirm={() => endMut.mutate()}
      >
        <div className="mt-3">
          <Field
            label="Reason"
            htmlFor="ct-end-reason"
            helper="Required — kept in the audit record."
          >
            <Input
              id="ct-end-reason"
              value={endReason}
              onChange={(e) => setEndReason(e.target.value)}
            />
          </Field>
        </div>
      </ConfirmDialog>
    </SectionCard>
  );
}
