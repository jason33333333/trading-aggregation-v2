type Props = { status?: string | null; label?: string };

const labels: Record<string, string> = {
  verified: "已验证",
  corroborated: "部分验证",
  partially_verified: "部分验证",
  under_review: "部分验证",
  unverified: "未验证",
  pending_staff_review: "未验证",
  pending: "未验证",
};

export default function VerificationStatusBadge({ status, label }: Props) {
  const key = String(status ?? "unverified").toLowerCase();
  const tone = key === "verified" ? "green" : ["corroborated", "partially_verified", "under_review"].includes(key) ? "yellow" : "red";
  const colors = tone === "green"
    ? { background: "#dcfce7", border: "#86efac", color: "#166534" }
    : tone === "yellow"
      ? { background: "#fef3c7", border: "#fcd34d", color: "#92400e" }
      : { background: "#fee2e2", border: "#fca5a5", color: "#991b1b" };
  return <span style={{ display: "inline-flex", alignItems: "center", padding: "0.2rem 0.55rem", border: `1px solid ${colors.border}`, borderRadius: 4, background: colors.background, color: colors.color, fontSize: "0.82rem", fontWeight: 600, lineHeight: 1.4, whiteSpace: "nowrap" }}>{label ?? labels[key] ?? "未验证"}</span>;
}
