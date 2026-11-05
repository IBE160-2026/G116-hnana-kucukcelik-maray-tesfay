"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { useId, useState } from "react";
import { MESSAGE_NOTICE_REQUIRED } from "../notice";
import { NoticeDialog } from "./notice-dialog";

/**
 * The upload dropzone behind the Processing Notice (FR8, UX-DR9). Disabled
 * until the student has acknowledged the notice. Once enabled it is still a
 * shell: Story 1.4 adds file selection and upload.
 */
export function UploadArea({ acknowledged }: { acknowledged: boolean }) {
  const lineId = useId();
  const [isAcknowledged, setIsAcknowledged] = useState(acknowledged);

  return (
    <div className="flex flex-col gap-3">
      <Card
        className={cn(
          "flex flex-col items-center justify-center gap-3 border-dashed px-6 py-12 text-center shadow-none",
          !isAcknowledged && "opacity-50",
        )}
      >
        {/* Inert in both states until Story 1.4: no file is selected or sent. */}
        <Button
          type="button"
          aria-disabled={!isAcknowledged || undefined}
          aria-describedby={lineId}
        >
          Velg filer
        </Button>
      </Card>
      {/* Outside the dimmed Card so the explanation keeps full contrast. */}
      <p id={lineId} className="text-sm text-muted-foreground">
        {isAcknowledged ? "Opplasting kommer snart." : MESSAGE_NOTICE_REQUIRED}
      </p>
      <NoticeDialog
        acknowledged={isAcknowledged}
        onAcknowledged={() => setIsAcknowledged(true)}
      />
    </div>
  );
}
