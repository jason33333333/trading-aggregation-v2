"use client";
export type AuditClientEvent = {
  eventType: "auth.login" | "auth.logout";
  module: "auth";
  action: "login" | "logout";
  status: "success" | "failure";
};
export async function recordAuditEvent(
  event: AuditClientEvent,
  accessToken: string | null,
): Promise<boolean> {
  if (!accessToken) return false;
  try {
    const response = await fetch("/api/audit-events", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      credentials: "same-origin",
      keepalive: true,
      body: JSON.stringify(event),
    });
    return response.ok;
  } catch {
    // Audit delivery is best-effort and must not block authentication.
    return false;
  }
}
