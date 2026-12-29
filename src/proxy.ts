import { createServerClient } from "@supabase/ssr";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

import { sessionSafeFetch } from "@/utils/supabase/fetch";

// Refreshes the Supabase auth session on every matched request and forwards
// the rotated auth cookies to both the request and the response. After the
// refresh it enforces route protection: unauthenticated users are kept out of
// app routes, and authenticated users skip the landing page.
//
// Naming note: Next.js 16 renamed the "middleware" file convention to "proxy".
// This file is the former src/middleware.ts.

// supabase-js retries a failed refresh for up to 30 seconds. Stop waiting well
// before the hosting limit for the proxy.
const SESSION_CHECK_TIMEOUT_MS = 5000;

// Routes reachable without a session. Everything else requires authentication.
const PUBLIC_ROUTES = [
  "/",
  "/auth/callback",
  "/auth/setup-password",
  "/demo",
  // The offline shell. It has to be reachable with no session because the
  // service worker precaches it and serves it when a navigation fails: a
  // redirect cannot be cached, and a page that redirects is not a fallback.
  // It reads nothing from the server, only this device's own stored snapshot.
  "/offline",
];

function isPublicRoute(pathname: string): boolean {
  // Geocoding endpoints are public so they can serve the landing-page typeahead.
  if (pathname.startsWith("/api/geocode/")) return true;
  // Photo endpoints (Wikimedia lookup and image proxy) are public so the
  // suggestion flow and proxied images load without a session.
  if (pathname.startsWith("/api/photos")) return true;
  // Discovery endpoints serve reference data only (country info, top cities)
  // and back the demo/landing surfaces eventually, so they need no session.
  if (pathname.startsWith("/api/discover/")) return true;
  // Observed weather is reference data for a coordinate and a past date range,
  // with no user state in the request or the response. It has to be public for
  // the demo and share surfaces to render the same "while you were here" line.
  if (pathname.startsWith("/api/weather/")) return true;
  // Public share profiles (read-only, RLS-gated by is_shared) need no session.
  if (pathname.startsWith("/share")) return true;
  return PUBLIC_ROUTES.includes(pathname);
}

export async function proxy(request: NextRequest) {
  // Signing out must work while Supabase is failing or stalled, so it skips the
  // refresh below. The route clears the auth cookies itself.
  if (request.nextUrl.pathname === "/auth/sign-out") {
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  // Until Supabase is configured (no env vars yet), skip the session refresh so
  // the app shell still renders. Auth simply stays signed out.
  if (!supabaseUrl || !supabaseKey) {
    return response;
  }

  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    db: { schema: "batchport" },
    global: { fetch: sessionSafeFetch },
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value),
        );
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options),
        );
      },
    },
  });

  // Important: call getUser() right after creating the client and do not run
  // other logic in between. getUser() revalidates the token and triggers the
  // cookie rotation handled by setAll above. null means the check timed out.
  const check = await Promise.race([
    supabase.auth.getUser(),
    new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), SESSION_CHECK_TIMEOUT_MS),
    ),
  ]);

  const { pathname } = request.nextUrl;

  // Carry any rotated auth cookies onto another response so the refresh is not
  // lost.
  function withAuthCookies(other: NextResponse) {
    response.cookies.getAll().forEach((cookie) => {
      other.cookies.set(cookie);
    });
    return other;
  }

  function redirectTo(path: string) {
    const url = request.nextUrl.clone();
    url.pathname = path;
    url.search = "";
    return withAuthCookies(NextResponse.redirect(url));
  }

  // A temporary error is not a sign-out, so never treat it as one. "/" is
  // included because the installed app opens there. A visitor with no session
  // never gets here: there is nothing to check.
  if (!check || isAuthRetryableFetchError(check.error)) {
    if (isPublicRoute(pathname) && pathname !== "/") return response;

    // Pages get the retry screen at the same address. Fetches get a plain 503,
    // which makes Next.js reload the page in full. Accept tells them apart, not
    // sec-fetch-dest, which the service worker can change on a navigation.
    if (request.headers.get("accept")?.includes("text/html")) {
      return withAuthCookies(
        NextResponse.rewrite(new URL("/cant-connect", request.url)),
      );
    }
    return withAuthCookies(
      NextResponse.json({ error: "Can't connect, try again" }, { status: 503 }),
    );
  }

  const { user } = check.data;

  // Unauthenticated visitor on a protected route: send them to the landing page.
  if (!user && !isPublicRoute(pathname)) {
    return redirectTo("/");
  }

  // Authenticated user on the landing page: skip it and go straight to the app.
  if (user && pathname === "/") {
    return redirectTo("/dashboard");
  }

  return response;
}

export const config = {
  matcher: [
    // Run on every path except Next.js internals, the service worker and
    // manifest, and static assets. The map's basemap and data live under
    // /styles and /data; they must be excluded too, otherwise route protection
    // redirects those fetches to / and the globe fails to load its style.
    "/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|icons/|styles/|data/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
