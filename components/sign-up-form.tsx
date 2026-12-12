"use client";

import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import {
  MESSAGE_GENERIC,
  MIN_PASSWORD_LENGTH,
  readAuthFields,
  submitSignUp,
  type SubmitResult,
} from "@/components/auth-messages";

export function SignUpForm({
  className,
  ...props
}: React.ComponentPropsWithoutRef<"div">) {
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const router = useRouter();
  // Guards against double submit while a request is in flight.
  const submitting = useRef(false);

  const handleSignUp = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting.current) return;
    // Story 5.5 (H1): the values come from the form itself, not from React
    // state, so a value set before hydration (iOS AutoFill, a password
    // manager) is submitted as shown.
    const { email, password, repeatPassword } = readAuthFields(e.currentTarget, [
      "email",
      "password",
      "repeatPassword",
    ]);
    submitting.current = true;
    setError(null);
    setIsLoading(true);

    let result: SubmitResult;
    try {
      result = await submitSignUp(createClient().auth, {
        email,
        password,
        repeatPassword,
      });
    } catch {
      result = { ok: false, error: MESSAGE_GENERIC };
    }

    if (result.ok) {
      // Stay busy (guard kept) until navigation finishes.
      router.push(result.redirect);
      router.refresh();
      return;
    }
    setError(result.error);
    submitting.current = false;
    setIsLoading(false);
  };

  return (
    <div className={cn("flex flex-col gap-6", className)} {...props}>
      <Card>
        <CardHeader>
          <h1 className="text-2xl font-semibold leading-none tracking-tight">Registrer deg</h1>
          <CardDescription>Lag en ny konto med e-post og passord.</CardDescription>
        </CardHeader>
        <CardContent>
          {/* method="post": a submit before hydration must never put the
              password in the URL (the inputs have names since Story 5.5). */}
          <form onSubmit={handleSignUp} method="post" noValidate>
            <div className="flex flex-col gap-6">
              <div className="grid gap-2">
                <Label htmlFor="email">E-post</Label>
                <Input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  placeholder="navn@eksempel.no"
                  required
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="password">Passord</Label>
                <Input
                  id="password"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={MIN_PASSWORD_LENGTH}
                  aria-describedby="password-hint"
                  name="password"
                />
                <p id="password-hint" className="text-sm text-muted-foreground">
                  Minst 8 tegn.
                </p>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="repeat-password">Gjenta passordet</Label>
                <Input
                  id="repeat-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  name="repeatPassword"
                />
              </div>
              {error && (
                <p role="alert" className="text-sm text-destructive-text">
                  {error}
                </p>
              )}
              <Button
                type="submit"
                className="w-full"
                aria-disabled={isLoading}
                aria-busy={isLoading}
              >
                {isLoading ? "Lager kontoen …" : "Registrer deg"}
              </Button>
            </div>
            <div className="mt-4 text-center text-sm">
              Har du allerede en konto?{" "}
              <Link href="/auth/login" className="underline underline-offset-4">
                Logg inn
              </Link>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
