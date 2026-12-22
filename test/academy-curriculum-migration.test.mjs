import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("six-stage academy publication migration expands and guards all draft lessons", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20261222120000_publish_complete_six_stage_academy.sql", import.meta.url), "utf8");
  const chineseBodies = [...sql.matchAll(/\$zh\$([\s\S]*?)\$zh\$/g)].map(match => match[1]);
  assert.equal(chineseBodies.length, 12, "expected exactly 12 bilingual lesson expansions");
  for (const [index, body] of chineseBodies.entries()) {
    assert.ok(body.trim().length >= 250, `lesson ${index + 1} Chinese content is too short`);
  }

  const courseSlugs = [
    "order-types-and-execution",
    "trading-plan-and-risk",
    "trading-psychology-and-journal",
    "technical-analysis-foundations",
    "strategy-design-and-market-regimes",
    "backtesting-and-validation",
  ];
  for (const slug of courseSlugs) {
    assert.ok(sql.includes(`'${slug}'`), `missing course slug ${slug}`);
  }

  assert.match(sql, /set body_zh = c\.body_zh/);
  assert.match(sql, /update public\.academy_articles[\s\S]*?set published = true/);
  assert.match(sql, /update public\.academy_lessons[\s\S]*?set published = true/);
  assert.match(sql, /published_articles <> 6 or published_lessons <> 12 or expanded_draft_lessons <> 12/);
  assert.match(sql, /begin;/i);
  assert.match(sql, /commit;/i);
  assert.doesNotMatch(sql, /academy_progress/i, "migration must not create or modify user progress");
});
