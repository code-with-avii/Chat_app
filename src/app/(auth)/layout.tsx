import type { ReactNode } from "react";
import Link from "next/link";
import { MessageCircle } from "lucide-react";

interface AuthLayoutProps {
  children: ReactNode;
}

export default function AuthLayout({ children }: AuthLayoutProps) {
  return (
    <div className="min-h-dvh flex flex-col items-center justify-center p-4 sm:p-6 bg-[#F4F6FA] dark:bg-[#0A111E] text-foreground">
      <div className="w-full max-w-md space-y-6">
        {/* Brand Header */}
        <header className="flex flex-col items-center text-center space-y-2">
          <Link
            href="/"
            className="flex items-center gap-2 group outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xl"
            aria-label="Relay Home"
          >
            <div className="size-11 rounded-xl bg-[#2B44FF] text-white flex items-center justify-center shadow-md group-hover:bg-[#2339D6] transition-colors">
              <MessageCircle className="size-5.5" aria-hidden="true" />
            </div>
            <span className="text-xl font-bold tracking-tight text-[#0E1626] dark:text-[#EEF1F8]">
              Relay
            </span>
          </Link>
        </header>

        {/* Centered Auth Card */}
        <section
          aria-label="Authentication"
          className="rounded-2xl border border-[#0E1626]/10 bg-white p-6 sm:p-8 shadow-sm dark:border-white/10 dark:bg-[#0E1626]"
        >
          {children}
        </section>

        {/* Footer Links */}
        <footer className="text-center text-xs text-muted-foreground space-x-4">
          <Link href="/" className="hover:underline">
            Home
          </Link>
          <span>•</span>
          <Link href="/login" className="hover:underline">
            Sign in
          </Link>
          <span>•</span>
          <span>Fast, secure, real-time messaging</span>
        </footer>
      </div>
    </div>
  );
}
