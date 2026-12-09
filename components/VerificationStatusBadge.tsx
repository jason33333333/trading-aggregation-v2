type Props = { status?: string | null; label?: string };

const labels: Record<string, string> = {
  verified: "完全核验",
  corroborated: "部分核验",
  partially_verified: "部分核验",
  under_review: "部分核验",
  unverified: "未经核验",
  pending_staff_review: "未经核验",
  pending: "未经核验",
};

export default function VerificationStatusBadge({ status, label }: Props) {
  const key = String(status ?? "unverified").toLowerCase();
  const tone = key === "verified" ? "green" : ["corroborated", "partially_verified", "under_review"].includes(key) ? "yellow" : "red";
  const colors = tone === "green"
    ? { background: "#dcfce7", border: "#86efac", color: "#166534" }
    : tone === "yellow"
      ? { background: "#fef3c7", border: "#fcd34d", color: "#92400e" }
      : { background: "#fee2e2", border: "#fca5a5", color: "#991b1b" };
  return <span style={{ display: "inline-flex", alignItems: "center", padding: "0.2rem 0.55rem", border: `1px solid ${colors.border}`, borderRadius: 999, background: colors.background, color: colors.color, fontSize: "0.82rem", fontWeight: 600, lineHeight: 1.4, whiteSpace: "nowrap" }}>{label ?? labels[key] ?? "未经核验"}</span>;
}
