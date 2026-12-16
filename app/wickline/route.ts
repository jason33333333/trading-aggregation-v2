import { createWicklineEntryRedirect } from "@/lib/wickline-entry-redirect.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Keep the legacy entry URL working while Cloudflare serves the staged static app.
export async function GET(request: Request) {
  return createWicklineEntryRedirect(request);
}

export async function HEAD(request: Request) {
  return createWicklineEntryRedirect(request);
}
