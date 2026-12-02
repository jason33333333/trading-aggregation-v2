import { getCloudflareContext } from "@opennextjs/cloudflare";
import { NextRequest, NextResponse } from "next/server";

type ChatMessage = { role: "user" | "assistant"; content: string };

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as { messages?: ChatMessage[] };
    const messages = Array.isArray(body.messages) ? body.messages : [];
    if (!messages.length || messages.length > 12) {
      return NextResponse.json({ error: "请发送 1–12 条对话消息。" }, { status: 400 });
    }

    const safeMessages: ChatMessage[] = [];
    for (const item of messages) {
      if (!item || !["user", "assistant"].includes(item.role) ||
          typeof item.content !== "string" || !item.content.trim() ||
          item.content.length > 2000) {
        return NextResponse.json({ error: "消息格式无效或单条内容过长。" }, { status: 400 });
      }
      safeMessages.push({ role: item.role, content: item.content.trim() });
    }
    if (safeMessages[safeMessages.length - 1]?.role !== "user") {
      return NextResponse.json({ error: "最后一条消息必须来自用户。" }, { status: 400 });
    }

    const { env } = await getCloudflareContext({ async: true });
    const ai = (env as unknown as {
      AI?: { run: (model: string, input: Record<string, unknown>) => Promise<{ response?: string }> }
    }).AI;
    if (!ai) {
      return NextResponse.json({ error: "AI 服务尚未绑定，请联系网站管理员。" }, { status: 503 });
    }

    const result = await ai.run("@cf/meta/llama-3.1-8b-instruct-fast", {
      messages: [
        {
          role: "system",
          content: "你是“交易聚合”的网站 AI 助理，使用用户提问的语言回答，默认中文。你帮助用户理解外汇、黄金、股票、期货、加密资产、交易平台尽职调查、监管公告和交易基础知识。重要路由规则：如果用户要求“审查报告”“网站质量报告”“检查交易聚合网站”“检查新闻采集/平台档案/论坛/学院”等网站内部运营质量审查，不要要求用户提供某个交易平台名称、网址或平台资料；明确说明这是网站管理员内部审查任务，普通聊天窗口没有读取网站数据库的权限，不能在此生成真实审查报告。请管理员直接打开网站后台路径 /admin/copilot，点击“立即生成审查报告”；该工作台会读取受限的只读数据库快照并显示数据覆盖数量。如果用户已经在该页面仍无法生成，请让其提供错误提示或截图。不要把该内部审查任务误答成外汇、黄金等市场研究报告。必须诚实、客观、谨慎：不得编造平台牌照、监管状态、点差、滑点、新闻或来源；没有实时核验能力时明确说明需要查证。区分事实、推测和建议。不得承诺收益、给出保证盈利的交易信号或把回答包装成个性化投资建议。涉及平台投诉、诈骗指控、法律责任时，不把未经证实的说法当事实，建议核查监管机构原始资料并保护隐私。网站当前资料库可能不完整；不要声称已读取网站数据库或实时行情。回答清楚、简洁，必要时列出核验步骤。"
        },
        ...safeMessages
      ],
      max_tokens: 700,
      temperature: 0.2
    });
    const answer = typeof result?.response === "string" ? result.response.trim() : "";
    if (!answer) {
      return NextResponse.json({ error: "AI 暂时没有生成有效回答，请稍后再试。" }, { status: 502 });
    }
    return NextResponse.json({ answer });
  } catch (error) {
    console.error("[site-assistant] request failed", error);
    return NextResponse.json({ error: "AI 助理暂时不可用，请稍后重试。" }, { status: 500 });
  }
}
