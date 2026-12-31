import { useEffect, useState } from "react";
import { Check, FileText, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { problemMessage } from "@/components/shared";
import { mediaSrcSet, resolveMediaUrl } from "@/lib/mediaUrl";
import { deleteMedia, listMedia, photoSpaceLine, type MediaLibraryItem } from "./api";
import { isOwnMediaUrl, type UploadPurpose } from "./validate";

const PURPOSE_LABELS: Record<string, string> = {
  "store-logo": "Shop logo",
  "store-cover": "Cover picture",
  "menu-item": "Food photo",
  "payment-proof": "Payment receipt",
};

function sizeLabel(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * The shop's saved photos (media lifecycle): every stored file with
 * where it is used, so a replaced/abandoned upload is discoverable
 * instead of silently eating photo space. Reuse picks a public
 * picture for the current surface; delete is offered ONLY for files
 * used nowhere (the server refuses used files too, with the same
 * where-used words). Payment receipts are listed for space honesty
 * but can never be picked as a public picture.
 */
export function MediaLibrary({
  open,
  onClose,
  purpose,
  currentValue,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  purpose: UploadPurpose;
  currentValue: string | null;
  onPick: (url: string) => void;
}) {
  const [items, setItems] = useState<MediaLibraryItem[] | null>(null);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [usage, setUsage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyUrl, setBusyUrl] = useState<string | null>(null);
  const [confirmUrl, setConfirmUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setItems(null);
    setError(null);
    setConfirmUrl(null);
    listMedia()
      .then((library) => {
        if (!live) return;
        setItems(library.items);
        setTotalCount(library.totalCount);
        setUsage(photoSpaceLine(library.usageBytes, library.quotaBytes));
      })
      .catch((e: unknown) => {
        if (live) setError(problemMessage(e));
      });
    return () => { live = false; };
  }, [open]);

  const remove = async (item: MediaLibraryItem) => {
    setBusyUrl(item.url);
    setError(null);
    try {
      await deleteMedia(item.url);
      setItems((prev) => (prev ?? []).filter((i) => i.url !== item.url));
      setConfirmUrl(null);
    } catch (e) {
      setError(problemMessage(e));
      // A refused delete (e.g. the picture was just put to use
      // elsewhere) means our where-used facts are stale: refresh
      // them instead of leaving a Delete button the server will
      // keep refusing. Best effort — the error above already told
      // the owner the truth.
      try {
        const library = await listMedia();
        setItems(library.items);
        setTotalCount(library.totalCount);
        setUsage(photoSpaceLine(library.usageBytes, library.quotaBytes));
      } catch { /* keep the list we have */ }
    } finally {
      setBusyUrl(null);
    }
  };

  // Only a known PUBLIC purpose may be picked as a picture: the
  // server refuses to save a legacy unknown-purpose file as a new
  // logo/food photo (it stays private), so offering the pick would
  // only fail at save time. Legacy files are delete-or-re-upload.
  const pickable = (item: MediaLibraryItem) =>
    purpose !== "payment-proof"
    && (item.purpose === "store-logo" || item.purpose === "store-cover"
      || item.purpose === "menu-item")
    && isOwnMediaUrl(item.url)
    && item.contentType.startsWith("image/");
  const isProof = purpose === "payment-proof";

  return (
    <Dialog open={open} onClose={onClose} title={isProof ? "Your saved receipts" : "Your saved photos"} wide>
      <p className="mb-1 text-sm text-muted">
        {isProof
          ? "Receipts you uploaded before. A receipt attached to a payment cannot be deleted; delete receipts that are not used anywhere to free photo space."
          : "Pictures you uploaded before. Use one again, or delete pictures that are not used anywhere to free photo space."}
      </p>
      {usage ? <p className="mb-3 text-sm font-medium text-ink">{usage}</p> : null}
      {items !== null && totalCount !== null && totalCount > items.length ? (
        <p className="mb-3 text-sm text-muted" role="note">
          Showing {items.length} of {totalCount} saved files. Delete pictures
          you no longer use to make room in this list.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mb-3 text-sm font-medium text-danger">{error}</p>
      ) : null}
      {items === null && !error ? (
        <p className="text-sm text-muted" role="status">Loading your saved photos…</p>
      ) : items !== null && items.length === 0 ? (
        <p className="text-sm text-muted">No saved photos yet. Upload a picture and it will appear here.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {(items ?? []).map((item) => {
            const used = item.usedWhere.length > 0;
            const isCurrent = item.url === currentValue;
            return (
              <li key={item.url} className="rounded-control border border-line p-2">
                {item.contentType.startsWith("image/")
                  && (item.purpose === "store-logo" || item.purpose === "store-cover"
                    || item.purpose === "menu-item") ? (
                  <img
                    src={resolveMediaUrl(item.url) ?? undefined}
                    srcSet={mediaSrcSet(item.url)}
                    sizes="160px"
                    alt=""
                    width={160}
                    height={120}
                    loading="lazy"
                    decoding="async"
                    className="mb-1.5 h-[90px] w-full rounded-control object-cover"
                  />
                ) : (
                  <p className="mb-1.5 flex h-[90px] items-center justify-center rounded-control bg-brand-soft/50 text-muted">
                    <FileText className="h-8 w-8" aria-hidden />
                  </p>
                )}
                <p className="text-sm font-semibold text-ink">
                  {PURPOSE_LABELS[item.purpose ?? ""] ?? "Old picture"}
                  <span className="font-normal text-muted"> · {sizeLabel(item.sizeBytes)}</span>
                </p>
                <p className="mb-1.5 text-sm text-muted">
                  {used ? `Used: ${item.usedWhere.join(", ")}` : "Not used anywhere"}
                </p>
                <span className="flex flex-wrap gap-1.5">
                  {pickable(item) ? (
                    <Button
                      type="button"
                      size="compact"
                      variant={isCurrent ? "ghost" : "outline"}
                      disabled={isCurrent || busyUrl !== null}
                      onClick={() => { onPick(item.url); onClose(); }}
                    >
                      {isCurrent ? <><Check className="h-4 w-4" aria-hidden /> In use here</> : "Use this photo"}
                    </Button>
                  ) : null}
                  {!used && !isCurrent ? (
                    confirmUrl === item.url ? (
                      <>
                        <Button
                          type="button"
                          size="compact"
                          disabled={busyUrl !== null}
                          onClick={() => void remove(item)}
                        >
                          {busyUrl === item.url ? "Deleting…" : "Yes, delete"}
                        </Button>
                        <Button
                          type="button"
                          size="compact"
                          variant="ghost"
                          disabled={busyUrl !== null}
                          onClick={() => setConfirmUrl(null)}
                        >
                          Keep it
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        size="compact"
                        variant="ghost"
                        disabled={busyUrl !== null}
                        onClick={() => setConfirmUrl(item.url)}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden /> Delete
                      </Button>
                    )
                  ) : null}
                </span>
                {used ? (
                  <p className="mt-1 text-sm text-muted">
                    To delete it, first remove it from where it is used.
                  </p>
                ) : null}
                {item.purpose === null && !used ? (
                  <p className="mt-1 text-sm text-muted">
                    This is an old picture from before saved photos. To use it
                    again, upload it again; or delete it here if you do not
                    need it.
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
