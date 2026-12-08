import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

function redirectToLogin(origin: string, reason: "missing_code" | "callback_failed") {
  const destination = new URL("/login", origin);
  destination.searchParams.set("auth", reason);
  return NextResponse.redirect(destination, {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);

  // Supabase may return an OAuth/email-confirmation error instead of a code.
  // Never reflect provider-supplied error text into the page or URL.
  if (searchParams.has("error") || searchParams.has("error_description")) {
    return redirectToLogin(origin, "callback_failed");
  }

  const code = searchParams.get("code");
  if (!code) {
    return redirectToLogin(origin, "missing_code");
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      console.error("[auth callback] code exchange failed", {
        name: error.name,
        status: error.status,
        code: error.code,
      });
      return redirectToLogin(origin, "callback_failed");
    }
  } catch (error) {
    console.error("[auth callback] unexpected failure", error);
    return redirectToLogin(origin, "callback_failed");
  }

  return NextResponse.redirect(new URL("/forum", origin), {
    headers: { "Cache-Control": "no-store" },
  });
}
