// Browser → Storage upload with progress (AD-4 exception: file bytes go
// straight to Storage, not through a Server Action). supabase-js's
// storage.upload has no progress events, so this posts the file with
// XMLHttpRequest to the Storage REST endpoint, authenticated as the student
// (their session's access token plus the publishable key). The bucket's
// policies limit the write to the student's own prefix and require the
// Processing Notice acknowledgement.

import { BUCKET, MESSAGE_GENERIC } from "./document-input";
import {
  MESSAGE_UNSUPPORTED_TYPE,
  MESSAGE_UPLOAD_FAILED,
  contentTypeFor,
  messageTooBig,
} from "./limits";

/**
 * The status of a finished Storage upload: Storage's own `statusCode` from
 * the JSON body when it sent one (it answers e.g. HTTP 400 with statusCode
 * "413"), else the HTTP status.
 */
export function storageStatus(httpStatus: number, responseText: string): number {
  try {
    const body = JSON.parse(responseText) as { statusCode?: unknown } | null;
    const code = Number(body?.statusCode);
    if (Number.isInteger(code) && code > 0) return code;
  } catch {
    // Not JSON: keep the HTTP status.
  }
  return httpStatus;
}

/**
 * The message for a failed Storage upload of a file of `size` bytes. 403 is
 * an auth/RLS failure here (uploads only start once the notice is
 * acknowledged), so it is shown as a plain upload failure.
 */
export function uploadErrorFor(status: number, size: number): string {
  if (status === 413) return messageTooBig(size);
  if (status === 415) return MESSAGE_UNSUPPORTED_TYPE;
  return MESSAGE_UPLOAD_FAILED;
}

/** True when uploading the same file again can help. */
export function isRetryableError(error: string): boolean {
  return error === MESSAGE_UPLOAD_FAILED || error === MESSAGE_GENERIC;
}

export type UploadOutcome =
  | { ok: true }
  // `status` is Storage's own statusCode when it sent one (e.g. 403, 413,
  // 415), else the HTTP status; 0 for a network error or abort.
  | { ok: false; status: number };

export function uploadToStorage(options: {
  path: string;
  file: Blob;
  accessToken: string;
  onProgress: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<UploadOutcome> {
  const { path, file, accessToken, onProgress, signal } = options;
  const url = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/${BUCKET}/${path}`;

  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.setRequestHeader("Authorization", `Bearer ${accessToken}`);
    xhr.setRequestHeader(
      "apikey",
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "",
    );
    xhr.setRequestHeader("x-upsert", "false");
    // By the key's extension (.pdf, .txt, .md); anything else is refused by
    // the bucket's allowed types.
    xhr.setRequestHeader(
      "Content-Type",
      contentTypeFor(path) ?? "application/octet-stream",
    );

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve({ ok: true });
        return;
      }
      resolve({ ok: false, status: storageStatus(xhr.status, xhr.responseText) });
    };
    xhr.onerror = () => resolve({ ok: false, status: 0 });
    xhr.onabort = () => resolve({ ok: false, status: 0 });

    if (signal) {
      if (signal.aborted) {
        resolve({ ok: false, status: 0 });
        return;
      }
      signal.addEventListener("abort", () => xhr.abort(), { once: true });
    }
    xhr.send(file);
  });
}
