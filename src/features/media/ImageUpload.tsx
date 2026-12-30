import { useEffect, useRef, useState } from "react";
import { Camera, Check, FileText, ImageOff, Link2, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { HelpPopover, problemMessage } from "@/components/shared";
import { getMediaUsage, importMediaFromUrl, photoSpaceLine, uploadMedia, type UploadResult } from "./api";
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
  hidePasteLink,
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
  /** Shop logo/cover keep upload-only here (their save path refuses
   *  external links); a legacy external picture still previews and
   *  can be removed/replaced. */
  hidePasteLink?: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [linkDraft, setLinkDraft] = useState("");
  const [source, setSource] = useState<"upload" | "link">("upload");
  const [imgBroken, setImgBroken] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [photoSpace, setPhotoSpace] = useState<string | null>(null);
  const isProof = purpose === "payment-proof";
  const showLinkSource = !hidePasteLink && !isProof;
  // Removing/replacing NEVER deletes the uploaded file (M1): this
  // component cannot know whether the parent form has since saved the
  // value, and the backend has no reference count — deleting here
  // could break a saved logo/photo/proof if the form is abandoned.
  useEffect(() => {
    setImgBroken(false);
  }, [value]);
  useEffect(() => {
    onUploadingChange?.(busy);
  }, [busy, onUploadingChange]);
  const pendingLink = showLinkSource && source === "link" && linkDraft.trim() !== "";
  useEffect(() => {
    onPendingLinkChange?.(pendingLink);
  }, [pendingLink, onPendingLinkChange]);
  useEffect(() => {
    let live = true;
    getMediaUsage()
      .then((u) => { if (live) setPhotoSpace((prev) => prev ?? photoSpaceLine(u.usageBytes, u.quotaBytes)); })
      .catch(() => { /* line stays absent */ });
    return () => { live = false; };
  }, []);

  const pick = async (file: File | undefined) => {
    if (!file || busy || disabled) return;
    setError(null);
    const problem = validateUploadFile(file, purpose);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    try {
      const result = await uploadMedia(await downscaleImage(file, purpose), purpose);
      setLinkDraft("");
      setFileName(result.fileName);
      setPhotoSpace(photoSpaceLine(result.usageBytes, result.quotaBytes));
      onChange(result.url, result);
    } catch (e) {
      setError(problemMessage(e));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const applyLink = async (raw?: string) => {
    const draft = (raw ?? linkDraft).trim();
    if (!draft || busy || disabled) return;
    const problem = validatePastedUrl(draft, purpose);
    if (problem) {
      setError(problem);
      return;
    }
    if (draft.startsWith("/media/")) {
      setError(null);
      onChange(draft);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const result = await importMediaFromUrl(draft, purpose);
      setFileName(result.fileName);
      setPhotoSpace(photoSpaceLine(result.usageBytes, result.quotaBytes));
      setLinkDraft("");
      onChange(result.url, result);
    } catch (e) {
      setError(problemMessage(e));
    } finally {
      setBusy(false);
    }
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
              alt=""
              width={148}
              height={118}
              loading="lazy"
              decoding="async"
              onError={() => setImgBroken(true)}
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
            <span className="break-all">{fileName ?? "File added"}</span>
            <ProofLink proofUrl={value} auth="tenant" label="Open receipt" />
          </p>
        ) : (
          <p className="flex h-[122px] w-full flex-col items-center justify-center gap-1 rounded-control border border-dashed border-line bg-brand-soft/40 px-3 text-center text-sm text-muted sm:h-[118px] sm:w-[148px]">
            <Camera className="h-6 w-6" aria-hidden />
            <span className="font-semibold text-ink">No photo yet</span>
            <span>Customers see this area</span>
          </p>
        )}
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
        {fileName && value ? <p className="mt-1 break-all text-sm text-muted">{fileName}</p> : null}
      </div>

      <input
        ref={fileRef}
        id={id}
        type="file"
        accept={acceptAttribute(purpose)}
        className="sr-only"
        disabled={disabled || busy}
        onChange={(e) => void pick(e.target.files?.[0])}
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
              {busy ? "Sending…" : value ? (isProof ? "Choose a different file" : "Change photo") : isProof ? "Choose the receipt file" : "Choose photo"}
            </Button>
            {value && !disabled ? (
              <Button
                type="button"
                size="compact"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setFileName(null);
                  onChange(null);
                }}
              >
                <Trash2 className="h-5 w-5" aria-hidden /> Remove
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
                onClick={() => {
                  setFileName(null);
                  onChange(null);
                }}
              >
                <Trash2 className="h-5 w-5" aria-hidden /> Remove
              </Button>
            ) : null}
          </div>
          <p id={`${id}-url-note`} className="mt-1 text-sm text-muted">
            We check the link and copy the picture into your shop — customers never depend on the
            other website. The link must open the picture itself (JPG, PNG or WebP, up to 5 MB).
          </p>
        </div>
      )}

      {error ? (
        <p role="alert" className="mt-2 text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
      <p className="mt-1 flex items-center gap-1 text-sm text-muted">
        {isProof ? "JPG, PNG, WebP or PDF, up to 5 MB." : "JPG, PNG or WebP, up to 5 MB."}
        {photoSpace ? ` ${photoSpace}` : ""}
      </p>
    </div>
  );
}
