import { afterEach, describe, expect, it, vi } from "vitest";
import { uploadToStorage } from "@/features/documents/upload-to-storage";

// uploadToStorage sends the Content-Type for the Storage key's extension.
// XMLHttpRequest is replaced by a fake that records the request headers and
// answers 200.

class FakeXhr {
  static last: FakeXhr | null = null;
  headers: Record<string, string> = {};
  status = 0;
  responseText = "";
  upload: { onprogress: ((event: ProgressEvent) => void) | null } = {
    onprogress: null,
  };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  constructor() {
    FakeXhr.last = this;
  }
  open() {}
  abort() {}
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send() {
    this.status = 200;
    this.onload?.();
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const USER_ID = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const DOCUMENT_ID = "0b5f8a8e-3c1d-4e2f-9a6b-7c8d9e0f1a2b";

describe("uploadToStorage", () => {
  it.each([
    ["uke5.pdf", "application/pdf"],
    ["notater.txt", "text/plain"],
    ["uke5.md", "text/markdown"],
  ])("sends %s as %s", async (name, contentType) => {
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    const outcome = await uploadToStorage({
      path: `${USER_ID}/${DOCUMENT_ID}/${name}`,
      file: new Blob(["x"]),
      accessToken: "token",
      onProgress: () => {},
    });
    expect(outcome).toEqual({ ok: true });
    expect(FakeXhr.last?.headers["Content-Type"]).toBe(contentType);
  });
});
