// src/app/providers.tsx
"use client";

import * as React from "react";
import { Provider } from "react-redux";
import { makeStore } from "@/store";
import { useAppDispatch } from "@/store/hooks";
import { socketConnect, socketDisconnect } from "@/store/socketMiddleware";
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
