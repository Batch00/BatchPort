const SESSION_URLS = [
  "/auth/v1/user",
  "/auth/v1/.well-known/jwks.json",
  "grant_type=refresh_token",
];

// supabase-js deletes the session when a token refresh fails with a 500 or a
// rate limit. Both are temporary, so report them as 503, which it retries.
export const sessionSafeFetch: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  const url = input instanceof Request ? input.url : String(input);

  if (
    (response.status === 429 || response.status >= 500) &&
    SESSION_URLS.some((part) => url.includes(part))
  ) {
    return new Response(null, { status: 503 });
  }
  return response;
};
