import { NextResponse } from "next/server";
import { z } from "zod";

import { runSupportAgent } from "@/lib/agent";
import { writeCallLog } from "@/lib/call-log";

export const runtime = "nodejs";

const agentRequestSchema = z.object({
  message: z.string().trim().min(1).max(2_000),
});

function elapsedMilliseconds(startedAt: number) {
  return Date.now() - startedAt;
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  const provider = "groq";
  const model =
    process.env.GROQ_AGENT_MODEL ?? "openai/gpt-oss-120b";

  const body = await request.json().catch(() => null);
  const parsed = agentRequestSchema.safeParse(body);

  if (!parsed.success) {
    await writeCallLog({
      event: "agent_error",
      provider,
      model,
      latencies: {
        routeMs: elapsedMilliseconds(startedAt),
      },
      error: "A non-empty message is required.",
    });

    return NextResponse.json(
      {
        error: {
          code: "invalid_message",
          message: "A non-empty message is required.",
        },
        latencyMs: elapsedMilliseconds(startedAt),
      },
      { status: 400 },
    );
  }

  try {
    const result = await runSupportAgent(parsed.data.message);

    await writeCallLog({
      event: "agent_turn",
      provider,
      model,
      transcript: {
        user: parsed.data.message,
        assistant: result.reply,
      },
      tools: result.tools,
      latencies: {
        agentMs: result.latencyMs,
        routeMs: elapsedMilliseconds(startedAt),
      },
    });

    return NextResponse.json({
      data: result,
    });
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : "Unknown error";

    console.error("[agent] Request failed:", errorMessage);

    await writeCallLog({
      event: "agent_error",
      provider,
      model,
      latencies: {
        routeMs: elapsedMilliseconds(startedAt),
      },
      error: errorMessage,
    });

    return NextResponse.json(
      {
        error: {
          code: "agent_unavailable",
          message: "The support agent is temporarily unavailable.",
        },
        latencyMs: elapsedMilliseconds(startedAt),
      },
      { status: 502 },
    );
  }
}