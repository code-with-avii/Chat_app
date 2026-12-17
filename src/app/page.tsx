// src/app/page.tsx
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Bricolage_Grotesque } from "next/font/google";
import {
  ArrowRight,
  ImageIcon,
  MessageCircle,
  ShieldCheck,
  Users,
  Zap,
} from "lucide-react";

import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { getSession } from "@/lib/session";
import { ChatDemo } from "@/features/landing/components/ChatDemo";

const APP_NAME = "Relay";

const display = Bricolage_Grotesque({
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: `${APP_NAME}: real-time messaging`,
  description:
    "Send messages, photos and replies that arrive the moment you hit send. See who's online and who's typing.",
};

const features = [
  {
    icon: Zap,
    title: "Delivered instantly",
    body: "Messages reach the other person the moment you send them, with delivery and read ticks so you always know where they stand.",
  },
  {
    icon: Users,
    title: "Presence and typing",
    body: "See who is online and who is typing right now, across every tab and device they have open.",
  },
  {
    icon: ImageIcon,
    title: "Photos without the wait",
    body: "Drop in or paste an image. It's resized before upload, so it sends fast even on a slow connection.",
  },
  {
    icon: ShieldCheck,
    title: "Only for the people in it",
    body: "Every conversation is checked against its members on every message. Nobody reads a chat they aren't part of.",
  },
];

export default async function Home() {
  // Signed-in users skip the landing page
  const session = await getSession();
  if (session?.user) {
    const user = session.user as { onboarded?: boolean };
    if (user.onboarded === false) {
      redirect("/onboarding");
    } else {
      redirect("/chat");
    }
  }

  return (
    <div className="min-h-dvh bg-[#F4F6FA] text-[#0E1626] dark:bg-[#0A111E] dark:text-[#EEF1F8]">
      {/* Header */}
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
        <Link
          href="/"
          className={cn(
            "flex items-center gap-2 text-lg font-semibold tracking-tight",
            display.className
          )}
        >
          <span className="flex size-8 items-center justify-center rounded-lg bg-[#2B44FF] text-white">
            <MessageCircle className="size-4" aria-hidden />
          </span>
          {APP_NAME}
        </Link>

        <nav className="flex items-center gap-2" aria-label="Account">
          <Link
            href="/login"
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            Sign in
          </Link>
          <Link
            href="/login"
            className={cn(
              buttonVariants({ size: "sm" }),
              "bg-[#2B44FF] text-white hover:bg-[#2339D6]"
            )}
          >
            Get started
          </Link>
        </nav>
      </header>

      <main>
        {/* Hero */}
        <section className="mx-auto grid w-full max-w-6xl items-center gap-12 px-5 pb-20 pt-10 sm:px-8 lg:grid-cols-[1.1fr_0.9fr] lg:gap-8 lg:pb-28 lg:pt-20">
          <div>
            <h1
              className={cn(
                "max-w-xl text-4xl font-semibold leading-[1.05] tracking-tight sm:text-6xl",
                display.className
              )}
            >
              Conversations that arrive the moment you send them.
            </h1>
            <p className="mt-6 max-w-md text-lg leading-8 text-[#0E1626]/70 dark:text-[#EEF1F8]/70">
              Chat one-to-one or in groups. See who is online, who is typing,
              and when your message has been read.
            </p>

            <div className="mt-9 flex flex-col gap-3 sm:flex-row">
              <Link
                href="/login"
                className={cn(
                  buttonVariants({ size: "lg" }),
                  "h-12 gap-2 bg-[#2B44FF] px-6 text-base text-white hover:bg-[#2339D6]"
                )}
              >
                Get started
                <ArrowRight className="size-4" aria-hidden />
              </Link>
              <Link
                href="/login"
                className={cn(
                  buttonVariants({ variant: "outline", size: "lg" }),
                  "h-12 px-6 text-base"
                )}
              >
                I already have an account
              </Link>
            </div>
          </div>

          <div className="flex justify-center lg:justify-end">
            <ChatDemo />
          </div>
        </section>

        {/* Features: a ruled list */}
        <section
          aria-labelledby="features-heading"
          className="border-t border-[#0E1626]/10 bg-white dark:border-white/10 dark:bg-[#0E1626]"
        >
          <div className="mx-auto w-full max-w-6xl px-5 py-16 sm:px-8 lg:py-20">
            <h2
              id="features-heading"
              className={cn(
                "max-w-md text-3xl font-semibold tracking-tight sm:text-4xl",
                display.className
              )}
            >
              Built for talking, not for settings.
            </h2>

            <dl className="mt-12 grid gap-x-12 gap-y-10 sm:grid-cols-2">
              {features.map(({ icon: Icon, title, body }) => (
                <div
                  key={title}
                  className="border-t border-[#0E1626]/15 pt-5 dark:border-white/15"
                >
                  <dt className="flex items-center gap-3 text-lg font-semibold">
                    <Icon className="size-5 text-[#2B44FF] dark:text-[#9DB0FF]" aria-hidden />
                    {title}
                  </dt>
                  <dd className="mt-2 max-w-md leading-7 text-[#0E1626]/70 dark:text-[#EEF1F8]/70">
                    {body}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* Closing CTA */}
        <section className="mx-auto w-full max-w-6xl px-5 py-16 sm:px-8 lg:py-20">
          <div className="flex flex-col items-start justify-between gap-6 sm:flex-row sm:items-center">
            <h2
              className={cn(
                "max-w-md text-3xl font-semibold tracking-tight",
                display.className
              )}
            >
              Your first message is a minute away.
            </h2>
            <Link
              href="/login"
              className={cn(
                buttonVariants({ size: "lg" }),
                "h-12 gap-2 bg-[#2B44FF] px-6 text-base text-white hover:bg-[#2339D6]"
              )}
            >
              Get started
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#0E1626]/10 dark:border-white/10">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-6 text-sm text-[#0E1626]/60 sm:px-8 dark:text-[#EEF1F8]/60">
          <span>
            © {new Date().getFullYear()} {APP_NAME}
          </span>
          <div className="flex gap-5">
            <Link href="/login" className="hover:underline">
              Sign in
            </Link>
            <Link href="/login" className="hover:underline">
              Get started
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
