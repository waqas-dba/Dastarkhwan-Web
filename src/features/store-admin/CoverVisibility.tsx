import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Switch } from "@/components/ui/misc";
import { ErrorState, SuccessNote, problemMessage } from "@/components/shared";
import { qk } from "@/lib/api/queryKeys";
import { storeApi } from "./api";

/**
 * Cover-picture visibility, with the picture. Branding-owned and
 * immediate (like the pictures themselves): toggling saves straight
 * away through the branding replace, is not part of the draft/publish
 * look, and is not plan-gated. Pictures are sent back unchanged —
 * only showCover moves.
 */
export function CoverVisibility({ canManage, showCover: controlledShowCover, hasCover, onToggle }: {
  canManage: boolean;
  /** Controlled mode (StorePage): the switch rides the same
   *  serialized branding queue as logo/cover saves, so toggling
   *  during a picture save can never revert the new picture (or be
   *  reverted by it). Standalone mode keeps the direct save. */
  showCover?: boolean;
  hasCover?: boolean;
  onToggle?: (next: boolean) => Promise<void>;
}) {
  const queryClient = useQueryClient();
  const store = useQuery({ queryKey: qk.store, queryFn: storeApi.getStore });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [optimistic, setOptimistic] = useState<boolean | null>(null);

  if (!onToggle && store.isLoading)
    return (
      <p className="mt-3 text-sm text-muted" role="status">
        Checking whether the cover picture shows…
      </p>
    );
  if (!onToggle && (store.isError || !store.data))
    return (
      <p className="mt-3 text-sm text-muted" role="note">
        We could not check whether the cover picture shows on your shop page. Your cover
        picture above still saves by itself.
      </p>
    );

  const s = store.data;
  const showCover = optimistic ?? controlledShowCover ?? (s ? s.showCover !== false : true);
  const coverPresent = hasCover ?? !!s?.coverUrl;

  const toggle = (next: boolean) => {
    void (async () => {
      setBusy(true);
      setErr(null);
      setMsg(null);
      setOptimistic(next);
      try {
        if (onToggle) {
          await onToggle(next);
        } else {
          await storeApi.updateBranding({
            logoUrl: s?.logoUrl ?? null,
            coverUrl: s?.coverUrl ?? null,
            showCover: next,
          });
        }
        setMsg(
          next
            ? "Cover picture will show at the top of your shop page."
            : "Cover picture is hidden on your shop page. The picture itself is still saved here.",
        );
        await queryClient.invalidateQueries({ queryKey: qk.store });
        setOptimistic(null);
      } catch (e) {
        setOptimistic(null);
        setErr(`The cover switch was not saved: ${problemMessage(e)}`);
      } finally {
        setBusy(false);
      }
    })();
  };

  return (
    <div className="mt-3">
      <Switch
        checked={showCover}
        onChange={toggle}
        disabled={!canManage || busy}
        label="Show cover picture at the top of my shop page"
        layout="label-track-word"
        wordAfter={busy ? "Saving…" : showCover ? "On" : "Off"}
      />
      <p className="mt-1 text-sm text-muted">
        {showCover
          ? coverPresent
            ? "Customers see the cover picture above at the top of your shop page."
            : "No cover picture is saved yet — add one above and it will show."
          : "Customers do not see a cover picture, even though one is saved above."}{" "}
        This switch saves straight away. Colours and layout are in{" "}
        <Link className="font-semibold text-brand" to="/app/store?tab=look">
          Look &amp; colours
        </Link>
        .
      </p>
      {msg ? (
        <div className="mt-2">
          <SuccessNote>{msg}</SuccessNote>
        </div>
      ) : null}
      {err ? (
        <div className="mt-2">
          <ErrorState message={err} />
        </div>
      ) : null}
    </div>
  );
}
