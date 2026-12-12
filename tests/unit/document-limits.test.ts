import { describe, expect, it } from "vitest";
import {
  BYTES_PER_MB,
  MESSAGE_EMPTY_FILE,
  MESSAGE_UNSUPPORTED_TYPE,
  MESSAGE_UPLOAD_FAILED,
  UPLOAD_ACCEPT,
  UPLOAD_LIMITS,
  checkFile,
  contentTypeFor,
  fileKind,
  formatMegabytes,
  hasPdfSignature,
  messageTooBig,
  messageTooManyPages,
  storageFileName,
} from "@/features/documents/limits";
import {
  MESSAGE_GENERIC,
  MESSAGE_NOT_FOUND,
  MESSAGE_SCANNED,
  buildStoragePath,
  formatPageCount,
  parseStoragePath,
} from "@/features/documents/document-input";
import {
  isRetryableError,
  storageStatus,
  uploadErrorFor,
} from "@/features/documents/upload-to-storage";

// The shared upload limits (FR6) and their Norwegian messages, used by the
// browser check before upload and by registerDocument on the server.

const pdf = (name: string, size: number, type = "application/pdf") => ({
  name,
  size,
  type,
});

describe("upload limits", () => {
  it("are 20 MB, 150 pages and PDF, .txt and .md", () => {
    expect(UPLOAD_LIMITS.maxBytes).toBe(20 * 1024 * 1024);
    expect(UPLOAD_LIMITS.maxMegabytes).toBe(20);
    expect(UPLOAD_LIMITS.maxPages).toBe(150);
    expect(UPLOAD_LIMITS.maxSegmentChars).toBe(3000);
    expect(UPLOAD_LIMITS.extensions).toEqual([".pdf", ".txt", ".md"]);
    expect(UPLOAD_LIMITS.mimeTypes).toEqual([
      "application/pdf",
      "text/plain",
      "text/markdown",
    ]);
    // Extensions only: text/plain would offer .csv/.json in the picker.
    expect(UPLOAD_ACCEPT).toBe(".pdf,.txt,.md");
  });

  it("decide the kind and Content-Type by extension, any case", () => {
    expect(fileKind("uke5.PDF")).toBe("pdf");
    expect(fileKind("notater.txt")).toBe("text");
    expect(fileKind("README.MD")).toBe("text");
    expect(fileKind("notes.docx")).toBeNull();
    expect(fileKind("pdf")).toBeNull();
    expect(contentTypeFor("a.pdf")).toBe("application/pdf");
    expect(contentTypeFor("a.txt")).toBe("text/plain");
    expect(contentTypeFor("a.md")).toBe("text/markdown");
    expect(contentTypeFor("a.docx")).toBeNull();
  });
});

describe("checkFile", () => {
  it("accepts a PDF up to the limit", () => {
    expect(checkFile(pdf("uke5.pdf", 1000))).toBeNull();
    expect(checkFile(pdf("UKE5.PDF", UPLOAD_LIMITS.maxBytes))).toBeNull();
    // Some systems give no MIME type; the extension decides then.
    expect(checkFile(pdf("uke5.pdf", 1000, ""))).toBeNull();
  });

  it("accepts .txt and .md files", () => {
    expect(checkFile(pdf("notater.txt", 1000, "text/plain"))).toBeNull();
    expect(checkFile(pdf("notater.TXT", 1000, ""))).toBeNull();
    expect(checkFile(pdf("uke5.md", 1000, "text/markdown"))).toBeNull();
    expect(checkFile(pdf("uke5.md", 1000, "text/x-markdown"))).toBeNull();
    expect(checkFile(pdf("uke5.md", 1000, "text/plain"))).toBeNull();
    expect(checkFile(pdf("uke5.md", 1000, ""))).toBeNull();
    // Some systems report text files as a generic binary type.
    expect(
      checkFile(pdf("notater.txt", 1000, "application/octet-stream")),
    ).toBeNull();
    expect(checkFile(pdf("uke5.md", 1000, "application/octet-stream"))).toBeNull();
  });

  it("rejects other types with the type message", () => {
    expect(
      checkFile(
        pdf(
          "notes.docx",
          1000,
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ),
      ),
    ).toBe(MESSAGE_UNSUPPORTED_TYPE);
    expect(checkFile(pdf("fake.pdf", 1000, "image/png"))).toBe(
      MESSAGE_UNSUPPORTED_TYPE,
    );
    expect(checkFile(pdf("fake.txt", 1000, "application/pdf"))).toBe(
      MESSAGE_UNSUPPORTED_TYPE,
    );
    expect(checkFile(pdf("notater.rtf", 1000, "text/plain"))).toBe(
      MESSAGE_UNSUPPORTED_TYPE,
    );
    expect(checkFile(pdf("notater.pdf", 1000, "application/octet-stream"))).toBe(
      MESSAGE_UNSUPPORTED_TYPE,
    );
    expect(MESSAGE_UNSUPPORTED_TYPE).toBe(
      "Bare PDF-, .txt- og .md-filer støttes.",
    );
  });

  it("rejects an empty file as empty", () => {
    expect(checkFile(pdf("tom.pdf", 0))).toBe(MESSAGE_EMPTY_FILE);
    expect(checkFile(pdf("tom.txt", 0, "text/plain"))).toBe(MESSAGE_EMPTY_FILE);
    expect(checkFile(pdf("tom.md", 0, ""))).toBe(MESSAGE_EMPTY_FILE);
    expect(MESSAGE_EMPTY_FILE).toBe("Filen er tom.");
  });

  it("rejects a file over 20 MB and names the size and the limit", () => {
    expect(checkFile(pdf("stor.pdf", 24 * BYTES_PER_MB))).toBe(
      "Filen er for stor (24 MB). Grensen er 20 MB.",
    );
    expect(checkFile(pdf("stor.pdf", UPLOAD_LIMITS.maxBytes + 1))).toBe(
      "Filen er for stor (20,1 MB). Grensen er 20 MB.",
    );
  });
});

describe("messages", () => {
  it("format sizes in Norwegian and never round down to the limit", () => {
    expect(formatMegabytes(24 * BYTES_PER_MB)).toBe("24");
    expect(formatMegabytes(20.04 * BYTES_PER_MB)).toBe("20,1");
    expect(messageTooBig(24 * BYTES_PER_MB)).toBe(
      "Filen er for stor (24 MB). Grensen er 20 MB.",
    );
  });

  it("name the page limit", () => {
    expect(messageTooManyPages(180)).toBe(
      "Filen har for mange sider (180). Grensen er 150 sider.",
    );
  });

  it("explain a scanned PDF", () => {
    expect(MESSAGE_SCANNED).toBe(
      "Denne PDF-en er skannet, så vi kan ikke lese teksten. Prøv en PDF med tekst.",
    );
  });

  it("count pages", () => {
    expect(formatPageCount(1)).toBe("1 side");
    expect(formatPageCount(40)).toBe("40 sider");
  });
});

describe("PDF signature", () => {
  it("is %PDF- at the start", () => {
    const enc = new TextEncoder();
    expect(hasPdfSignature(enc.encode("%PDF-1.7\n…"))).toBe(true);
    expect(hasPdfSignature(enc.encode("PK\u0003\u0004"))).toBe(false);
    expect(hasPdfSignature(enc.encode(" %PDF-1.7"))).toBe(false);
    expect(hasPdfSignature(new Uint8Array())).toBe(false);
  });
});

describe("Storage keys", () => {
  it("are ASCII-only and keep the extension", () => {
    expect(storageFileName("Uke 5 – datamodellering.pdf")).toBe(
      "Uke-5-datamodellering.pdf",
    );
    expect(storageFileName("Økonomi og årsregnskap.PDF")).toBe(
      "okonomi-og-arsregnskap.pdf",
    );
    expect(storageFileName("Ærlig talt.pdf")).toBe("aerlig-talt.pdf");
    expect(storageFileName("ææ.pdf")).toBe("aeae.pdf");
    expect(storageFileName("....pdf")).toBe("dokument.pdf");
    expect(storageFileName(`${"x".repeat(300)}.pdf`)).toBe(
      `${"x".repeat(100)}.pdf`,
    );
    expect(storageFileName("Notater uke 5.TXT")).toBe("Notater-uke-5.txt");
    expect(storageFileName("Økt 3.md")).toBe("okt-3.md");
    expect(storageFileName(".md")).toBe("dokument.md");
    // No supported extension is added, so parseStoragePath refuses the key.
    expect(storageFileName("notes.docx")).toBe("notes.docx");
  });

  it("parse only <uuid>/<uuid>/<safe name>", () => {
    const user = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
    const doc = "0b5f8a8e-3c1d-4e2f-9a6b-7c8d9e0f1a2b";
    const path = buildStoragePath(user, doc, storageFileName("Uke 5.pdf"));
    expect(parseStoragePath(path)).toEqual({
      userId: user,
      documentId: doc,
      fileName: "Uke-5.pdf",
      path,
    });
    for (const name of ["notater.txt", "uke-5.md"]) {
      const textPath = buildStoragePath(user, doc, storageFileName(name));
      expect(parseStoragePath(textPath)?.fileName).toBe(name);
    }
    for (const bad of [
      `${user}/${doc}`,
      `${user}/${doc}/a/b.pdf`,
      `${user}/${doc}/../x.pdf`,
      `${user}/${doc}/Uke 5.pdf`,
      `${user}/${doc}/notes.docx`,
      `${user}/${doc}/notes-docx`,
      `${user}/${doc}/notes.TXT`,
      `${user}/not-a-uuid/x.pdf`,
      `../${doc}/x.pdf`,
      42,
      null,
    ]) {
      expect(parseStoragePath(bad)).toBeNull();
    }
  });
});

describe("Storage upload errors", () => {
  const size = 24 * BYTES_PER_MB;
  const body = (statusCode: string) =>
    JSON.stringify({ statusCode, error: "x", message: "y" });

  it("prefer Storage's statusCode in the body over the HTTP status", () => {
    expect(storageStatus(400, body("413"))).toBe(413);
    expect(storageStatus(400, body("415"))).toBe(415);
    expect(storageStatus(400, body("403"))).toBe(403);
  });

  it("use the HTTP status for a non-JSON body or one without statusCode", () => {
    expect(storageStatus(502, "<html>Bad gateway</html>")).toBe(502);
    expect(storageStatus(500, "")).toBe(500);
    expect(storageStatus(500, "null")).toBe(500);
    expect(storageStatus(404, JSON.stringify({ message: "x" }))).toBe(404);
  });

  it("413 names the size limit and is not retryable", () => {
    const error = uploadErrorFor(storageStatus(400, body("413")), size);
    expect(error).toBe(messageTooBig(size));
    expect(isRetryableError(error)).toBe(false);
  });

  it("415 is the type message and not retryable", () => {
    const error = uploadErrorFor(storageStatus(400, body("415")), size);
    expect(error).toBe(MESSAGE_UNSUPPORTED_TYPE);
    expect(isRetryableError(error)).toBe(false);
  });

  it("403 is a plain upload failure and retryable", () => {
    const error = uploadErrorFor(storageStatus(400, body("403")), size);
    expect(error).toBe(MESSAGE_UPLOAD_FAILED);
    expect(isRetryableError(error)).toBe(true);
  });

  it("a network error (status 0) is an upload failure and retryable", () => {
    const error = uploadErrorFor(0, size);
    expect(error).toBe(MESSAGE_UPLOAD_FAILED);
    expect(MESSAGE_UPLOAD_FAILED).toBe("Opplastingen feilet.");
    expect(isRetryableError(error)).toBe(true);
  });

  it("the generic server text is retryable; limit and notice texts are not", () => {
    expect(isRetryableError(MESSAGE_GENERIC)).toBe(true);
    expect(isRetryableError(messageTooManyPages(180))).toBe(false);
    expect(isRetryableError(MESSAGE_NOT_FOUND)).toBe(false);
  });
});
