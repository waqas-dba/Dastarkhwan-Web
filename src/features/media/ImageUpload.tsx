import { useEffect, useRef, useState } from "react";
import { Camera, FileText, Link2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { problemMessage } from "@/components/shared";
import { getMediaUsage, photoSpaceLine, uploadMedia, type UploadResult } from "./api";
import { acceptAttribute, isImageUpload, validatePastedUrl, validateUploadFile, type UploadPurpose } from "./validate";
import { ProofLink } from "./ProofLink";
import { resolveMediaUrl } from "@/lib/mediaUrl";

/** Downscale big phone photos before upload (G-14): owners on slow
 *  uplinks should not send a 5 MB original for a menu thumbnail. Falls
 *  back to the original file on any failure; proofs (documents) are
 *  never touched. */
async function downscaleImage(file: File, purpose: UploadPurpose): Promise<File> {
  // Q-15a (L10-05): dimension decides, not bytes — a 590 KB 4000px
  // photo previously shipped as-is to a 360px thumbnail. The server
  // also generates 320/640/1200 WebP variants at upload.
  if (purpose === "payment-proof" || !file.type.startsWith("image/")) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const max = 1600;
    if (Math.max(bitmap.width, bitmap.height) <= max) return file;
    const scale = max / Math.max(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    // WebP where the browser encodes it; JPEG fallback otherwise
    // (an unsupported type silently yields PNG, so check blob.type).
    const webp = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/webp", 0.85));
    if (webp && webp.type === "image/webp")
      return new File([webp], file.name.replace(/\.[^.]+$/, ".webp"), { type: "image/webp" });
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.85));
    return blob ? new File([blob], file.name.replace(/\.[^.]+$/, ".jpg"), { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

/**
 * Pick a picture (or payment-proof PDF) from the phone or computer, with a
 * preview and remove/replace. The file is checked on the phone first — wrong
 * kind or too big gets a plain-words message and is never sent. Pasting a web
 * link stays available under "or paste a link instead" for anyone who
 * already hosts their pictures somewhere.
 *
 * Tenant-workspace only: this component must never be imported from the
 * storefront bundle (it would break the storefront size budget).
 */
export function ImageUpload({
  id,
  purpose,
  value,
  onChange,
  disabled,
  onUploadingChange,
  previewClassName,
  collapsible,
  hidePasteLink,
}: {
  id: string;
  purpose: UploadPurpose;
  value: string | null;
  onChange: (url: string | null, meta?: UploadResult) => void;
  disabled?: boolean;
  /** Lets a form block submit while an upload is still in flight, so it
   *  cannot send without the receipt the user just picked. */
  onUploadingChange?: (uploading: boolean) => void;
  /** Tailwind sizing for the preview picture (logo square, cover wide…). */
  previewClassName?: string;
  /** Menu forms: empty photo hides behind one "Add photo" button. */
  collapsible?: boolean;
  /** Shop logo/cover: the backend only accepts the shop's own
   *  uploads there (a pasted link is refused), so offering the paste
   *  box would be a dead end — hide it. A legacy external picture
   *  already saved still previews and can be removed/replaced. */
  hidePasteLink?: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showLink, setShowLink] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [linkDraft, setLinkDraft] = useState<string | null>(null);
  const [imgBroken, setImgBroken] = useState(false);
  const [photoSpace, setPhotoSpace] = useState<string | null>(null);
  // Removing/replacing NEVER deletes the uploaded file (M1): this
  // component cannot know whether the parent form has since saved the
  // value, and the backend has no reference count — deleting here could
  // break a saved logo/photo/proof if the form is then abandoned. An
  // unreferenced upload left behind is harmless; a broken saved image
  // is not.
  useEffect(() => {
    setImgBroken(false);
  }, [value]);
  useEffect(() => {
    onUploadingChange?.(busy);
  }, [busy, onUploadingChange]);
  // MVP-03: photo space is visible BEFORE an upload hits the quota.
  // Best-effort only — if usage cannot be read (or this role may not
  // read it) the line stays absent and an over-quota upload still
  // refuses with the plain server message; nothing is guessed.
  useEffect(() => {
    let live = true;
    getMediaUsage()
      .then((u) => { if (live) setPhotoSpace((prev) => prev ?? photoSpaceLine(u.usageBytes, u.quotaBytes)); })
      .catch(() => { /* line stays absent */ });
    return () => { live = false; };
  }, []);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    const problem = validateUploadFile(file, purpose);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    try {
      const result = await uploadMedia(await downscaleImage(file, purpose), purpose);
      setFileName(result.fileName);
      // MVP-03: show photo-space usage after each upload.
      setPhotoSpace(photoSpaceLine(result.usageBytes, result.quotaBytes));
      onChange(result.url, result);
    } catch (e) {
      setError(problemMessage(e));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  // A pasted web address may serve a picture without a file extension;
  // try to show it and fall back gracefully if it is not a picture.
  const looksLikeWebAddress = !!value && /^https?:\/\//i.test(value);
  const isProof = purpose === "payment-proof";
  // Proof media requires auth: never a bare <img src> to the proof URL
  // (no token rides along, so it can only 404). Proofs preview as a
  // file chip + auth-blob opener instead.
  const isImage = !isProof && !imgBroken && (isImageUpload(null, value) || looksLikeWebAddress);

  if (collapsible && !value && !expanded && !disabled) {
    return (
      <Button type="button" size="compact" variant="outline" onClick={() => setExpanded(true)} aria-expanded={false}>
        <Camera className="h-4 w-4" aria-hidden /> Add photo
      </Button>
    );
  }
  return (
    <div>
      {value ? (
        <div className="mb-2">
          {isImage ? (
            <img
              src={resolveMediaUrl(value) ?? undefined}
              alt=""
              width={96}
              height={96}
              loading="lazy"
              decoding="async"
              onError={() => setImgBroken(true)}
              className={previewClassName ?? "h-16 w-16 rounded-control object-cover"}
            />
          ) : (
            <p className="flex flex-wrap items-center gap-2 rounded-control bg-brand-soft/60 px-3 py-2 text-sm">
              <FileText className="h-5 w-5 shrink-0 text-brand" aria-hidden />
              <span className="break-all">{fileName ?? "File added"}</span>
              {isProof && value ? (
                <ProofLink proofUrl={value} auth="tenant" label="Open receipt" />
              ) : null}
            </p>
          )}
          {imgBroken && !isProof ? (
            <p role="alert" className="mt-2 text-sm font-medium text-danger">
              This picture could not be loaded, so customers will not see it. Check the link opens the
              picture itself (not a web page), starts with https://, and is not blocked by the other
              website — or choose the picture from your phone instead.
            </p>
          ) : null}
        </div>
      ) : null}

      <input
        ref={fileRef}
        id={id}
        type="file"
        accept={acceptAttribute(purpose)}
        className="sr-only"
        disabled={disabled || busy}
        onChange={(e) => void pick(e.target.files?.[0])}
      />
      <div className="flex flex-wrap gap-1.5">
        <Button
          type="button"
          size="compact"
          variant="outline"
          disabled={disabled || busy}
          onClick={() => fileRef.current?.click()}
        >
          <Camera className="h-5 w-5" aria-hidden />
          {busy ? "Sending…" : value ? (isProof ? "Choose a different file" : "Choose a different picture") : isProof ? "Choose the receipt file" : "Choose a picture"}
        </Button>
        {value && !disabled ? (
          <Button
            type="button"
            size="compact"
            variant="ghost"
            onClick={() => {
              setFileName(null);
              onChange(null);
            }}
          >
            <Trash2 className="h-5 w-5" aria-hidden /> Remove
          </Button>
        ) : null}
        {hidePasteLink ? null : (
          <Button type="button" size="compact" variant="ghost" onClick={() => setShowLink((s) => !s)} aria-expanded={showLink}>
            <Link2 className="h-5 w-5" aria-hidden /> or paste a link instead
          </Button>
        )}
      </div>

      {showLink && !hidePasteLink ? (
        <div className="mt-3">
          <label htmlFor={`${id}-url`} className="mb-1 block text-sm font-medium text-ink">
            Paste the web address of the {isProof ? "file" : "picture"}
          </label>
          <div className="flex flex-wrap gap-2">
            <Input
              id={`${id}-url`}
              type="url"
              placeholder="https://…"
              value={linkDraft ?? value ?? ""}
              disabled={disabled}
              onChange={(e) => setLinkDraft(e.target.value)}
              className="min-w-0 flex-1 basis-56"
            />
            <Button
              type="button"
              variant="outline"
              disabled={disabled}
              onClick={() => {
                const draft = (linkDraft ?? value ?? "").trim();
                const problem = validatePastedUrl(draft, purpose);
                if (problem) {
                  setError(problem);
                  return;
                }
                setError(null);
                setLinkDraft(null);
                onChange(draft || null);
              }}
            >
              Use this link
            </Button>
          </div>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="mt-2 text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
      <p className="mt-1 text-sm text-muted">
        {isProof ? "JPG, PNG, WebP or PDF, up to 5 MB." : "JPG, PNG or WebP, up to 5 MB."}
        {photoSpace ? ` ${photoSpace}` : ""}
      </p>
    </div>
  );
}
