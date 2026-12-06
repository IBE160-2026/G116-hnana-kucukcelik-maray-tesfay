import type { Metadata } from "next";
import { Geist } from "next/font/google";
import { ThemeProvider } from "next-themes";
import { Suspense } from "react";
import { Toaster } from "@/components/ui/sonner";
import { QaSessionReset } from "@/features/qa";
import "./globals.css";

// Production uses the stable production domain; previews fall back to their
// per-deploy URL, local development to localhost.
const productionHost =
  process.env.VERCEL_ENV === "production" ? process.env.VERCEL_PROJECT_PRODUCTION_URL : undefined;
const host = productionHost || process.env.VERCEL_URL;
const defaultUrl = host ? `https://${host}` : "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(defaultUrl),
  title: "AI Study Buddy",
  description: "Last opp pensum og øv med oppsummeringer, flashcards og quiz.",
};

const geistSans = Geist({
  variable: "--font-geist-sans",
  display: "swap",
  subsets: ["latin"],
});

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="nb" suppressHydrationWarning>
      <body className={`${geistSans.className} antialiased`}>
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          {children}
          <Toaster />
          {/* Spec 6, Decision 5: empties the Q&A Session when the path leaves its Document. */}
          <Suspense fallback={null}>
            <QaSessionReset />
          </Suspense>
        </ThemeProvider>
      </body>
    </html>
  );
}
