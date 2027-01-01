import { useEffect, useRef, useState } from "react";
import { Camera, Check, FileText, ImageOff, Images, Link2, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { HelpPopover, problemMessage } from "@/components/shared";
import { getMediaUsage, importMediaFromUrl, photoSpaceLine, refreshMediaUsage, uploadMedia, type MediaDescriptiveContext, type UploadResult } from "./api";
import { MAX_UPLOAD_BYTES, acceptAttribute, isHeicFile, isImageUpload, isOwnMediaUrl, validateImportUrl, validateUploadFile, type UploadPurpose } from "./validate";
import { MediaLibrary } from "./MediaLibrary";
import { ProofLink } from "./ProofLink";
import { mediaSrcSet, resolveMediaUrl } from "@/lib/mediaUrl";

/** Downscale big phone photos before upload (G-14): owners on slow
 *  uplinks should not send a 5 MB original for a menu thumbnail. Falls
 *  back to the original file on any failure; proofs (documents) are
 *  never touched. */
async function downscaleImage(file: File, purpose: UploadPurpose): Promise<File> {
  // Q-15a (L10-05): dimension decides, not bytes — a 590 KB 4000px
  // photo previously shipped as-is to a 360px thumbnail. The server
  // also generates 320/640/1200 WebP variants at upload.
  // HEIC (iPhone) always converts, even when small: the server stores
  // JPG/PNG/WebP only. createImageBitmap decodes HEIC where the
  // browser supports it (Apple devices); elsewhere pick() refuses
  // with plain words instead of uploading bytes the server rejects.
  if (purpose === "payment-proof") return file;
  if (!file.type.startsWith("image/") && !isHeicFile(file)) return file;
  try {
    const bitmap = await createImageBitmap(file);
    try {
      const max = 1600;
      if (!isHeicFile(file) && file.size <= MAX_UPLOAD_BYTES
        && Math.max(bitmap.width, bitmap.height) <= max) return file;
      // Never upscale: an oversize-but-small-dimension photo (a noisy
      // 800px PNG over 5 MB) shrinks by re-encode/quality, not by
      // growing the canvas. If the first encode is still over the
      // ceiling, step width/quality down before giving up.
      for (const [cap, quality] of [[1600, 0.85], [1200, 0.8], [800, 0.72]] as const) {
        const scale = Math.min(1, cap / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) return file;
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        // WebP where the browser encodes it; JPEG fallback otherwise
        // (an unsupported type silently yields PNG, so check blob.type).
        const webp = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/webp", quality));
        const prepared = webp && webp.type === "image/webp"
          ? new File([webp], file.name.replace(/\.[^.]+$/, ".webp"), { type: "image/webp" })
          : await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", quality))
              .then((blob) => blob
                ? new File([blob], file.name.replace(/\.[^.]+$/, ".jpg"), { type: "image/jpeg" })
                : null);
        if (!prepared) return file;
        if (prepared.size <= MAX_UPLOAD_BYTES || cap === 800) return prepared;
      }
      return file;
    } finally {
      bitmap.close();
    }
  } catch {
    return file;
  }
}

/**
 * Pick a picture (or payment-proof PDF) — food-editor Concept A photo
 * section (owner approved 2026-12-30): a clear preview area, then two
 * equal sources, Upload photo | Image link. A link is NOT hotlinked:
 * "Use this image" asks the server to copy the picture into this
 * shop's own storage (SSRF-checked fetch) and only the copied
 * /media/files/… address is saved; a link that cannot be copied is
 * refused in plain words and nothing is saved. Switching sources
 * keeps each side's work. Removing/replacing NEVER deletes the
 * uploaded file (M1, see below).
 *
 * Tenant-workspace only: never import from the storefront bundle.
 */
export function ImageUpload({
  id,
  purpose,
  value,
  onChange,
  disabled,
  onUploadingChange,
  onPendingLinkChange,
  previewClassName,
  collapsible,
  descriptiveName,
  entityKind,
  entityId,
  showPhotoSpace = true,
}: {
  id: string;
  purpose: UploadPurpose;
  value: string | null;
  onChange: (url: string | null, meta?: UploadResult) => void;
  disabled?: boolean;
  onUploadingChange?: (uploading: boolean) => void;
  /** A pasted image link typed but not yet applied with "Use this
   *  image" is not part of the form value — saving then would save
   *  the old photo while looking successful. Lets the form block
   *  save until the link is used or cleared. */
  onPendingLinkChange?: (pending: boolean) => void;
  previewClassName?: string;
  collapsible?: boolean;
  /** Descriptive context for the stored file's display name: the
   *  food/deal name or "Shop logo"/cover wording, plus the saved
   *  entity when there is one. Logo/cover import by link too — the
   *  server copies the picture, so no external link is ever saved.
   *  Payment proof stays upload-only (no link source). */
  descriptiveName?: string;
  entityKind?: MediaDescriptiveContext["entityKind"];
  entityId?: string;
  /** The photo-space line shows once per surface: a page with logo +
   *  cover widgets passes false on all but the first. */
  showPhotoSpace?: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [linkDraft, setLinkDraft] = useState("");
  const [source, setSource] = useState<"upload" | "link">("upload");
  const [imgBroken, setImgBroken] = useState(false);
  const [srcSetFailed, setSrcSetFailed] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [photoSpace, setPhotoSpace] = useState<string | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [lastMeta, setLastMeta] = useState<UploadResult | null>(null);
  const [retryAction, setRetryAction] = useState<
    { kind: "file"; file: File } | { kind: "link"; url: string } | null
  >(null);
  // Synchronous busy guard: state alone lets a fast double-tap start
  // two uploads before the re-render disables the buttons.
  const busyRef = useRef(false);
  const isProof = purpose === "payment-proof";
  const showLinkSource = !isProof;
  const context: MediaDescriptiveContext = {
    ...(descriptiveName?.trim() ? { descriptiveName: descriptiveName.trim() } : {}),
    ...(entityKind && entityId ? { entityKind, entityId } : {}),
  };
  // Removing/replacing NEVER deletes the uploaded file (M1): this
  // component cannot know whether the parent form has since saved the
  // value, and the backend has no reference count — deleting here
  // could break a saved logo/photo/proof if the form is abandoned.
  useEffect(() => {
    setImgBroken(false);
    setSrcSetFailed(false);
  }, [value]);
  useEffect(() => {
    onUploadingChange?.(busy);
  }, [busy, onUploadingChange]);
  // A typed-but-not-applied link blocks save whichever source tab is
  // showing: switching to Upload must not quietly drop the guard and
  // save the old photo while the pasted link looks applied.
  const pendingLink = showLinkSource && linkDraft.trim() !== "";
  useEffect(() => {
    onPendingLinkChange?.(pendingLink);
  }, [pendingLink, onPendingLinkChange]);
  useEffect(() => {
    if (!showPhotoSpace) return;
    let live = true;
    getMediaUsage()
      .then((u) => { if (live) setPhotoSpace((prev) => prev ?? photoSpaceLine(u.usageBytes, u.quotaBytes)); })
      .catch(() => { /* line stays absent */ });
    return () => { live = false; };
  }, [showPhotoSpace]);

  const refreshPhotoSpace = () => {
    // Always refresh the shared cache (a sibling widget may show the
    // line); only this widget's line is conditional.
    refreshMediaUsage()
      .then((u) => {
        if (showPhotoSpace) setPhotoSpace(photoSpaceLine(u.usageBytes, u.quotaBytes));
      })
      .catch(() => { /* keep the line we have */ });
  };

  /** Failure wording that always says what happened to the current
   *  picture: a failed replace/import keeps the old reference. */
  const failureMessage = (e: unknown): string => {
    const code = (e as { code?: unknown })?.code;
    const kept = value
      ? isProof
        ? " Your current file is still attached."
        : " Your current photo is still in use."
      : isProof
        ? " No file was added."
        : " No photo was added.";
    if (code === "network.timeout")
      return `Sending took too long and was stopped.${kept} Check your connection, then try again.`;
    if (typeof code === "string" && code.startsWith("network."))
      return `Sending was interrupted.${kept} Check your connection, then try again.`;
    return `${problemMessage(e)}${kept}`;
  };

  const afterStored = (result: UploadResult) => {
    setLastMeta(result);
    setRetryAction(null);
    if (result.usageBytes != null && result.quotaBytes != null)
      setPhotoSpace(photoSpaceLine(result.usageBytes, result.quotaBytes));
    else refreshPhotoSpace();
    onChange(result.url, result);
  };

  const pick = async (file: File | undefined) => {
    // Clear the input FIRST, whatever happens next: the same file must
    // be reselectable after a validation refusal (a browser fires no
    // change event when the identical file is chosen again).
    if (fileRef.current) fileRef.current.value = "";
    if (!file || busyRef.current || disabled) return;
    setError(null);
    setRetryAction(null);
    // Downscale FIRST: a big phone photo is shrunk in the browser, so
    // the 5 MB ceiling applies to what is sent, not to the original.
    const problem = validateUploadFile(file, purpose, { downscaleFirst: true });
    if (problem) {
      setError(problem);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setProgress(null);
    try {
      const prepared = await downscaleImage(file, purpose);
      if (isHeicFile(prepared)) {
        setError("This iPhone photo (HEIC) could not be prepared on this device. Please choose a JPG or PNG copy of it, or open it on your iPhone and upload from there.");
        return;
      }
      if (prepared.size > MAX_UPLOAD_BYTES) {
        setError("That photo is still too big after shrinking it. Please choose a smaller photo (under 5 MB).");
        return;
      }
      const result = await uploadMedia(prepared, purpose, context, (fraction) =>
        setProgress(fraction),
      );
      setLinkDraft("");
      afterStored(result);
    } catch (e) {
      setError(failureMessage(e));
      setRetryAction({ kind: "file", file });
    } finally {
      busyRef.current = false;
      setBusy(false);
      setProgress(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const applyLink = async (raw?: string) => {
    const draft = (raw ?? linkDraft).trim();
    if (!draft || busyRef.current || disabled) return;
    const problem = validateImportUrl(draft, purpose);
    if (problem) {
      setError(problem);
      return;
    }
    if (draft.startsWith("/media/")) {
      // Our own stored picture pasted back: reuse it as-is (no copy
      // loop through import-url), but only in the exact stored shape
      // and never as a no-op "change" to the picture already in use.
      if (!isOwnMediaUrl(draft)) {
        setError("That is not a complete picture address from your shop. Please choose the picture from your saved photos instead.");
        return;
      }
      if (draft === value) {
        setError("That is the picture already in use here.");
        return;
      }
      setError(null);
      setLinkDraft("");
      onChange(draft);
      return;
    }
    setError(null);
    setRetryAction(null);
    busyRef.current = true;
    setBusy(true);
    try {
      const result = await importMediaFromUrl(draft, purpose, context);
      setLinkDraft("");
      afterStored(result);
    } catch (e) {
      // Failed import keeps the previous picture and the typed link,
      // so the owner can fix it or try again — nothing half-saved.
      setError(failureMessage(e));
      setRetryAction({ kind: "link", url: draft });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const removeFromHere = () => {
    // Remove clears ONLY this reference; the stored file stays in
    // saved photos/receipts and can be used again or deleted there.
    setError(null);
    setRetryAction(null);
    setLastMeta(null);
    onChange(null);
  };

  const looksLikeWebAddress = !!value && /^https?:\/\//i.test(value);
  const isOwnCopy = !!value && value.startsWith("/media/");
  const isImage = !isProof && !imgBroken && (isImageUpload(null, value) || looksLikeWebAddress);

  if (collapsible && !value && !expanded && !disabled) {
    return (
      <Button type="button" size="compact" variant="outline" onClick={() => setExpanded(true)} aria-expanded={false}>
        <Camera className="h-4 w-4" aria-hidden /> Add photo
      </Button>
    );
  }

  const sourceCard = (kind: "upload" | "link", label: string, Icon: typeof Upload) => (
    <label
      key={kind}
      className={`relative flex min-h-touch cursor-pointer items-center justify-center gap-1.5 rounded-control border px-2 py-2 text-sm font-semibold transition ${
        source === kind
          ? "border-brand bg-brand-soft text-brand-deep"
          : "border-line bg-surface text-ink"
      } ${disabled ? "cursor-not-allowed opacity-50" : ""}`}
    >
      <input
        type="radio"
        name={`${id}-photo-source`}
        value={kind}
        checked={source === kind}
        disabled={disabled}
        onChange={() => setSource(kind)}
        className="peer sr-only"
      />
      <Icon className="h-4 w-4 shrink-0" aria-hidden />
      <span className="min-w-0 text-center leading-tight">{label}</span>
      {source === kind ? (
        <span className="absolute end-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-brand text-white">
          <Check className="h-3 w-3" aria-hidden />
        </span>
      ) : null}
      <span className="pointer-events-none absolute inset-0 rounded-control peer-focus-visible:ring-2 peer-focus-visible:ring-brand" aria-hidden />
    </label>
  );

  return (
    <div>
      {/* Preview area: what customers will see, or plainly nothing yet. */}
      <div className="mb-2">
        {value && isImage ? (
          <span className="relative block w-full max-w-full sm:w-[148px]">
            <img
              src={resolveMediaUrl(value) ?? undefined}
              srcSet={srcSetFailed ? undefined : mediaSrcSet(value)}
              sizes="148px"
              alt=""
              width={148}
              height={118}
              loading="lazy"
              decoding="async"
              onError={() => {
                // A variant candidate failing must not declare the
                // picture broken when the original itself serves:
                // retry once with the plain original src.
                if (!srcSetFailed && mediaSrcSet(value)) setSrcSetFailed(true);
                else setImgBroken(true);
              }}
              className={previewClassName ?? "h-[122px] w-full rounded-control object-cover sm:h-[118px] sm:w-[148px]"}
            />
            <span className="absolute start-1.5 top-1.5 rounded-control bg-brand px-1.5 py-0.5 text-xs font-bold text-white">
              {isOwnCopy ? "Photo ready" : "Linked picture"}
            </span>
          </span>
        ) : value && !isProof ? (
          <p className="flex h-[122px] w-full flex-col items-center justify-center gap-1 rounded-control border border-dashed border-line bg-brand-soft/40 px-3 text-center text-sm text-muted sm:h-[118px] sm:w-[148px]" role="alert">
            <ImageOff className="h-6 w-6" aria-hidden />
            <span className="font-semibold text-danger">This picture could not be loaded.</span>
            <span>Customers will not see it. Choose a photo or use a working image link.</span>
          </p>
        ) : value ? (
          <p className="flex flex-wrap items-center gap-2 rounded-control bg-brand-soft/60 px-3 py-2 text-sm">
            <FileText className="h-5 w-5 shrink-0 text-brand" aria-hidden />
            <span className="break-all">{lastMeta?.url === value && lastMeta.displayName ? lastMeta.displayName : "File added"}</span>
            <ProofLink proofUrl={value} auth="tenant" label="Open receipt" />
          </p>
        ) : (
          <p className="flex h-[122px] w-full flex-col items-center justify-center gap-1 rounded-control border border-dashed border-line bg-brand-soft/40 px-3 text-center text-sm text-muted sm:h-[118px] sm:w-[148px]">
            <Camera className="h-6 w-6" aria-hidden />
            <span className="font-semibold text-ink">No photo yet</span>
            <span>Customers see this area</span>
          </p>
        )}
        {value && lastMeta?.url === value && (lastMeta.displayName || (lastMeta.width && lastMeta.height)) ? (
          <p className="mt-1 break-all text-sm text-muted">
            {lastMeta.displayName ?? ""}
            {lastMeta.width && lastMeta.height ? ` · ${lastMeta.width} × ${lastMeta.height}` : ""}
          </p>
        ) : null}
        {value && looksLikeWebAddress && showLinkSource ? (
          <p className="mt-1.5 text-sm text-muted">
            This picture is linked from another website.{" "}
            <button
              type="button"
              className="min-h-touch font-semibold text-brand underline lg:min-h-0"
              disabled={disabled || busy}
              onClick={() => void applyLink(value)}
            >
              {busy ? "Copying…" : "Copy it into my shop"}
            </button>{" "}
            so customers still see it if that website removes it.
          </p>
        ) : null}
      </div>

      <p className="mb-2">
        <Button
          type="button"
          size="compact"
          variant="outline"
          disabled={disabled || busy}
          onClick={() => setLibraryOpen(true)}
        >
          <Images className="h-4 w-4" aria-hidden /> {isProof ? "Saved receipts" : "Use a saved photo"}
        </Button>
      </p>
      <MediaLibrary
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        purpose={purpose}
        currentValue={value}
        onPick={(url) => { setError(null); setRetryAction(null); setLastMeta(null); setLinkDraft(""); onChange(url); }}
        onRemoveFromHere={value && !disabled ? removeFromHere : undefined}
        onChanged={refreshPhotoSpace}
      />

      <input
        ref={fileRef}
        id={id}
        type="file"
        accept={acceptAttribute(purpose)}
        className="sr-only"
        disabled={disabled || busy}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          void pick(file);
        }}
      />

      {showLinkSource ? (
        <fieldset className="mb-2">
          <legend className="mb-1 flex items-center gap-1 text-sm font-semibold text-ink">
            Photo source
            <HelpPopover
              label="Photo source"
              text="Upload a photo from your phone, or paste an image link and we copy the picture into your shop. JPG, PNG or WebP, up to 5 MB."
            />
          </legend>
          <div className="grid grid-cols-2 gap-2">
            {sourceCard("upload", "Upload photo", Upload)}
            {sourceCard("link", "Image link", Link2)}
          </div>
        </fieldset>
      ) : null}

      {!showLinkSource || source === "upload" ? (
        <div
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            void pick(e.dataTransfer.files?.[0]);
          }}
          className={`rounded-control border border-dashed px-3 py-2.5 text-center ${
            dragOver ? "border-brand bg-brand-soft/60" : "border-line"
          }`}
        >
          <p className="mb-1.5 hidden text-sm text-muted sm:block">
            {isProof ? "Choose the receipt file" : "Drag & drop a photo here, or"}
          </p>
          <span className="flex flex-wrap items-center justify-center gap-1.5">
            <Button
              type="button"
              size="compact"
              variant="outline"
              disabled={disabled || busy}
              onClick={() => fileRef.current?.click()}
            >
              <Camera className="h-5 w-5" aria-hidden />
              {busy ? "Sending…" : value ? (isProof ? "Replace file" : "Replace photo") : isProof ? "Choose the receipt file" : "Choose photo"}
            </Button>
            {value && !disabled ? (
              <Button
                type="button"
                size="compact"
                variant="ghost"
                disabled={busy}
                onClick={removeFromHere}
              >
                <Trash2 className="h-5 w-5" aria-hidden /> Remove from here
              </Button>
            ) : null}
          </span>
        </div>
      ) : (
        <div>
          <label htmlFor={`${id}-url`} className="mb-1 block text-sm font-semibold text-ink">
            Paste image link
          </label>
          <div className="flex flex-wrap gap-2">
            <Input
              id={`${id}-url`}
              type="url"
              inputMode="url"
              placeholder="https://…"
              value={linkDraft}
              disabled={disabled || busy}
              onChange={(e) => setLinkDraft(e.target.value)}
              className="min-w-0 flex-1 basis-48"
              aria-describedby={`${id}-url-note`}
            />
            <Button
              type="button"
              variant="outline"
              disabled={disabled || busy || !linkDraft.trim()}
              onClick={() => void applyLink()}
            >
              {busy ? "Checking link…" : "Use this image"}
            </Button>
            {value && !disabled ? (
              <Button
                type="button"
                size="compact"
                variant="ghost"
                disabled={busy}
                onClick={removeFromHere}
              >
                <Trash2 className="h-5 w-5" aria-hidden /> Remove from here
              </Button>
            ) : null}
          </div>
          <p id={`${id}-url-note`} className="mt-1 text-sm text-muted">
            We check the link and copy the picture into your shop — customers never depend on the
            other website. The link must open the picture itself (JPG, PNG or WebP, up to 5 MB).
          </p>
        </div>
      )}

      {value ? (
        <p className="mt-1.5 text-sm text-muted">
          {isProof
            ? "Replace attaches a different receipt; the old file stays in your saved receipts. Remove from here only detaches it — the file is not deleted."
            : "Replace uses a new photo here; the old photo stays in your saved photos. Remove from here only takes it off this place — the saved file is not deleted."}
        </p>
      ) : null}
      {busy ? (
        <div className="mt-2" role="status" aria-live="polite">
          <p className="text-sm font-medium text-ink">
            {progress != null
              ? `Sending… ${Math.min(100, Math.round(progress * 100))}%`
              : showLinkSource && source === "link"
                ? "Checking the link and copying the picture into your shop…"
                : "Sending… please wait."}
          </p>
          {progress != null ? (
            <div
              className="mt-1 h-2 overflow-hidden rounded-control bg-brand-soft"
              role="progressbar"
              aria-label="Sending progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.min(100, Math.round(progress * 100))}
            >
              <div
                className="h-full bg-brand transition-[width]"
                style={{ width: `${Math.min(100, Math.round(progress * 100))}%` }}
              />
            </div>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-sm font-medium text-danger">
          <span>{error}</span>
          {retryAction && !disabled ? (
            <Button
              type="button"
              size="compact"
              variant="outline"
              disabled={busy}
              onClick={() =>
                retryAction.kind === "file"
                  ? void pick(retryAction.file)
                  : void applyLink(retryAction.url)
              }
            >
              Try again
            </Button>
          ) : null}
        </p>
      ) : null}
      <p className="mt-1 flex items-center gap-1 text-sm text-muted">
        {isProof ? "JPG, PNG, WebP or PDF, up to 5 MB." : "JPG, PNG, WebP or iPhone (HEIC) picture. Big photos are shrunk before sending."}
        {showPhotoSpace && photoSpace ? ` ${photoSpace}` : ""}
      </p>
    </div>
  );
}
