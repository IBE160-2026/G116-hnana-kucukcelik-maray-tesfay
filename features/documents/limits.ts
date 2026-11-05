// The upload limits (FR6) and their Norwegian messages, shared by the browser
// check before upload and the server check in registerDocument. No Supabase
// or Next.js imports, so both sides and the tests can use it. The Storage
// bucket "documents" enforces the same size and type (see its migration).

export const BYTES_PER_MB = 1024 * 1024;

export const UPLOAD_LIMITS = {
  /** 20 MB per file. */
  maxBytes: 20 * BYTES_PER_MB,
  maxMegabytes: 20,
  /** 150 pages per file. */
  maxPages: 150,
  /** PDF only in this story; .txt/.md follow in Story 1.5. */
  mimeType: "application/pdf",
  extension: ".pdf",
} as const;

/** The value for the file input's `accept`. */
export const UPLOAD_ACCEPT = `${UPLOAD_LIMITS.mimeType},${UPLOAD_LIMITS.extension}`;

export const MESSAGE_ONLY_PDF = "Bare PDF-filer støttes.";
export const MESSAGE_UPLOAD_FAILED = "Opplastingen feilet.";

const megabytes = new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 1 });

/** The file size in MB as shown in messages, e.g. "24" or "20,1". */
export function formatMegabytes(bytes: number): string {
  const mb = bytes / BYTES_PER_MB;
  // Round up to one decimal, so a file just over the limit never reads as
  // exactly the limit ("20 MB").
  return megabytes.format(Math.ceil(mb * 10) / 10);
}

export function messageTooBig(bytes: number): string {
  return `Filen er for stor (${formatMegabytes(bytes)} MB). Grensen er ${UPLOAD_LIMITS.maxMegabytes} MB.`;
}

export function messageTooManyPages(pages: number): string {
  return `Filen har for mange sider (${pages}). Grensen er ${UPLOAD_LIMITS.maxPages} sider.`;
}

/** True when the file name ends with .pdf (any case). */
export function hasPdfExtension(name: string): boolean {
  return name.toLowerCase().endsWith(UPLOAD_LIMITS.extension);
}

/**
 * The browser-side check before upload: type (by name and, when the browser
 * knows it, MIME type) and size. Returns the Norwegian message to show, or
 * null when the file may be uploaded. The page count can only be checked on
 * the server.
 */
export function checkFile(file: {
  name: string;
  size: number;
  type: string;
}): string | null {
  const typeOk =
    hasPdfExtension(file.name) &&
    (file.type === "" || file.type === UPLOAD_LIMITS.mimeType);
  if (!typeOk) return MESSAGE_ONLY_PDF;
  if (file.size > UPLOAD_LIMITS.maxBytes) return messageTooBig(file.size);
  if (file.size <= 0) return MESSAGE_ONLY_PDF;
  return null;
}

/** True when the bytes start with the PDF signature "%PDF-". */
export function hasPdfSignature(bytes: Uint8Array): boolean {
  const signature = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
  return signature.every((b, i) => bytes[i] === b);
}

/**
 * An ASCII-only Storage key name for a file: Storage keys reject many
 * characters (æ, ø, å, spaces, …). The original name is kept in
 * documents.file_name.
 */
export function storageFileName(name: string): string {
  const base = name
    .replace(/\.pdf$/i, "")
    .replace(/[æÆ]/g, "ae")
    .replace(/[øØ]/g, "o")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-._]+|[-._]+$/g, "")
    .slice(0, 100)
    .replace(/[-._]+$/g, "");
  return `${base || "dokument"}${UPLOAD_LIMITS.extension}`;
}

/** The shape of a storage key name produced by storageFileName. */
export const STORAGE_FILE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.pdf$/;
