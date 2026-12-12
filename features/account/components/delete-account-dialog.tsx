"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";
import { isActionSessionExpired } from "@/lib/supabase/session-expired";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { deleteAccount } from "../delete-account-action";
import {
  DELETE_ACCOUNT_BUSY,
  DELETE_ACCOUNT_CANCEL,
  DELETE_ACCOUNT_CONFIRM,
  DELETE_ACCOUNT_DESCRIPTION,
  DELETE_ACCOUNT_DONE,
  DELETE_ACCOUNT_LOADING_EMAIL,
  DELETE_ACCOUNT_RETRY,
  DELETE_ACCOUNT_TITLE,
  DELETE_ACCOUNT_TRIGGER,
  MESSAGE_GENERIC,
  MESSAGE_SESSION_GONE,
  confirmLabel,
  emailMatches,
} from "../delete-messages";

// "Slett kontoen" in the header (Story 7.1, FR4; spec 7.1 5.2, Decisions 1,
// 2, 3, 7). Opening the dialog reads the student's email with the browser
// client and shows "Skriv inn {e-post} for å bekrefte"; "Slett kontoen" is
// aria-disabled until the typed text matches (trim, case-insensitive) and
// while the deletion runs ("Sletter …", the field readOnly). The server
// checks the email again (Decision 5). Errors stay inline in the open
// dialog, and the button works again (Decision 3). On success: the toast
// "Kontoen din og alt innholdet er slettet.", then /auth/login (Decision 2;
// the action has already cleared the session cookie). When the session is
// already gone (the action's sessionGone, or the proxy's 401
// session_expired), the dialog closes, "Du må logge inn på nytt." is shown as
// a toast and the student is sent to /auth/login too (review T1, T2/H1).
// Review T6/H3: a text field with inputMode email (an email field would turn
// an IDN domain into punycode). Review T7/H4: focus moves to the field when
// the email is ready, the loading line is a polite live region, and a failed
// lookup offers "Prøv igjen". The AppHeader stays a server component without
// data reads (5.3).

type EmailState = { status: "idle" | "loading" | "failed" } | { status: "ready"; email: string };

export function DeleteAccountDialog() {
  const router = useRouter();
  const inputId = useId();
  const errorId = useId();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState<EmailState>({ status: "idle" });
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const busy = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // Only the latest opening may set the email (a slow lookup from an earlier one is dropped).
  const lookup = useRef(0);

  const loadEmail = async () => {
    const id = ++lookup.current;
    setEmail({ status: "loading" });
    try {
      const { data, error: userError } = await createClient().auth.getUser();
      if (id !== lookup.current) return;
      const address = data.user?.email ?? "";
      setEmail(userError || address.length === 0 ? { status: "failed" } : { status: "ready", email: address });
    } catch {
      if (id === lookup.current) setEmail({ status: "failed" });
    }
  };

  useEffect(() => {
    if (open && email.status === "ready") inputRef.current?.focus();
  }, [open, email.status]);

  const onOpenChange = (next: boolean) => {
    if (busy.current) return;
    setOpen(next);
    setError(null);
    setTyped("");
    if (next) void loadEmail();
    else lookup.current++;
  };

  const matches = email.status === "ready" && emailMatches(typed, email.email);
  const disabled = !matches || isLoading;

  const confirm = async (event: React.MouseEvent<HTMLButtonElement>) => {
    // Keep the dialog open until the action has answered, so errors show here.
    event.preventDefault();
    if (busy.current || !matches) return;
    busy.current = true;
    setError(null);
    setIsLoading(true);
    let done: "deleted" | "session_gone" | null = null;
    try {
      const result = await deleteAccount(typed);
      if (result.ok) done = "deleted";
      else if (result.sessionGone) done = "session_gone";
      else setError(result.error);
    } catch (e) {
      if (isActionSessionExpired(e)) done = "session_gone";
      else setError(MESSAGE_GENERIC);
    } finally {
      busy.current = false;
      setIsLoading(false);
    }
    if (done !== null) {
      setOpen(false);
      toast(done === "deleted" ? DELETE_ACCOUNT_DONE : MESSAGE_SESSION_GONE);
      router.replace("/auth/login");
      router.refresh();
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogTrigger asChild>
        <Button variant="ghost" size="sm">
          {DELETE_ACCOUNT_TRIGGER}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader className="min-w-0">
          <AlertDialogTitle>{DELETE_ACCOUNT_TITLE}</AlertDialogTitle>
          <AlertDialogDescription>{DELETE_ACCOUNT_DESCRIPTION}</AlertDialogDescription>
        </AlertDialogHeader>
        {email.status === "ready" ? (
          <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor={inputId} className="break-words">
              {confirmLabel(email.email)}
            </Label>
            <Input
              ref={inputRef}
              id={inputId}
              type="text"
              inputMode="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoComplete="off"
              value={typed}
              readOnly={isLoading}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              onChange={(event) => setTyped(event.target.value)}
            />
          </div>
        ) : email.status === "failed" ? (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="text-sm text-destructive-text">
              {MESSAGE_GENERIC}
            </p>
            <Button type="button" variant="outline" size="sm" onClick={() => void loadEmail()}>
              {DELETE_ACCOUNT_RETRY}
            </Button>
          </div>
        ) : (
          <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
            {DELETE_ACCOUNT_LOADING_EMAIL}
          </p>
        )}
        {error && (
          <p id={errorId} role="alert" className="text-sm text-destructive-text">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{DELETE_ACCOUNT_CANCEL}</AlertDialogCancel>
          <AlertDialogAction onClick={confirm} aria-disabled={disabled} aria-busy={isLoading}>
            {isLoading ? DELETE_ACCOUNT_BUSY : DELETE_ACCOUNT_CONFIRM}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
