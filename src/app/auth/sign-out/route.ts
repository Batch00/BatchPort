import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// POST /auth/sign-out
// Ends this app's session on this device and returns to the landing page,
// whatever Supabase does: if revoking the session fails or stalls, the auth
// cookies are cleared anyway, so a reload stays signed out.
//
// A route rather than a server action because an action is a POST to the page
// it was submitted from, and the proxy refreshes the session on that request
// first. With Supabase down, that refresh hangs or redirects before the action
// runs, and the cookies survive. The proxy lets this path straight through.

const REVOKE_TIMEOUT_MS = 3000;

// scope: "local" ends this session only. Every Batch App shares one Supabase
// user, and the default scope is "global", which would sign that user out of
// every app on every device.
async function revokeSession(
  request: NextRequest,
  url: string,
  key: string,
): Promise<void> {
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      // Never written back: a refresh made on the way to signing out must not
      // reach the browser and undo the deletions below.
      setAll: () => {},
    },
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("timed out")),
      REVOKE_TIMEOUT_MS,
    );
  });
  try {
    const { error } = await Promise.race([
      supabase.auth.signOut({ scope: "local" }),
      timeout,
    ]);
    if (error) throw error;
  } catch (error) {
    console.error(
      "sign-out: session not revoked, clearing cookies only:",
      error instanceof Error ? error.message : "unknown error",
    );
  } finally {
    clearTimeout(timer);
  }
}

// The session cookie (whole or in .0, .1 chunks) and the PKCE verifier, under
// the name supabase-js derives from the project URL. Nothing else is touched.
function isAuthCookie(name: string, supabaseUrl: string): boolean {
  const base = `sb-${new URL(supabaseUrl).hostname.split(".")[0]}-auth-token`;
  return (
    name === base ||
    name.startsWith(`${base}.`) ||
    name.startsWith(`${base}-code-verifier`)
  );
}

export async function POST(request: NextRequest) {
  // Server actions reject cross-site posts; a route has to do it itself, or
  // any page could sign the visitor out.
  const origin = request.headers.get("origin");
  const host =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (origin && (!URL.canParse(origin) || new URL(origin).host !== host)) {
    return new NextResponse(null, { status: 403 });
  }

  // 303 so the browser follows with a GET.
  const response = new NextResponse(null, {
    status: 303,
    headers: { Location: "/" },
  });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return response;

  await revokeSession(request, url, key);

  for (const { name } of request.cookies.getAll()) {
    if (isAuthCookie(name, url)) {
      response.cookies.set(name, "", { path: "/", maxAge: 0, sameSite: "lax" });
    }
  }
  return response;
}
