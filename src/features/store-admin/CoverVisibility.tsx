import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Switch } from "@/components/ui/misc";
import { ErrorState, SuccessNote, problemMessage } from "@/components/shared";
import {
  getStorefrontConfig,
  isNotEntitled,
  publishStorefront,
  saveStorefrontDraft,
} from "@/features/storefront-theme/api";
import { DEFAULT_STOREFRONT_CONFIG } from "@/features/storefront-theme/theme";

export const STOREFRONT_CONFIG_KEY = ["store", "storefront-config"] as const;

/**
 * Cover-picture visibility, with the picture (UX-027): the on/off switch
 * lives beside the cover image in Details & pictures, not split away in
 * Look & colours. Visibility is part of the storefront-look resource
 * (draft → publish), so toggling saves and publishes that resource —
 * but never silently: if Look & colours has unpublished changes, this
 * refuses and says so instead of publishing them as a side effect.
 */
export function CoverVisibility({ canManage }: { canManage: boolean }) {
  const queryClient = useQueryClient();
  const config = useQuery({
    queryKey: STOREFRONT_CONFIG_KEY,
    queryFn: getStorefrontConfig,
    retry: false,
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  if (config.isLoading)
    return (
      <p className="mt-3 text-sm text-muted" role="status">
        Checking whether the cover picture shows…
      </p>
    );
  if (config.isError) {
    return (
      <p className="mt-3 text-sm text-muted" role="note">
        {isNotEntitled(config.error)
          ? "Showing or hiding the cover picture is part of changing your shop look, which is not in your plan. The cover picture above still saves and shows with the standard look."
          : "We could not check whether the cover picture shows on your shop page. Your cover picture above still saves by itself."}
      </p>
    );
  }

  const published = config.data?.published ?? null;
  const draft = config.data?.draft ?? null;
  const live = published ?? DEFAULT_STOREFRONT_CONFIG;
  const hasUnpublished =
    draft !== null && JSON.stringify(draft) !== JSON.stringify(published);

  const toggle = (showCover: boolean) => {
    if (hasUnpublished) {
      setMsg(null);
      setErr(
        "You have unpublished changes in Look & colours. Publish or undo them there first — then this switch can change the cover without publishing those changes by surprise.",
      );
      return;
    }
    void (async () => {
      setBusy(true);
      setErr(null);
      setMsg(null);
      // Synchronous cache merge BEFORE the network round-trip: the Look
      // tab merges showCover from the cached config into its (possibly
      // dirty) draft immediately, so a Save/Publish there during the
      // save+publish+refetch window cannot carry the stale value and
      // silently revert this switch. Rolled back if the save fails.
      const previous = config.data;
      const next = { ...live, showCover };
      queryClient.setQueryData(STOREFRONT_CONFIG_KEY, {
        draft: next,
        published: previous?.published ?? null,
        updatedAtUtc: previous?.updatedAtUtc ?? null,
      });
      try {
        await saveStorefrontDraft(next);
      } catch (e) {
        queryClient.setQueryData(STOREFRONT_CONFIG_KEY, previous);
        setErr(
          isNotEntitled(e)
            ? "Changing the shop look is not in your plan, so the cover switch cannot change yet."
            : `The cover switch was not saved: ${problemMessage(e)}`,
        );
        setBusy(false);
        return;
      }
      try {
        await publishStorefront();
        // Published truth into the cache synchronously too — the refetch
        // in finally only confirms it, it is not what carries the merge.
        queryClient.setQueryData(STOREFRONT_CONFIG_KEY, {
          draft: next,
          published: next,
          updatedAtUtc: previous?.updatedAtUtc ?? null,
        });
        setMsg(
          showCover
            ? "Cover picture will show at the top of your shop page."
            : "Cover picture is hidden on your shop page. The picture itself is still saved here.",
        );
      } catch (e) {
        setErr(
          `Your cover choice was saved as a draft but is not live yet: ${problemMessage(e)} Open Look & colours and press Publish to make it live.`,
        );
      } finally {
        setBusy(false);
        await queryClient.invalidateQueries({ queryKey: STOREFRONT_CONFIG_KEY });
      }
    })();
  };

  return (
    <div className="mt-3">
      <Switch
        checked={live.showCover}
        onChange={toggle}
        disabled={!canManage || busy}
        label="Show cover picture at the top of my shop page"
      />
      <p className="mt-1 text-sm text-muted">
        {live.showCover
          ? "Customers see the cover picture above at the top of your shop page."
          : "Customers do not see a cover picture, even though one is saved above."}{" "}
        Colours and layout are in{" "}
        <Link className="font-semibold text-brand" to="/app/store?tab=look">
          Look &amp; colours
        </Link>
        .
      </p>
      {hasUnpublished && !busy ? (
        <p className="mt-2 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          You have unpublished changes in Look &amp; colours, so this switch is paused until you
          publish or undo them there.
        </p>
      ) : null}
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
