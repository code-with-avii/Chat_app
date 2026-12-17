// src/app/providers.tsx
"use client";

import * as React from "react";
import { Provider } from "react-redux";
import { makeStore } from "@/store";
import { useAppDispatch } from "@/store/hooks";
import { socketConnect, socketDisconnect } from "@/store/socketMiddleware";
import { fetchConversationsThunk } from "@/features/conversations/conversationsSlice";
import {
  clearInviteRef,
  getInviteRef,
  isValidInviteRefToken,
} from "@/features/auth/invite-ref";
import { authClient } from "@/lib/auth-client";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/sonner";

function SocketBootstrap() {
  const dispatch = useAppDispatch();
  const { data: session, isPending } = authClient.useSession();

  React.useEffect(() => {
    if (session?.user) {
      dispatch(socketConnect({ userId: session.user.id }));
    } else if (!isPending && !session?.user) {
      dispatch(socketDisconnect());
    }

    return () => {
      dispatch(socketDisconnect());
    };
  }, [session?.user, isPending, dispatch]);

  React.useEffect(() => {
    if (!session?.user?.id || typeof window === "undefined") return;

    const url = new URL(window.location.href);
    const refFromUrl = url.searchParams.get("ref");
    const token = isValidInviteRefToken(refFromUrl)
      ? refFromUrl
      : getInviteRef();

    if (!token) return;

    let cancelled = false;
    fetch("/api/invites/accept", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        clearInviteRef();
        if (refFromUrl) {
          url.searchParams.delete("ref");
          window.history.replaceState({}, "", url.pathname + url.search + url.hash);
        }
        if (data?.acceptedCount > 0) {
          dispatch(fetchConversationsThunk());
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [session?.user?.id, dispatch]);

  return null;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [store] = React.useState(() => makeStore());

  return (
    <Provider store={store}>
      <ThemeProvider
        attribute="class"
        defaultTheme="system"
        enableSystem
        disableTransitionOnChange
      >
        <SocketBootstrap />
        {children}
        <Toaster position="top-right" richColors />
      </ThemeProvider>
    </Provider>
  );
}
