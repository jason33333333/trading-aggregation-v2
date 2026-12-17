"use client";
export type AuditClientEvent = {
  eventType: "auth.login" | "auth.logout";
  module: "auth";
  action: "login" | "logout";
  status: "success" | "failure";
};
export async function recordAuditEvent(event: AuditClientEvent): Promise<void> {
  try {
    await fetch("/api/audit-events", {
      method: "POST", headers: { "Content-Type": "application/json" },
      credentials: "same-origin", keepalive: true, body: JSON.stringify(event),
    });
  } catch {
    // Audit delivery is best-effort and must not block authentication.
  }
}
