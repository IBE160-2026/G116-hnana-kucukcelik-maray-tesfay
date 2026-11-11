// The upload limits (FR6) and their Norwegian messages, shared by the browser
// check before upload and the server check in registerDocument. No Supabase
// or Next.js imports, so both sides and the tests can use it. The Storage
// bucket "documents" enforces the same size and types (see its migrations).

export const BYTES_PER_MB = 1024 * 1024;

/**
 * The supported file types by extension: the Content-Type sent to Storage
 * and the MIME types a browser may report for such a file ("" when it does
 * not know; some systems report .md as text/plain or text/x-markdown, and
 * text files as application/octet-stream; the server checks the content).
 */
export const FILE_TYPES = {
  ".pdf": {
    kind: "pdf",
    contentType: "application/pdf",
    browserTypes: ["application/pdf"],
  },
  ".txt": {
    kind: "text",
    contentType: "text/plain",
    browserTypes: ["text/plain", "application/octet-stream"],
  },
  ".md": {
    kind: "text",
    contentType: "text/markdown",
    browserTypes: [
      "text/markdown",
      "text/x-markdown",
      "text/plain",
      "application/octet-stream",
    ],
  },
} as const;

export type FileExtension = keyof typeof FILE_TYPES;
export type FileKind = (typeof FILE_TYPES)[FileExtension]["kind"];

const EXTENSIONS = Object.keys(FILE_TYPES) as FileExtension[];

export const UPLOAD_LIMITS = {
  /** 20 MB per file. */
  maxBytes: 20 * BYTES_PER_MB,
  maxMegabytes: 20,
  /** 150 pages per file; for .txt/.md, 150 segments. */
  maxPages: 150,
  /** Characters per stored segment of a .txt/.md file. */
  maxSegmentChars: 3000,
  extensions: EXTENSIONS,
  /** The Content-Types the Storage bucket allows. */
  mimeTypes: EXTENSIONS.map((ext) => FILE_TYPES[ext].contentType),
} as const;

/**
 * The value for the file input's `accept`: extensions only, since a MIME
 * type like text/plain would also offer .csv or .json in the picker.
 */
export const UPLOAD_ACCEPT = UPLOAD_LIMITS.extensions.join(",");

export const MESSAGE_UNSUPPORTED_TYPE = "Bare PDF-, .txt- og .md-filer støttes.";
export const MESSAGE_UPLOAD_FAILED = "Opplastingen feilet.";
export const MESSAGE_EMPTY_FILE = "Filen er tom.";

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

/** The supported extension the name ends with (any case), else null. */
export function fileExtension(name: string): FileExtension | null {
  const lower = name.toLowerCase();
  return EXTENSIONS.find((ext) => lower.endsWith(ext)) ?? null;
}

/** "pdf" or "text" for a supported file name, else null. */
export function fileKind(name: string): FileKind | null {
  const ext = fileExtension(name);
  return ext ? FILE_TYPES[ext].kind : null;
}

/** The Content-Type to upload a file with, by its extension. */
export function contentTypeFor(name: string): string | null {
  const ext = fileExtension(name);
  return ext ? FILE_TYPES[ext].contentType : null;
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
  const ext = fileExtension(file.name);
  const allowed: readonly string[] = ext ? FILE_TYPES[ext].browserTypes : [];
  const typeOk = ext !== null && (file.type === "" || allowed.includes(file.type));
  if (!typeOk) return MESSAGE_UNSUPPORTED_TYPE;
  if (file.size > UPLOAD_LIMITS.maxBytes) return messageTooBig(file.size);
  if (file.size <= 0) return MESSAGE_EMPTY_FILE;
  return null;
}

/** True when the bytes start with the PDF signature "%PDF-". */
export function hasPdfSignature(bytes: Uint8Array): boolean {
  const signature = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
  return signature.every((b, i) => bytes[i] === b);
}

/**
 * An ASCII-only Storage key name for a file that keeps its (lower-cased)
 * extension: Storage keys reject many characters (æ, ø, å, spaces, …). The
 * original name is kept in documents.file_name. A name without a supported
 * extension gets none, so parseStoragePath refuses it.
 */
export function storageFileName(name: string): string {
  const ext = fileExtension(name);
  const base = name
    .slice(0, ext ? name.length - ext.length : name.length)
    .replace(/[æÆ]/g, "ae")
    .replace(/[øØ]/g, "o")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-._]+|[-._]+$/g, "")
    .slice(0, 100)
    .replace(/[-._]+$/g, "");
  return `${base || "dokument"}${ext ?? ""}`;
}

/** The shape of a storage key name produced by storageFileName. */
export const STORAGE_FILE_NAME_PATTERN =
  /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.(pdf|txt|md)$/;
