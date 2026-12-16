/**
 * Build a cache-busted redirect to the staged Wickline entry document.
 * Use a fresh Response so its headers remain mutable/valid in Workers.
 */
export function createWicklineEntryRedirect(request, timestamp = Date.now()) {
  const url = new URL(request.url);
  url.pathname = "/wickline/index.html";
  url.searchParams.set("__ta_entry", String(timestamp));
  return new Response(null, {
    status: 307,
    headers: {
      Location: url.toString(),
      "Cache-Control": "no-store, max-age=0",
    },
  });
}
