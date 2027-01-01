import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, FileText, ImageOff, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { problemMessage } from "@/components/shared";
import { formatDate } from "@/lib/format";
import { mediaSrcSet, resolveMediaUrl } from "@/lib/mediaUrl";
import {
  MEDIA_PURPOSE_LABELS, deleteMedia, listMedia, photoSpaceLine, renameMedia,
  splitDisplayName, type MediaLibraryItem,
} from "./api";
import { isOwnMediaUrl, mediaScopeForPurpose, type UploadPurpose } from "./validate";
import { ProofLink } from "./ProofLink";

/** Plain labels only (Food photo / Logo / Cover / Deal / Payment
 *  proof) — raw purpose words never reach the owner. */
const PURPOSE_LABELS = MEDIA_PURPOSE_LABELS;

function purposeLabel(item: MediaLibraryItem): string {
  return splitDisplayName(
    item.displayName, item.descriptivePurpose ?? item.purpose, item.lockedPrefix)
    .purposeLabel
    ?? PURPOSE_LABELS[item.purpose ?? ""]
    ?? "Old file";
}

/** Legacy = BE isLegacy (purpose null on older API): cleanup-only,
 *  never pickable, in the private library only. */
function isLegacy(item: MediaLibraryItem): boolean {
  return item.isLegacy === true || item.purpose === null;
}

/** Rename is hidden where the BE locks it: payment proofs, and
 *  legacy PDF / proof-like files. Legacy pictures may be renamed. */
function canRename(item: MediaLibraryItem): boolean {
  if (item.purpose === "payment-proof" || !isOwnMediaUrl(item.url)) return false;
  if (!isLegacy(item)) return true;
  const proofLike = item.contentType === "application/pdf"
    || item.url.toLowerCase().endsWith(".pdf")
    || /proof/i.test(item.descriptivePurpose ?? "")
    || /-payment-proof-/i.test(item.displayName);
  return !proofLike;
}

const FORMAT_LABELS: Record<string, string> = {
  "image/jpeg": "JPG",
  "image/png": "PNG",
  "image/webp": "WebP",
  "application/pdf": "PDF",
};

function sizeLabel(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function Thumb({ item }: { item: MediaLibraryItem }) {
  const [broken, setBroken] = useState(false);
  const [srcSetFailed, setSrcSetFailed] = useState(false);
  // Private files are never previewed with a bare <img> (it carries no
  // auth and can only fail/leak shape): icon + authenticated opener.
  if (item.isPrivate || !item.contentType.startsWith("image/") || broken) {
    return (
      <p className="mb-1.5 flex h-[90px] flex-col items-center justify-center gap-1 rounded-control bg-brand-soft/50 px-2 text-center text-muted">
        {broken ? <ImageOff className="h-7 w-7" aria-hidden /> : <FileText className="h-7 w-7" aria-hidden />}
        {broken ? <span className="text-xs">Preview could not be loaded</span> : null}
        {item.purpose === "payment-proof" ? (
          <ProofLink proofUrl={item.url} auth="tenant" label="Open receipt" />
        ) : item.isPrivate || isLegacy(item) ? (
          // Authenticated opener (never a bare link): a legacy file
          // must be identifiable before rename/delete.
          <ProofLink proofUrl={item.url} auth="tenant" label="Open file" />
        ) : null}
      </p>
    );
  }
  return (
    <img
      src={resolveMediaUrl(item.url) ?? undefined}
      srcSet={srcSetFailed ? undefined : mediaSrcSet(item.url)}
      sizes="160px"
      alt=""
      width={160}
      height={120}
      loading="lazy"
      decoding="async"
      onError={() => {
        if (!srcSetFailed && mediaSrcSet(item.url)) setSrcSetFailed(true);
        else setBroken(true);
      }}
      className="mb-1.5 h-[90px] w-full rounded-control object-cover"
    />
  );
}

/**
 * The shop's saved files (centralized media), scoped by surface:
 * a public picker (logo/cover/food) only ever lists public pictures;
 * a proof picker lists private receipts plus legacy unknown-purpose
 * files for cleanup (rename/delete only, never pickable as a proof,
 * and legacy never appears in public) — the BE scope filter is the
 * authority and api.ts re-checks it. Selecting an existing file
 * reuses it (no duplicate upload). Replace / Remove-from-here /
 * Delete-permanently are three different acts with different words:
 * replace and remove never delete the stored file; permanent delete
 * is offered ONLY for files used nowhere, with its consequence, and
 * the server refuses used files too. After delete/rename the list,
 * count, usage and quota are reloaded from the server — no stale
 * indicators — and the parent is told to refresh its quota line.
 */
export function MediaLibrary({
  open,
  onClose,
  purpose,
  currentValue,
  onPick,
  onRemoveFromHere,
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  purpose: UploadPurpose;
  currentValue: string | null;
  onPick: (url: string) => void;
  /** Detach the current file from this place only (file stays saved). */
  onRemoveFromHere?: () => void;
  /** Stored bytes/names changed: parent refreshes its quota line. */
  onChanged?: () => void;
}) {
  const isProof = purpose === "payment-proof";
  const scope = mediaScopeForPurpose(purpose);
  const [items, setItems] = useState<MediaLibraryItem[] | null>(null);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [usage, setUsage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyUrl, setBusyUrl] = useState<string | null>(null);
  const [confirmUrl, setConfirmUrl] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [purposeFilter, setPurposeFilter] = useState("all");
  const [usedFilter, setUsedFilter] = useState<"all" | "used" | "unused">("all");
  const [renameUrl, setRenameUrl] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const reload = useCallback(async (): Promise<boolean> => {
    try {
      const library = await listMedia(scope);
      setItems(library.items);
      setTotalCount(library.totalCount);
      setUsage(photoSpaceLine(library.usageBytes, library.quotaBytes));
      return true;
    } catch {
      return false;
    }
  }, [scope]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setItems(null);
    setError(null);
    setNotice(null);
    setConfirmUrl(null);
    setRenameUrl(null);
    setSearch("");
    setPurposeFilter("all");
    setUsedFilter("all");
    listMedia(scope)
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
  }, [open, scope]);

  const removePermanently = async (item: MediaLibraryItem) => {
    setBusyUrl(item.url);
    setError(null);
    setNotice(null);
    try {
      await deleteMedia(item.url);
      setConfirmUrl(null);
      // Reload list/count/usage/quota from the server; only if that
      // reload itself fails fall back to the local removal + say so.
      if (!(await reload())) {
        setItems((prev) => (prev ?? []).filter((i) => i.url !== item.url));
        setTotalCount((prev) => (prev == null ? prev : Math.max(0, prev - 1)));
        setError("Deleted. The list could not be refreshed just now — close and reopen it to see the latest photo space.");
      } else {
        setNotice(`“${item.displayName}” was deleted permanently and its space freed.`);
      }
    } catch (e) {
      setError(problemMessage(e));
      // A refused/partial delete means our where-used and quota
      // facts may be stale (variant bytes may have freed): refresh.
      await reload();
    } finally {
      // Parent quota refresh on ANY delete outcome, not only success.
      onChanged?.();
      setBusyUrl(null);
    }
  };

  const saveRename = async (item: MediaLibraryItem) => {
    // Proof / legacy-PDF names are locked — rename is not offered.
    if (!canRename(item)) return;
    const { lockedPrefix } = splitDisplayName(
      item.displayName, item.descriptivePurpose ?? item.purpose, item.lockedPrefix);
    const next = `${lockedPrefix}${renameDraft.trim()}`;
    if (!renameDraft.trim()) {
      setError("Please write a name for this file.");
      return;
    }
    setBusyUrl(item.url);
    setError(null);
    setNotice(null);
    try {
      const saved = await renameMedia(item.url, next);
      setRenameUrl(null);
      onChanged?.();
      if (!(await reload())) {
        setItems((prev) =>
          (prev ?? []).map((i) => (i.url === item.url
            ? { ...i, displayName: saved.displayName, lockedPrefix: saved.lockedPrefix }
            : i)));
        setError("Name saved. The list could not be refreshed just now — close and reopen it to see the latest list.");
      } else {
        setNotice(`Name saved as “${saved.displayName}”. Places using this file keep working.`);
      }
    } catch (e) {
      setError(problemMessage(e));
    } finally {
      setBusyUrl(null);
    }
  };

  // Pickable only inside its own scope and purpose family: public
  // pictures for public surfaces, receipts for proof. Legacy
  // unknown-purpose files are cleanup-only, never pickable.
  const pickable = (item: MediaLibraryItem) =>
    isOwnMediaUrl(item.url)
    && !isLegacy(item)
    && item.pickable !== false
    && (isProof
      ? item.purpose === "payment-proof" && item.isPrivate
      : !item.isPrivate
        && (item.purpose === "store-logo" || item.purpose === "store-cover"
          || item.purpose === "menu-item")
        && item.contentType.startsWith("image/"));

  const purposesPresent = useMemo(
    () => [...new Set((items ?? []).map((i) => (isLegacy(i) ? "legacy" : i.purpose ?? "legacy")))],
    [items],
  );
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (items ?? []).filter((item) => {
      if (purposeFilter !== "all"
        && (isLegacy(item) ? "legacy" : item.purpose ?? "legacy") !== purposeFilter) return false;
      const used = item.usedWhere.length > 0;
      if (usedFilter === "used" && !used) return false;
      if (usedFilter === "unused" && used) return false;
      if (!q) return true;
      return [item.displayName, item.fileName, purposeLabel(item), ...item.usedWhere]
        .join(" ").toLowerCase().includes(q);
    });
  }, [items, search, purposeFilter, usedFilter]);

  const filtersActive = search.trim() !== "" || purposeFilter !== "all" || usedFilter !== "all";

  return (
    <Dialog open={open} onClose={onClose} title={isProof ? "Your saved receipts" : "Your saved photos"} wide>
      <p className="mb-1 text-sm text-muted">
        {isProof
          ? "Private receipts only — shop pictures never appear here. Use a receipt again, or delete receipts that are not used anywhere to free space. Old files from before saved receipts also appear here so you can open them to check what they are, then rename or delete them; they cannot be used as payment proof."
          : "Public shop pictures only — payment receipts and old private files never appear here. Use a photo again instead of uploading a copy, or delete photos that are not used anywhere to free space."}
      </p>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {usage ? <p className="text-sm font-medium text-ink">{usage}</p> : null}
        {items !== null ? (
          <p className="text-sm text-muted" role="status">
            Showing {visible.length} of {items.length} loaded
            {filtersActive ? " matching your search and filters" : ""}
            {totalCount !== null && totalCount > items.length
              ? ` — ${totalCount} saved in total; search and filters check the loaded ones`
              : ""}
          </p>
        ) : null}
        <Button
          type="button"
          size="compact"
          variant="ghost"
          disabled={busyUrl !== null}
          onClick={() => {
            setError(null);
            void reload().then((ok) => {
              if (!ok) setError("Your saved files could not be refreshed just now. Please try again in a moment.");
            });
          }}
        >
          Refresh list
        </Button>
      </div>

      {items !== null && items.length > 0 ? (
        <div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div>
            <label htmlFor="media-library-search" className="mb-1 block text-sm font-semibold text-ink">
              Search by name
            </label>
            <Input
              id="media-library-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isProof ? "Receipt name" : "Photo name, like burger"}
            />
          </div>
          <div>
            <label htmlFor="media-library-purpose" className="mb-1 block text-sm font-semibold text-ink">
              Kind
            </label>
            <Select
              id="media-library-purpose"
              value={purposeFilter}
              onChange={(e) => setPurposeFilter(e.target.value)}
            >
              <option value="all">All kinds</option>
              {purposesPresent.map((p) => (
                <option key={p} value={p}>
                  {p === "legacy" ? "Old file" : PURPOSE_LABELS[p] ?? "Old file"}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label htmlFor="media-library-used" className="mb-1 block text-sm font-semibold text-ink">
              Use
            </label>
            <Select
              id="media-library-used"
              value={usedFilter}
              onChange={(e) => setUsedFilter(e.target.value as typeof usedFilter)}
            >
              <option value="all">Used and not used</option>
              <option value="used">Used somewhere</option>
              <option value="unused">Not used anywhere</option>
            </Select>
          </div>
        </div>
      ) : null}

      {notice ? (
        <p role="status" className="mb-3 text-sm font-medium text-brand-deep">{notice}</p>
      ) : null}
      {error ? (
        <p role="alert" className="mb-3 text-sm font-medium text-danger">{error}</p>
      ) : null}
      {items === null && !error ? (
        <p className="text-sm text-muted" role="status">Loading your saved {isProof ? "receipts" : "photos"}…</p>
      ) : items !== null && items.length === 0 ? (
        <p className="text-sm text-muted">
          No saved {isProof ? "receipts" : "photos"} yet. Upload one and it will appear here.
        </p>
      ) : visible.length === 0 ? (
        <div>
          <p className="mb-2 text-sm text-muted">Nothing matches that search. Try a shorter name, or clear the filters.</p>
          <Button
            type="button"
            size="compact"
            variant="outline"
            onClick={() => { setSearch(""); setPurposeFilter("all"); setUsedFilter("all"); }}
          >
            Clear search and filters
          </Button>
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 lg:grid-cols-3">
          {visible.map((item) => {
            const used = item.usedWhere.length > 0;
            const isCurrent = item.url === currentValue;
            const { lockedPrefix, editable, purposeLabel: splitLabel } = splitDisplayName(
              item.displayName, item.descriptivePurpose ?? item.purpose, item.lockedPrefix);
            const label = splitLabel ?? PURPOSE_LABELS[item.purpose ?? ""] ?? "Old file";
            const isProofItem = item.purpose === "payment-proof";
            const legacy = isLegacy(item);
            const renaming = renameUrl === item.url && canRename(item);
            return (
              <li key={item.url} className="rounded-control border border-line p-2">
                <Thumb item={item} />
                <p className="break-all text-sm font-semibold text-ink">{item.displayName}</p>
                <p className="text-sm text-muted">
                  {label}
                  {" · "}{item.isPrivate ? "Private" : "Public"}
                  {" · "}{FORMAT_LABELS[item.contentType] ?? item.contentType}
                  {" · "}{sizeLabel(item.sizeBytes)}
                  {item.width && item.height ? ` · ${item.width} × ${item.height}` : ""}
                </p>
                <p className="text-sm text-muted">
                  {item.uploadedAtUtc
                    ? `Uploaded ${formatDate(item.uploadedAtUtc)}`
                    : "Upload date not known"}
                </p>
                <p className="mb-1.5 text-sm text-muted">
                  {used ? `Used: ${item.usedWhere.join(", ")}` : "Not used anywhere"}
                  {isCurrent ? " · In use here" : ""}
                </p>

                {renaming ? (
                  <div className="mb-2">
                    {lockedPrefix ? (
                      <p className="mb-1 flex flex-wrap items-center gap-1.5 text-sm text-muted">
                        <span className="break-all rounded-control bg-brand-soft/60 px-1.5 py-0.5 font-semibold text-ink">
                          {lockedPrefix}
                        </span>
                        <span>{label} — this start is locked and cannot be changed.</span>
                      </p>
                    ) : null}
                    <label htmlFor={`rename-${item.fileName}`} className="mb-1 block text-sm font-semibold text-ink">
                      {lockedPrefix ? "Descriptive name (after the locked start)" : "New name"}
                    </label>
                    <Input
                      id={`rename-${item.fileName}`}
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      disabled={busyUrl !== null}
                    />
                    <span className="mt-1.5 flex flex-wrap gap-1.5">
                      <Button
                        type="button"
                        size="compact"
                        disabled={busyUrl !== null || !renameDraft.trim()}
                        onClick={() => void saveRename(item)}
                      >
                        {busyUrl === item.url ? "Saving name…" : "Save name"}
                      </Button>
                      <Button
                        type="button"
                        size="compact"
                        variant="ghost"
                        disabled={busyUrl !== null}
                        onClick={() => setRenameUrl(null)}
                      >
                        Cancel
                      </Button>
                    </span>
                    <p className="mt-1 text-sm text-muted">
                      Only the name changes. Places using this file keep working.
                    </p>
                  </div>
                ) : null}

                <span className="flex flex-wrap gap-1.5">
                  {pickable(item) ? (
                    <Button
                      type="button"
                      size="compact"
                      variant={isCurrent ? "ghost" : "outline"}
                      disabled={isCurrent || busyUrl !== null}
                      onClick={() => { onPick(item.url); onClose(); }}
                    >
                      {isCurrent ? (
                        <><Check className="h-4 w-4" aria-hidden /> In use here</>
                      ) : currentValue ? (
                        isProof ? "Replace with this receipt" : "Replace with this photo"
                      ) : isProof ? "Use this receipt" : "Use this photo"}
                    </Button>
                  ) : null}
                  {isCurrent && onRemoveFromHere ? (
                    <Button
                      type="button"
                      size="compact"
                      variant="ghost"
                      disabled={busyUrl !== null}
                      onClick={() => {
                        onRemoveFromHere();
                        setNotice("Removed from here only. The saved file stays in this list and can be used again.");
                      }}
                    >
                      Remove from here
                    </Button>
                  ) : null}
                  {!renaming && canRename(item) ? (
                    <Button
                      type="button"
                      size="compact"
                      variant="ghost"
                      disabled={busyUrl !== null}
                      onClick={() => {
                        setRenameUrl(item.url);
                        setRenameDraft(editable);
                        setConfirmUrl(null);
                      }}
                    >
                      <Pencil className="h-4 w-4" aria-hidden /> Rename
                    </Button>
                  ) : null}
                  {!used && !isCurrent ? (
                    confirmUrl === item.url ? (
                      <>
                        <Button
                          type="button"
                          size="compact"
                          disabled={busyUrl !== null}
                          onClick={() => void removePermanently(item)}
                        >
                          {busyUrl === item.url ? "Deleting…" : "Yes, delete permanently"}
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
                        onClick={() => { setConfirmUrl(item.url); setRenameUrl(null); }}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden /> Delete permanently
                      </Button>
                    )
                  ) : null}
                </span>
                {confirmUrl === item.url ? (
                  <p className="mt-1 text-sm font-medium text-danger" role="alert">
                    Delete permanently? This frees {sizeLabel(item.sizeBytes)} and cannot be
                    undone. It is not used anywhere, so no place will lose its{" "}
                    {isProofItem ? "receipt" : item.purpose === null ? "file" : "photo"}.
                  </p>
                ) : null}
                {used && !isCurrent ? (
                  <p className="mt-1 text-sm text-muted">
                    To delete it permanently, first remove it from where it is used.
                  </p>
                ) : null}
                {isProofItem ? (
                  <p className="mt-1 text-sm text-muted">
                    Payment proof name is automatic and cannot be changed.
                  </p>
                ) : null}
                {legacy ? (
                  <p className="mt-1 text-sm text-muted">
                    Old file from before saved receipts. It cannot be used as payment
                    proof. Open it to check what it is
                    {canRename(item)
                      ? " — rename it, or delete it permanently if you do not need it."
                      : "; its name cannot be changed. Delete it permanently if you do not need it."}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {filtersActive && visible.length > 0 ? (
        <p className="mt-2 text-sm text-muted">Search and filters only change this list — nothing is deleted.</p>
      ) : null}
    </Dialog>
  );
}
