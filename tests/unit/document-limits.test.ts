import { describe, expect, it } from "vitest";
import {
  BYTES_PER_MB,
  MESSAGE_ONLY_PDF,
  MESSAGE_UPLOAD_FAILED,
  UPLOAD_LIMITS,
  checkFile,
  formatMegabytes,
  hasPdfSignature,
  messageTooBig,
  messageTooManyPages,
  storageFileName,
} from "@/features/documents/limits";
import {
  MESSAGE_GENERIC,
  MESSAGE_NOT_FOUND,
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
  it("are 20 MB, 150 pages and PDF only", () => {
    expect(UPLOAD_LIMITS.maxBytes).toBe(20 * 1024 * 1024);
    expect(UPLOAD_LIMITS.maxMegabytes).toBe(20);
    expect(UPLOAD_LIMITS.maxPages).toBe(150);
    expect(UPLOAD_LIMITS.mimeType).toBe("application/pdf");
  });
});

describe("checkFile", () => {
  it("accepts a PDF up to the limit", () => {
    expect(checkFile(pdf("uke5.pdf", 1000))).toBeNull();
    expect(checkFile(pdf("UKE5.PDF", UPLOAD_LIMITS.maxBytes))).toBeNull();
    // Some systems give no MIME type; the extension decides then.
    expect(checkFile(pdf("uke5.pdf", 1000, ""))).toBeNull();
  });

  it("rejects other types with the PDF-only message", () => {
    expect(
      checkFile(
        pdf(
          "notes.docx",
          1000,
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ),
      ),
    ).toBe(MESSAGE_ONLY_PDF);
    expect(checkFile(pdf("notes.txt", 1000, "text/plain"))).toBe(MESSAGE_ONLY_PDF);
    expect(checkFile(pdf("fake.pdf", 1000, "image/png"))).toBe(MESSAGE_ONLY_PDF);
    expect(checkFile(pdf("tom.pdf", 0))).toBe(MESSAGE_ONLY_PDF);
    expect(MESSAGE_ONLY_PDF).toBe("Bare PDF-filer støttes.");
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
  it("are ASCII-only and keep .pdf", () => {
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
    for (const bad of [
      `${user}/${doc}`,
      `${user}/${doc}/a/b.pdf`,
      `${user}/${doc}/../x.pdf`,
      `${user}/${doc}/Uke 5.pdf`,
      `${user}/${doc}/notes.docx`,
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

  it("415 is PDF-only and not retryable", () => {
    const error = uploadErrorFor(storageStatus(400, body("415")), size);
    expect(error).toBe(MESSAGE_ONLY_PDF);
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
