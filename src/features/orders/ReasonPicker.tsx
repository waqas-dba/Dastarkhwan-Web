import { Check } from "lucide-react";
import { Textarea } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * One reason pattern for refusing/cancelling an order, shared by Today
 * and the order detail page (UX-043): tap a plain-words reason, add an
 * optional note if it helps, or pick "Other" and write the reason.
 * The backend takes one free-text reason (required, ≤500 chars —
 * OrderStatusTransitions.RequiresReason); the tapped words are sent
 * exactly as written here, with the note after them when given.
 * Round-4 P1-1: the customer sees ONLY the tapped plain reason —
 * the note / "Other" free text stays with staff (the backend
 * projects the tapped prefix, or a general line for "Other").
 */
export const REFUSE_REASONS = [
  "Kitchen is too busy right now",
  "We are closing now",
  "An item in this order is sold out",
  "Delivery is not possible to this address",
] as const;

/** Cancel-after-accept reasons (same pattern, words that fit cancelling
 *  an order already accepted — refuse words like "too busy" do not). */
export const CANCEL_REASONS = [
  "Customer asked to cancel",
  "Customer did not come",
  "We cannot make this order",
  "Order was made by mistake",
] as const;

export const OTHER_REASON = "Other — write the reason";

/** The single reason string sent to the backend, or "" when not ready. */
export function composeReason(choice: string, note: string): string {
  const trimmed = note.trim();
  if (!choice) return "";
  if (choice === OTHER_REASON) return trimmed;
  return trimmed ? `${choice} — ${trimmed}` : choice;
}

export function reasonReady(choice: string, note: string): boolean {
  const reason = composeReason(choice, note);
  return reason.length > 0 && reason.length <= 500;
}

export function ReasonPicker({
  reasons,
  choice,
  onChoice,
  note,
  onNote,
  noteId,
  groupLabel,
  disabled = false,
}: {
  reasons: readonly string[];
  choice: string;
  onChoice: (choice: string) => void;
  note: string;
  onNote: (note: string) => void;
  noteId: string;
  groupLabel: string;
  disabled?: boolean;
}) {
  const tooLong = composeReason(choice, note).length > 500;
  const other = choice === OTHER_REASON;
  return (
    <div>
      <div className="space-y-2" role="group" aria-label={groupLabel}>
        {[...reasons, OTHER_REASON].map((reason) => (
          <button
            key={reason}
            type="button"
            aria-pressed={choice === reason}
            disabled={disabled}
            onClick={() => onChoice(reason)}
            className={cn(
              "flex w-full items-center gap-2 border px-4 text-start text-base font-medium min-h-touchxl rounded-control disabled:opacity-60",
              choice === reason
                ? "border-brand bg-brand-soft text-brand-deep"
                : "border-strong bg-surface text-ink",
            )}
          >
            {choice === reason ? <Check className="h-5 w-5 shrink-0" aria-hidden /> : null}
            {reason}
          </button>
        ))}
      </div>
      <p className="mt-2 text-sm font-medium text-muted">
        The customer sees the reason you tap above. Anything you write
        below stays with staff only{other ? " — with \u201cOther\u201d the customer sees a general message" : ""}.
      </p>
      <div className="mt-3">
        <label htmlFor={noteId} className="mb-1 block text-base font-medium">
          {other ? "Write the reason" : "Add a note (optional)"}
        </label>
        <Textarea
          id={noteId}
          value={note}
          maxLength={500}
          disabled={disabled}
          onChange={(e) => onNote(e.target.value)}
          placeholder={other ? "Write the reason" : "Anything else? You can leave this empty."}
        />
        {tooLong ? (
          <p className="mt-1 text-sm font-medium text-danger" role="alert">
            That is too long — please make the note shorter.
          </p>
        ) : null}
      </div>
    </div>
  );
}
