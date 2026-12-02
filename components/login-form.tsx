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
  loginErrorMessage,
  readAuthFields,
  submitLogin,
  type SubmitResult,
} from "@/components/auth-messages";

export function LoginForm({
  className,
  ...props
}: React.ComponentPropsWithoutRef<"div">) {
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const router = useRouter();
  // Guards against double submit while a request is in flight.
  const submitting = useRef(false);

  const handleLogin = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting.current) return;
    // Story 5.5 (H1): the values come from the form itself, not from React
    // state, so a value set before hydration (iOS AutoFill, a password
    // manager) is submitted as shown.
    const { email, password } = readAuthFields(e.currentTarget, ["email", "password"]);
    submitting.current = true;
    setError(null);
    setIsLoading(true);

    let result: SubmitResult;
    try {
      result = await submitLogin(createClient().auth, { email, password });
    } catch {
      result = { ok: false, error: loginErrorMessage() };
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
          <h1 className="text-2xl font-semibold leading-none tracking-tight">Logg inn</h1>
          <CardDescription>
            Skriv inn e-post og passord for å logge inn.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {/* method="post": a submit before hydration must never put the
              password in the URL (the inputs have names since Story 5.5). */}
          <form onSubmit={handleLogin} method="post" noValidate>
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
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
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
                {isLoading ? "Logger inn …" : "Logg inn"}
              </Button>
            </div>
            <div className="mt-4 text-center text-sm">
              Har du ikke konto?{" "}
              <Link
                href="/auth/sign-up"
                className="underline underline-offset-4"
              >
                Registrer deg
              </Link>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
