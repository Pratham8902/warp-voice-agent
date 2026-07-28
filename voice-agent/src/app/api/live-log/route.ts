import { NextResponse } from "next/server";
import { z } from "zod";

import { writeCallLog } from "@/lib/call-log";
import { DEFAULT_GEMINI_LIVE_MODEL } from "@/lib/live-config";

export const runtime = "nodejs";

const latencySchema = z
  .object({
    firstAudioMs: z.number().int().nonnegative().optional(),
    fullTurnMs: z.number().int().nonnegative().optional(),
  })
  .strict();

const sessionSchema = z
  .object({
    event: z.literal("live_session"),
    conversationId: z.string().uuid(),
    sessionStatus: z.enum(["started", "ended", "error"]),
    error: z.string().trim().max(1_000).optional(),
  })
  .strict();

const turnSchema = z
  .object({
    event: z.literal("live_turn"),
    conversationId: z.string().uuid(),
    transcript: z
      .object({
        user: z.string().max(20_000),
        assistant: z.string().max(20_000),
      })
      .strict(),
    tools: z.array(z.unknown()).max(20).default([]),
    latencies: latencySchema.default({}),
    interrupted: z.boolean().default(false),
  })
  .strict();

const requestSchema = z.discriminatedUnion("event", [
  sessionSchema,
  turnSchema,
]);

export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  const parsed = requestSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          code: "invalid_live_log",
          message: "The live-call log event is invalid.",
        },
      },
      { status: 400 },
    );
  }

  await writeCallLog({
    ...parsed.data,
    provider: "gemini",
    model:
      process.env.GEMINI_LIVE_MODEL ??
      DEFAULT_GEMINI_LIVE_MODEL,
  });

  return NextResponse.json({ ok: true });
}