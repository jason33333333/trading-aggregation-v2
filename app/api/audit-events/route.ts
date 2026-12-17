import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
const ALLOWED = new Set(["auth.login", "auth.logout"]);
export async function POST(request: Request) {
  try {
    const db = await createClient();
    const { data: { user }, error: authError } = await db.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    const body = await request.json() as Record<string, unknown>;
    const eventType = typeof body.eventType === "string" ? body.eventType : "";
    const moduleName = typeof body.module === "string" ? body.module : "";
    const action = typeof body.action === "string" ? body.action : "";
    const status = body.status === "failure" ? "failure" : body.status === "success" ? "success" : "";
    if (!ALLOWED.has(eventType) || moduleName !== "auth" || !["login","logout"].includes(action) || !status ||
      (eventType === "auth.login" && action !== "login") || (eventType === "auth.logout" && action !== "logout")) {
      return NextResponse.json({ error: "Invalid audit event" }, { status: 400 });
    }
    const { data: profile } = await db.from("profiles").select("role,account_status").eq("id", user.id).maybeSingle();
    const actorType = profile?.account_status === "active" && ["admin","moderator"].includes(profile.role) ? profile.role : "user";
    const { error } = await db.from("audit_events").insert({
      event_type: eventType, actor_id: user.id, actor_type: actorType, module: "auth",
      action, status, environment: process.env.NODE_ENV === "production" ? "production" : "development", metadata: {},
    });
    if (error) {
      console.error("[audit] event insert failed", { code: error.code });
      return NextResponse.json({ error: "Audit event could not be stored" }, { status: 503 });
    }
    return NextResponse.json({ recorded: true }, { status: 202, headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Invalid audit event" }, { status: 400 });
  }
}
