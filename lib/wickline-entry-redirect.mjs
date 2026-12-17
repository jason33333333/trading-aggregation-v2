/**
 * Redirect to the canonical staged Wickline index document.
 * Both the redirect and the final asset are no-store, so a query-string cache
 * buster is unnecessary and must not alter the static asset lookup key.
 */
export function createWicklineEntryRedirect(request) {
  const url = new URL(request.url);
  url.pathname = "/wickline/index.html";
  return new Response(null, {
    status: 307,
    headers: {
      Location: url.toString(),
      "Cache-Control": "no-store, max-age=0",
    },
  });
}
