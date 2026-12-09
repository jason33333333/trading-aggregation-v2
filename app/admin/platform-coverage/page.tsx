import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { PlatformCoverage } from "@/components/PlatformCoverage";

export default async function PlatformCoveragePage() {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await db.from("profiles").select("role,account_status").eq("id",user.id).maybeSingle();
  if (!profile || !["admin","moderator"].includes(profile.role) || profile.account_status !== "active") redirect("/platforms");

  const [{data:platforms,error:platformError},{data:evidence,error:evidenceError},{data:regulatoryRecords,error:regulatoryError}] = await Promise.all([
    db.from("platforms").select("id,name,name_en,slug,category,region,website_url,description_zh,verification_status,published").order("name").limit(1000),
    db.from("platform_evidence").select("platform_id,evidence_type,verification_status").limit(10000),
    db.from("platform_regulatory_records").select("platform_id,verification_status").limit(10000)
  ]);
  return <main className="container content-page">
    <p><a href="/admin">← 返回管理控制台</a></p>
    <div className="admin-heading"><div><span className="section-kicker">PLATFORM DATA QUALITY</span><h1>平台资料完整度工作台</h1><p className="muted">按证据类别识别资料缺口，优先安排核验与补采。完整度不是平台评分，也不代表推荐。</p></div><span className="tag">授权人员专用</span></div>
    {platformError&&<div className="notice">读取平台资料失败：{platformError.message}</div>}{regulatoryError&&<div className="notice">读取监管登记资料失败：{regulatoryError.message}</div>}
    {evidenceError&&<div className="notice">读取证据列表失败：{evidenceError.message}</div>}
    {!platformError&&!evidenceError&&!regulatoryError&&<PlatformCoverage platforms={platforms??[]} evidence={evidence??[]} regulatoryRecords={regulatoryRecords??[]}/>}
  </main>;
}
