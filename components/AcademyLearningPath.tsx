"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";

type Lesson = { id: string; slug: string; title: string; titleEn: string };
type Course = { slug: string; title: string; titleEn: string; stage: number; lessons: Lesson[] };
const stages: { id: number; title: string; titleEn: string }[] = [
  { id: 1, title: "交易基础", titleEn: "Trading fundamentals" },
  { id: 2, title: "产品与市场", titleEn: "Products and markets" },
  { id: 3, title: "平台与监管识别", titleEn: "Platforms and regulation" },
  { id: 4, title: "成本与执行", titleEn: "Costs and execution" },
  { id: 5, title: "风险管理", titleEn: "Risk management" },
  { id: 6, title: "尽职调查", titleEn: "Due diligence" },
];

export function AcademyLearningPath({ courses }: { courses: Course[] }) {
  const db = useMemo(() => createClient(), []);
  const [userId, setUserId] = useState<string | null>(null);
  const [completedIds, setCompletedIds] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [busyLesson, setBusyLesson] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    async function loadProgress() {
      const { data: auth, error: authError } = await db.auth.getUser();
      if (!active) return;
      if (authError) {
        setNotice("无法读取登录状态，学习进度暂不可用。");
        setReady(true);
        return;
      }
      const user = auth.user;
      if (!user) {
        setReady(true);
        return;
      }
      setUserId(user.id);
      const { data, error } = await db.from("academy_progress")
        .select("lesson_id,completed")
        .eq("user_id", user.id);
      if (!active) return;
      if (error) setNotice("学习进度读取失败，请登录后刷新重试。");
      else setCompletedIds((data ?? []).filter(row => row.completed).map(row => row.lesson_id));
      setReady(true);
    }
    void loadProgress();
    return () => { active = false; };
  }, [db]);

  const completedSet = useMemo(() => new Set(completedIds), [completedIds]);
  const allLessons = courses.flatMap(course => course.lessons);
  const completedCount = allLessons.filter(lesson => completedSet.has(lesson.id)).length;
  const percentage = allLessons.length ? Math.round(completedCount / allLessons.length * 100) : 0;

  async function toggleLesson(lesson: Lesson) {
    if (!userId || busyLesson) return;
    const nextCompleted = !completedSet.has(lesson.id);
    setBusyLesson(lesson.id);
    setNotice("");
    const { error } = await db.from("academy_progress").upsert({
      user_id: userId,
      lesson_id: lesson.id,
      completed: nextCompleted,
      completed_at: nextCompleted ? new Date().toISOString() : null,
    }, { onConflict: "user_id,lesson_id" });
    setBusyLesson(null);
    if (error) {
      setNotice("保存学习进度失败，请确认已登录后重试。");
      return;
    }
    setCompletedIds(current => nextCompleted
      ? (current.includes(lesson.id) ? current : [...current, lesson.id])
      : current.filter(id => id !== lesson.id));
  }

  return <section className="academy-path" aria-label="六阶段学习路径">
    <div className="card academy-progress-card">
      <div className="academy-progress-heading">
        <div><span className="section-kicker">YOUR LEARNING PATH</span><h2>学习进度 / Learning progress</h2></div>
        <strong aria-live="polite">{ready ? completedCount : "—"} / {allLessons.length} 节课 · {ready ? percentage : 0}%</strong>
      </div>
      <progress value={ready ? percentage : 0} max={100} aria-label="已完成课程比例" />
      {!userId && ready && <p className="muted">登录后可保存并跨设备同步学习进度。<Link href="/login">登录 / 注册</Link></p>}
      {userId && <p className="muted">学习进度已关联当前账户，可在其他设备登录后继续学习。</p>}
      {notice && <p className="muted" role="status">{notice}</p>}
    </div>
    <nav className="academy-stage-nav" aria-label="学习阶段导航">
      {stages.map(stage => <a key={stage.id} href={`#academy-stage-${stage.id}`}>阶段 {stage.id} · {stage.title}</a>)}
    </nav>
    {stages.map(stage => {
      const stageCourses = courses.filter(course => course.stage === stage.id);
      const stageLessons = stageCourses.flatMap(course => course.lessons);
      const stageDone = stageLessons.filter(lesson => completedSet.has(lesson.id)).length;
      return <section id={`academy-stage-${stage.id}`} className="academy-stage" key={stage.id}>
        <div className="academy-stage-heading">
          <div><span className="tag">阶段 {stage.id} / Stage {stage.id}</span><h2>{stage.title}</h2><p className="muted">{stage.titleEn}</p></div>
          <span className="muted academy-stage-count">{ready ? stageDone : "—"} / {stageLessons.length} 节课已完成</span>
        </div>
        {stageCourses.length ? <div className="grid">
          {stageCourses.map(course => {
            const done = course.lessons.length > 0 && course.lessons.every(lesson => completedSet.has(lesson.id));
            const courseDone = course.lessons.filter(lesson => completedSet.has(lesson.id)).length;
            return <article className="card academy-course-card" key={course.slug}>
              <div className="academy-course-status"><span className={done ? "tag academy-done" : "tag"}>{done ? "课程已完成 / Completed" : "学习中 / In progress"}</span></div>
              <h3>{course.title}</h3><p className="muted">{course.titleEn}</p>
              <p className="muted academy-course-count">{courseDone} / {course.lessons.length} 节课已完成</p>
              <Link href={`/academy/${course.slug}`}>打开课程 / Open course →</Link>
              {course.lessons.length > 0 && <ul className="academy-lesson-progress-list">
                {course.lessons.map(lesson => {
                  const lessonDone = completedSet.has(lesson.id);
                  return <li key={lesson.id}>
                    <span><b>{lesson.title}</b><small className="muted">{lesson.titleEn}</small></span>
                    <button type="button" className={lessonDone ? "btn secondary" : "btn"} onClick={() => void toggleLesson(lesson)} aria-pressed={lessonDone} disabled={!userId || !ready || busyLesson !== null}>
                      {busyLesson === lesson.id ? "保存中…" : lessonDone ? "已完成" : "标记完成"}
                    </button>
                  </li>;
                })}
              </ul>}
            </article>;
          })}
        </div> : <div className="notice">本阶段课程正在整理中。 / Lessons for this stage are being prepared.</div>}
      </section>;
    })}
  </section>;
}
