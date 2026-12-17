// src/proxy.ts
import { NextResponse, type NextRequest } from "next/server";

/**
 * Validates that a ?next= param is a safe same-origin path:
 * must start with "/" and not with "//" (which would be a protocol-relative URL).
 */
function isSafeNext(value: string | null): value is string {
  return (
    typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.startsWith("/\\")
  );
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  const sessionCookie =
    request.cookies.get("better-auth.session_token") ||
    request.cookies.get("__Secure-better-auth.session_token");

  const isAuthenticated = !!sessionCookie?.value;

  const isGuestOnlyRoute =
    pathname.startsWith("/login") ||
    pathname.startsWith("/register") ||
    pathname.startsWith("/verify");

  // Signed-in users should not see login/verify/register or landing page
  if (isAuthenticated && (isGuestOnlyRoute || pathname === "/")) {
    const targetUrl = new URL("/chat", request.url);
    const refToken = request.nextUrl.searchParams.get("ref");
    if (refToken && /^[a-f0-9]{32,128}$/i.test(refToken)) {
      targetUrl.searchParams.set("ref", refToken);
    }
    return NextResponse.redirect(targetUrl);
  }

  // Public landing page always accessible for unauthenticated
  if (pathname === "/") {
    return NextResponse.next();
  }

  // Protect chat and onboarding routes: redirect unauthenticated requests to /login
  if ((pathname.startsWith("/chat") || pathname.startsWith("/onboarding")) && !isAuthenticated) {
    const loginUrl = new URL("/login", request.url);
    // Only propagate ?next= for deep-linked chat paths, not the root /chat
    if (pathname !== "/chat") {
      loginUrl.searchParams.set("next", pathname);
    }
    return NextResponse.redirect(loginUrl);
  }

  // For the final redirect after login, validate ?next= server-side
  // (The login/verify/onboarding pages will also re-validate client-side)
  if (isGuestOnlyRoute || pathname.startsWith("/onboarding")) {
    const next = request.nextUrl.searchParams.get("next");
    if (next !== null && !isSafeNext(next)) {
      // Strip the malformed next param and continue
      const cleaned = new URL(request.url);
      cleaned.searchParams.delete("next");
      return NextResponse.redirect(cleaned);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for:
     * - api/auth (Better Auth handler)
     * - api/socket (WebSocket upgrade & handshake)
     * - _next/static (static asset chunks)
     * - _next/image (Next image optimization)
     * - favicon.ico, images, and public assets
     */
    "/((?!api/auth|api/socket|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
