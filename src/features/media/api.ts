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
