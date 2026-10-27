"use client";

import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import {
  MESSAGE_GENERIC,
  MIN_PASSWORD_LENGTH,
  submitSignUp,
  type SubmitResult,
} from "@/components/auth-messages";

export function SignUpForm({
  className,
  ...props
}: React.ComponentPropsWithoutRef<"div">) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [repeatPassword, setRepeatPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const router = useRouter();
  // Guards against double submit while a request is in flight.
  const submitting = useRef(false);

  const handleSignUp = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting.current) return;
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
          <CardTitle className="text-2xl">Registrer deg</CardTitle>
          <CardDescription>Lag en ny konto med e-post og passord.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSignUp} noValidate>
            <div className="flex flex-col gap-6">
              <div className="grid gap-2">
                <Label htmlFor="email">E-post</Label>
                <Input
                  id="email"
                  type="email"
                  autoComplete="email"
                  placeholder="navn@eksempel.no"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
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
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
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
                  value={repeatPassword}
                  onChange={(e) => setRepeatPassword(e.target.value)}
                />
              </div>
              {error && (
                <p role="alert" className="text-sm text-destructive">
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
