"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { getQaSession, isWithinDocument, resetQaSession } from "../session-store";

// Mounted once in the root layout (spec 6, Decision 5): when the path leaves
// the Document the Q&A Session belongs to (another Document, the Course
// page, any other route), the session is emptied, so coming back starts a
// new one (FR32). Pages of the same Document keep it. Renders nothing.
export function QaSessionReset() {
  const pathname = usePathname();
  useEffect(() => {
    const { documentId } = getQaSession();
    if (documentId !== null && !isWithinDocument(pathname, documentId)) resetQaSession();
  }, [pathname]);
  return null;
}
