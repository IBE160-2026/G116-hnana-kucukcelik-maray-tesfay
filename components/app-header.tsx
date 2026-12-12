import { LogoutButton } from "@/components/logout-button";
import { DeleteAccountDialog } from "@/features/account";
import { ThemeSwitcher } from "@/components/theme-switcher";
import Link from "next/link";

/** The header on every logged-in page. */
export function AppHeader() {
  return (
    <header className="w-full border-b border-b-foreground/10">
      <div className="mx-auto flex h-16 w-full max-w-5xl items-center justify-between gap-4 px-4">
        <Link href="/courses" className="font-semibold">
          AI Study Buddy
        </Link>
        <div className="flex items-center gap-2">
          <ThemeSwitcher />
          {/* Story 7.1 (spec 7.1 Decision 1): next to the theme switcher and "Logg ut". */}
          <DeleteAccountDialog />
          <LogoutButton />
        </div>
      </div>
    </header>
  );
}
