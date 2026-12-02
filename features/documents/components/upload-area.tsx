"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { MESSAGE_NOTICE_REQUIRED, NoticeDialog } from "@/features/account";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { useEffect, useId, useRef, useState } from "react";
import { registerDocument } from "../actions";
import {
  MESSAGE_SCANNED,
  buildStoragePath,
  formatPageCount,
  type DocumentStatus,
} from "../document-input";
import {
  MESSAGE_UPLOAD_FAILED,
  UPLOAD_ACCEPT,
  UPLOAD_LIMITS,
  checkFile,
  storageFileName,
} from "../limits";
import {
  isRetryableError,
  uploadErrorFor,
  uploadToStorage,
} from "../upload-to-storage";

type Item = {
  key: string;
  file: File;
  phase: "rejected" | "uploading" | "registering" | "done" | "failed";
  progress: number;
  error?: string;
  retryable?: boolean;
  status?: DocumentStatus;
  pageCount?: number | null;
};

/**
 * The upload dropzone (FR6, FR7, UX-DR8) behind the Processing Notice (FR8,
 * UX-DR9). Disabled until the student has acknowledged the notice. Each
 * picked or dropped PDF, .txt or .md file is checked in the browser, uploaded straight to
 * Storage with its own progress bar, then registered on the server, which
 * checks the page limit and extracts the text.
 */
export function UploadArea({
  acknowledged,
  courseId,
  userId,
}: {
  acknowledged: boolean;
  courseId: string;
  userId: string;
}) {
  const inputId = useId();
  const lineId = useId();
  const errorsId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const aborts = useRef(new Set<AbortController>());
  // Rows with an upload or registration in flight; a second "Prøv igjen"
  // click on such a row is ignored.
  const inFlight = useRef(new Set<string>());
  const [isAcknowledged, setIsAcknowledged] = useState(acknowledged);
  const [isDragging, setIsDragging] = useState(false);
  const [items, setItems] = useState<Item[]>([]);

  useEffect(() => {
    const active = aborts.current;
    return () => active.forEach((controller) => controller.abort());
  }, []);

  const update = (key: string, patch: Partial<Item>) =>
    setItems((current) =>
      current.map((item) => (item.key === key ? { ...item, ...patch } : item)),
    );

  const fail = (key: string, error: string) =>
    update(key, { phase: "failed", error, retryable: isRetryableError(error) });

  const upload = async (key: string, file: File) => {
    if (inFlight.current.has(key)) return;
    inFlight.current.add(key);
    update(key, { phase: "uploading", progress: 0, error: undefined });
    const controller = new AbortController();
    aborts.current.add(controller);
    try {
      const { data } = await createClient().auth.getSession();
      const accessToken = data.session?.access_token;
      if (!accessToken) return fail(key, MESSAGE_UPLOAD_FAILED);

      const path = buildStoragePath(
        userId,
        crypto.randomUUID(),
        storageFileName(file.name),
      );
      const outcome = await uploadToStorage({
        path,
        file,
        accessToken,
        signal: controller.signal,
        onProgress: (progress) => update(key, { progress }),
      });
      if (controller.signal.aborted) return;
      if (!outcome.ok) {
        return fail(key, uploadErrorFor(outcome.status, file.size));
      }

      update(key, { phase: "registering", progress: 100 });
      const result = await registerDocument(courseId, path, file.name);
      if (!result.ok) return fail(key, result.error);
      update(key, {
        phase: "done",
        status: result.data.status,
        pageCount: result.data.pageCount,
      });
    } catch {
      if (!controller.signal.aborted) fail(key, MESSAGE_UPLOAD_FAILED);
    } finally {
      aborts.current.delete(controller);
      inFlight.current.delete(key);
    }
  };

  const addFiles = (files: FileList | null) => {
    if (!isAcknowledged || !files || files.length === 0) return;
    const added: Item[] = Array.from(files).map((file) => {
      const error = checkFile(file);
      return {
        key: crypto.randomUUID(),
        file,
        phase: error ? "rejected" : "uploading",
        progress: 0,
        error: error ?? undefined,
      };
    });
    setItems((current) => [...added, ...current]);
    for (const item of added) {
      if (item.phase === "uploading") void upload(item.key, item.file);
    }
  };

  const errors = items.filter((item) => item.error);
  const rows = items.filter((item) => item.phase !== "rejected");
  const describedBy = `${lineId} ${errorsId}`;

  return (
    <div className="flex flex-col gap-3">
      <Card
        className={cn(
          "flex flex-col items-center justify-center gap-3 border-dashed px-6 py-12 text-center shadow-none transition-colors",
          !isAcknowledged && "opacity-50",
          isAcknowledged && isDragging && "bg-muted",
        )}
        // Always prevent the default, so a file dropped on the disabled
        // dropzone is not opened by the browser; addFiles ignores it then.
        onDragEnter={(event) => {
          event.preventDefault();
          if (isAcknowledged) setIsDragging(true);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = isAcknowledged ? "copy" : "none";
        }}
        onDragLeave={(event) => {
          const next = event.relatedTarget as Node | null;
          if (!next || !event.currentTarget.contains(next)) {
            setIsDragging(false);
          }
        }}
        onDrop={(event) => {
          event.preventDefault();
          setIsDragging(false);
          addFiles(event.dataTransfer.files);
        }}
      >
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          multiple
          accept={UPLOAD_ACCEPT}
          aria-label="Velg filer"
          aria-describedby={describedBy}
          disabled={!isAcknowledged}
          tabIndex={-1}
          className="sr-only"
          onChange={(event) => {
            addFiles(event.target.files);
            event.target.value = "";
          }}
        />
        <Button
          type="button"
          aria-disabled={!isAcknowledged || undefined}
          aria-controls={inputId}
          aria-describedby={describedBy}
          onClick={() => {
            if (isAcknowledged) inputRef.current?.click();
          }}
        >
          Velg filer
        </Button>
      </Card>
      {/* Outside the dimmed Card so the explanation keeps full contrast. */}
      <p id={lineId} className="text-sm text-muted-foreground">
        {isAcknowledged
          ? `Eller dra filene hit. PDF, .txt eller .md, maks ${UPLOAD_LIMITS.maxMegabytes} MB og ${UPLOAD_LIMITS.maxPages} sider per fil.`
          : MESSAGE_NOTICE_REQUIRED}
      </p>
      <ul
        id={errorsId}
        aria-live="polite"
        // Stays rendered while empty, so later errors are announced.
        className="flex flex-col gap-1 text-sm text-destructive-text"
      >
        {errors.map((item) => (
          <li key={item.key} id={`${errorsId}-${item.key}`}>
            <span className="font-semibold break-words">{item.file.name}:</span>{" "}
            {item.error}
          </li>
        ))}
      </ul>
      <NoticeDialog
        acknowledged={isAcknowledged}
        onAcknowledged={() => setIsAcknowledged(true)}
      />
      {rows.length > 0 && (
        <ul className="flex flex-col gap-3" aria-label="Filer som lastes opp">
          {rows.map((item) => (
            <FileRow
              key={item.key}
              item={item}
              errorId={`${errorsId}-${item.key}`}
              onRetry={() => void upload(item.key, item.file)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function FileRow({
  item,
  errorId,
  onRetry,
}: {
  item: Item;
  errorId: string;
  onRetry: () => void;
}) {
  const progressLabel = `Opplasting av ${item.file.name}`;
  return (
    <li>
      <Card className="flex flex-col gap-3 p-4 shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="break-words font-medium">{item.file.name}</p>
            {item.phase === "done" && item.pageCount != null && (
              <p className="text-sm text-muted-foreground">
                {formatPageCount(item.pageCount)}
              </p>
            )}
          </div>
          <RowBadge item={item} />
        </div>
        {(item.phase === "uploading" || item.phase === "failed") && (
          <Progress
            value={item.progress}
            // The stock Progress does not pass value on to Radix, so set the
            // accessible value here.
            aria-valuenow={item.progress}
            aria-label={progressLabel}
          />
        )}
        {item.phase === "done" && item.status === "extraction_failed" && (
          <p className="text-sm">Noe gikk galt da vi leste filen.</p>
        )}
        {item.phase === "done" && item.status === "unsupported_scanned" && (
          <p className="text-sm">{MESSAGE_SCANNED}</p>
        )}
        {item.phase === "failed" && item.retryable && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            aria-describedby={errorId}
            onClick={onRetry}
          >
            Prøv igjen
          </Button>
        )}
      </Card>
    </li>
  );
}

function RowBadge({ item }: { item: Item }) {
  if (item.phase === "registering") {
    return <Badge variant="secondary">Leser filen …</Badge>;
  }
  if (item.phase !== "done") return null;
  if (item.status === "ready") return <Badge variant="outline">Klar</Badge>;
  if (item.status === "extraction_failed") {
    return <Badge variant="destructive">Noe gikk galt</Badge>;
  }
  if (item.status === "unsupported_scanned") {
    return <Badge variant="destructive">Kan ikke leses</Badge>;
  }
  return <Badge variant="secondary">Leser filen …</Badge>;
}
