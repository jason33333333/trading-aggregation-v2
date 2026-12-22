import { SectionSearch } from "@/components/SectionSearch";
import { AcademyLearningPath } from "@/components/AcademyLearningPath";
import { createClient } from "@/lib/supabase/server";

export default async function AcademyPage() {
  let courses: { slug: string; title: string; titleEn: string; stage: number; lessons: { id: string; slug: string; title: string; titleEn: string }[] }[] = [];
  let ready = false;
  try {
    const db = await createClient();
    const { data: articles, error: articleError } = await db.from("academy_articles")
      .select("id,slug,title_zh,title_en,stage")
      .eq("published", true)
      .order("stage")
      .order("sort_order");
    if (articleError) throw articleError;
    const articleIds = (articles ?? []).map(article => article.id);
    let lessons: any[] = [];
    if (articleIds.length) {
      const { data, error } = await db.from("academy_lessons")
        .select("id,article_id,slug,title_zh,title_en,sort_order")
        .in("article_id", articleIds)
        .eq("published", true)
        .order("sort_order");
      if (error) throw error;
      lessons = data ?? [];
    }
    courses = (articles ?? []).map(article => ({
      slug: article.slug,
      title: article.title_zh,
      titleEn: article.title_en,
      stage: Number(article.stage),
      lessons: lessons.filter(lesson => lesson.article_id === article.id).map(lesson => ({
        id: lesson.id,
        slug: lesson.slug,
        title: lesson.title_zh,
        titleEn: lesson.title_en,
      })),
    }));
    ready = true;
  } catch {
    // Keep the six-stage framework visible while course data is unavailable.
  }

  return <main className="container content-page content-academy">
    <SectionSearch placeholder="搜索课程名称、学习阶段或知识点…" />
    <span className="section-kicker">TRADING KNOWLEDGE ACADEMY</span>
    <h1>交易知识学院</h1>
    <p className="muted">六阶段双语学习路径，从基础概念逐步进入平台核验、交易成本和风险管理。</p>
    <p className="muted">A six-stage bilingual learning path, from market fundamentals to platform due diligence, trading costs and risk management.</p>
    {!ready && <div className="notice">课程数据库暂时不可用。六阶段学习框架仍可浏览；数据库恢复后将显示已发布课程。<br />The academy database is temporarily unavailable. The six-stage framework remains available; published lessons will appear when the database is restored.</div>}
    {ready && courses.length === 0 && <div className="notice">学院数据库已连接，暂时没有已发布课程。<br />The academy database is connected, but no courses are published yet.</div>}
    <AcademyLearningPath courses={courses} />
    <div className="notice">学院内容用于教育与信息参考，不提供个性化投资建议或收益保证。<br />Educational information only. No personalized investment advice or guarantee of returns.</div>
  </main>;
}
