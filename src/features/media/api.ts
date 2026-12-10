import { apiRequest } from "@/lib/api/client";
import type { UploadPurpose } from "./validate";

export interface UploadResult {
  url: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
}

/** POST /media/upload — multipart form { file, purpose }. The API client
 *  sends FormData as-is (the browser sets the multipart boundary). */
export function uploadMedia(file: File, purpose: UploadPurpose): Promise<UploadResult> {
  const form = new FormData();
  form.append("file", file);
  form.append("purpose", purpose);
  return apiRequest<UploadResult>("/media/upload", { method: "POST", body: form });
}

/** DELETE an uploaded file by its /media/files/… url (D-146B). The backend
 *  only deletes the caller's own tenant's files and requires store/catalog
 *  manage permission. Callers must only delete files nothing references —
 *  there is no reference count. */
export function deleteMedia(url: string): Promise<unknown> {
  return apiRequest(url, { method: "DELETE" });
}
