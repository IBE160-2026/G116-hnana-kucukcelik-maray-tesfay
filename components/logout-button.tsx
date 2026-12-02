"use client";

import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { MESSAGE_GENERIC } from "@/components/auth-messages";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

export function LogoutButton() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  // Guards against repeat clicks while signing out.
  const busy = useRef(false);

  const logout = async () => {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    setIsLoading(true);

    let failed = false;
    try {
      const { error } = await createClient().auth.signOut();
      failed = !!error;
    } catch {
      failed = true;
    }

    if (failed) {
      // The session may still be alive, so stay on the page.
      setError(MESSAGE_GENERIC);
      busy.current = false;
      setIsLoading(false);
      return;
    }
    router.push("/auth/login");
    router.refresh();
  };

  return (
    <div className="flex items-center gap-2">
      {error && (
        <p role="alert" className="text-sm text-destructive-text">
          {error}
        </p>
      )}
      <Button
        variant="outline"
        onClick={logout}
        aria-disabled={isLoading}
        aria-busy={isLoading}
      >
        Logg ut
      </Button>
    </div>
  );
}
