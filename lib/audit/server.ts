import "server-only";

type AuditStatus = "started" | "success" | "failure" | "partial";
type AuditActor = "user" | "admin" | "moderator";

type AuditEventInput = {
  eventType: string;
  actorId: string;
  actorType: AuditActor;
  module: string;
  action: string;
  targetType?: string;
  targetId?: string;
  status: AuditStatus;
  durationMs?: number;
  correlationId?: string;
  environment?: string;
  metadata?: Record<string, string | number | boolean | null>;
  errorCode?: string;
};

type AuditDb = {
  from: (table: "audit_events") => {
    insert: (value: Record<string, unknown>) => Promise<{ error: { code?: string } | null }>;
  };
};

const BLOCKED_METADATA_KEY = /(email|password|token|secret|cookie|authorization|prompt|content|body|ip|user.?agent|phone|address)/i;

export async function recordServerAuditEvent(db: unknown, event: AuditEventInput): Promise<boolean> {
  if (!/^[a-z][a-z0-9_.-]{1,79}$/.test(event.eventType)
    || !/^[a-z][a-z0-9_-]{1,79}$/.test(event.module)
    || !/^[a-z][a-z0-9_-]{1,119}$/.test(event.action)
    || !event.actorId
    || !["user", "admin", "moderator"].includes(event.actorType)) return false;

  const metadata = Object.fromEntries(
    Object.entries(event.metadata ?? {})
      .filter(([key, value]) => !BLOCKED_METADATA_KEY.test(key)
        && /^[a-z][a-z0-9_-]{0,39}$/i.test(key)
        && (value === null || typeof value === "boolean" || typeof value === "number" || typeof value === "string"))
      .slice(0, 12)
      .map(([key, value]) => [key, typeof value === "string" ? value.slice(0, 120) : value])
  );

  try {
    const client = db as AuditDb;
    const { error } = await client.from("audit_events").insert({
      event_type: event.eventType,
      actor_id: event.actorId,
      actor_type: event.actorType,
      module: event.module,
      action: event.action,
      target_type: event.targetType?.slice(0, 80) ?? null,
      target_id: event.targetId?.slice(0, 120) ?? null,
      status: event.status,
      duration_ms: Number.isFinite(event.durationMs) ? Math.max(0, Math.floor(event.durationMs!)) : null,
      correlation_id: event.correlationId?.slice(0, 120) ?? null,
      environment: event.environment ?? (process.env.NODE_ENV === "production" ? "production" : "development"),
      metadata,
      error_code: event.errorCode?.replace(/[^A-Z0-9_.-]/gi, "_").slice(0, 80) ?? null,
    });
    if (error) {
      console.error("[audit] event insert failed", { code: error.code ?? "UNKNOWN", eventType: event.eventType });
      return false;
    }
    return true;
  } catch {
    console.error("[audit] event insert threw", { eventType: event.eventType });
    return false;
  }
}
