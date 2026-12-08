import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

async function requireStaff() {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await db.from("profiles").select("role,account_status").eq("id", user.id).maybeSingle();
  if (!profile || !["admin", "moderator"].includes(profile.role) || profile.account_status !== "active") redirect("/platforms");
  return { db, user };
}

async function createPlatform(formData: FormData) {
  "use server";
  const { db, user } = await requireStaff();
  const name = String(formData.get("name") || "").trim().slice(0,160);
  const name_en = String(formData.get("name_en") || "").trim().slice(0,160);
  const slug = String(formData.get("slug") || "").trim().toLowerCase().replace(/[^a-z0-9-]/g,"-").replace(/-+/g,"-").replace(/^-|-$/g,"").slice(0,100);
  const category = String(formData.get("category") || "");
  const region = String(formData.get("region") || "").trim().slice(0,100);
  const website_url = String(formData.get("website_url") || "").trim();
  const description_zh = String(formData.get("description_zh") || "").trim().slice(0,4000);
  const description_en = String(formData.get("description_en") || "").trim().slice(0,4000);
  if (!name || !slug || !["forex","gold","stocks","futures","crypto","other"].includes(category) || (website_url && !/^https:\/\//i.test(website_url))) redirect("/admin/platforms?result=invalid");
  const { error } = await db.from("platforms").insert({
    name, name_en: name_en || null, slug, category, region: region || null,
    website_url: website_url || null, description_zh, description_en,
    verification_status: "unverified", published: false, created_by: user.id, updated_by: user.id
  });
  if (error) {
    console.error("[platform admin] create failed", {code:error.code,message:error.message});
    redirect("/admin/platforms?result=save_error");
  }
  revalidatePath("/admin/platforms"); revalidatePath("/platforms");
  redirect("/admin/platforms?result=created");
}

async function updatePlatform(formData: FormData) {
  "use server";
  const { db, user } = await requireStaff();
  const id = String(formData.get("id") || "");
  const decision = String(formData.get("decision") || "");
  const note = String(formData.get("note") || "").trim().slice(0,1000);
  if (!id || !["under_review","partially_verified","verified","unverified","unpublish"].includes(decision)) redirect("/admin/platforms?result=invalid");
  const update: Record<string, unknown> = { updated_by:user.id };
  if (decision === "unpublish") update.published = false;
  else {
    update.verification_status = decision;
    if (decision === "verified") update.last_verified_at = new Date().toISOString();
    if (decision === "verified") update.published = true;
    if (decision !== "verified") update.published = false;
  }
  const { data, error } = await db.from("platforms").update(update).eq("id",id).select("id").maybeSingle();
  if (error || !data) {
    console.error("[platform admin] update failed", {code:error?.code,message:error?.message});
    redirect("/admin/platforms?result=update_error");
  }
  await db.from("admin_audit_logs").insert({actor_id:user.id,action:"platform_status_changed",target_type:"platform",target_id:id,details:{decision,note}});
  revalidatePath("/admin/platforms"); revalidatePath("/platforms");
  redirect("/admin/platforms?result=updated");
}

export default async function AdminPlatforms({searchParams}:{searchParams:Promise<{result?:string}>}) {
  const {db}=await requireStaff();
  const {result}=await searchParams;
  const {data:platforms,error}=await db.from("platforms")
    .select("id,name,name_en,slug,category,region,verification_status,published,last_verified_at,website_url,created_at")
    .order("updated_at",{ascending:false}).limit(200);
  const messages:Record<string,string>={created:"档案已创建，当前为未核验草稿。",updated:"档案状态已更新。",invalid:"提交内容无效，请检查名称、分类及 HTTPS 官网地址。",save_error:"保存失败，可能是 slug 重复或数据库字段尚未迁移。",update_error:"状态更新失败，请检查数据库权限和日志。"};
  return <main className="container content-page">
    <p><a href="/admin">← 返回管理控制台</a></p>
    <div className="admin-heading"><div><span className="section-kicker">PLATFORM RESEARCH</span><h1>全球平台档案管理</h1><p className="muted">建立档案、核验来源、控制公开状态。审核通过不代表投资推荐。</p></div><span className="tag">管理员 / 审核员</span></div>
    {result&&messages[result]&&<div className="notice" role="status">{messages[result]}</div>}
    {error&&<div className="notice">读取平台档案失败：{error.message}</div>}
    <section className="card"><h2>新增平台档案</h2><p className="muted">新档案默认不公开、未核验。不要填写推测的监管或费用信息；证据应在完成核对后另行登记。</p>
      <form action={createPlatform} className="form">
        <div className="grid"><label>平台名称<input name="name" required maxLength={160}/></label><label>英文名称<input name="name_en" maxLength={160}/></label><label>唯一 slug<input name="slug" required pattern="[a-zA-Z0-9-]+" placeholder="example-broker"/></label><label>品类<select name="category" required><option value="forex">外汇</option><option value="gold">黄金</option><option value="stocks">股票</option><option value="futures">期货</option><option value="crypto">加密货币</option><option value="other">其他</option></select></label><label>主要地区<input name="region" maxLength={100} placeholder="例如：英国 / 全球"/></label><label>官网 HTTPS 地址<input name="website_url" type="url" placeholder="https://..."/></label></div>
        <label>中文介绍<textarea name="description_zh" rows={3} maxLength={4000}/></label><label>英文介绍<textarea name="description_en" rows={3} maxLength={4000}/></label>
        <button className="btn" type="submit">保存为未核验草稿</button>
      </form>
    </section>
    <section><h2>现有档案（最近更新优先）</h2>{!platforms?.length?<div className="notice">暂无平台档案。</div>:<div className="grid">{platforms.map(p=><article className="card" key={p.id}>
      <span className="tag">{p.category} · {p.region||"地区待补充"}</span><h3>{p.name}{p.name_en&&<small> / {p.name_en}</small>}</h3><p className="muted">/{p.slug} · {p.verification_status} · {p.published?"公开":"未公开"}</p>{p.website_url&&<p><a href={p.website_url} target="_blank" rel="noreferrer">官网来源 ↗</a></p>}
      <form action={updatePlatform} className="form"><input type="hidden" name="id" value={p.id}/><label>审核备注<input name="note" maxLength={1000} placeholder="记录核验依据或处理原因"/></label><div className="actions"><button className="btn secondary" name="decision" value="under_review">标记审核中</button><button className="btn secondary" name="decision" value="partially_verified">部分核验</button><button className="btn" name="decision" value="verified">核验通过并公开</button><button className="btn secondary" name="decision" value="unpublish">下架</button></div></form>
      <p><a href={`/platforms/${p.slug}`}>查看公开详情（若已发布） →</a></p>
    </article>)}</div>}</section>
  </main>;
}
