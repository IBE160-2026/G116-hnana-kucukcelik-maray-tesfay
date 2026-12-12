// Builds small, valid text PDFs in memory for tests, so no binary test files
// are committed. Each page shows one line of text (or none) with a standard
// font.

/** Escapes a string for a PDF literal string ( … ). ASCII only. */
function pdfString(text: string): string {
  return text.replace(/[\\()]/g, (c) => `\\${c}`);
}

/** A PDF with one page per entry in `pageTexts`, each showing that text. */
export function makeTextPdf(pageTexts: string[]): Uint8Array {
  const objects: string[] = [];
  const pageCount = pageTexts.length;
  // 1: catalog, 2: pages, 3: font, then per page: page object + content.
  const pageIds = pageTexts.map((_, i) => 4 + i * 2);

  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${pageIds
    .map((id) => `${id} 0 R`)
    .join(" ")}] /Count ${pageCount} >>`;
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  pageTexts.forEach((text, i) => {
    const pageId = pageIds[i];
    const contentId = pageId + 1;
    const stream = `BT /F1 12 Tf 72 720 Td (${pdfString(text)}) Tj ET`;
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
      `/Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`;
    objects[contentId] =
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });

  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = body.length;
    body += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xrefAt = body.length;
  body += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id++) {
    body += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

/**
 * The text on page `n` of makeNumberedPdf: long enough (at least 20
 * non-whitespace characters) to count as a page with text.
 */
export function numberedPageText(n: number): string {
  return `Side ${n} av notatene om datamodellering`;
}

/** `count` pages whose text is numberedPageText(1), numberedPageText(2), … */
export function makeNumberedPdf(count: number): Uint8Array {
  return makeTextPdf(Array.from({ length: count }, (_, i) => numberedPageText(i + 1)));
}

/**
 * A "scanned" PDF: `count` pages, of which the first `withoutText` show no
 * text and the rest show numberedPageText.
 */
export function makeScannedPdf(count: number, withoutText: number): Uint8Array {
  return makeTextPdf(
    Array.from({ length: count }, (_, i) =>
      i < withoutText ? "" : numberedPageText(i + 1),
    ),
  );
}

/** Starts like a PDF but is not one: pdf.js cannot open it. */
export function makeCorruptPdf(): Uint8Array {
  return new TextEncoder().encode("%PDF-1.4\nthis is not really a pdf\n%%EOF\n");
}
