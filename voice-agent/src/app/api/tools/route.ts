import { NextResponse } from "next/server";
import { z } from "zod";

import {
  executeFreightTool,
  freightToolNameSchema,
} from "@/lib/freight-tools";
import { writeCallLog } from "@/lib/call-log";
import { WarpApiError } from "@/lib/warp";

export const runtime = "nodejs";

const requestSchema = z.object({
  tool: freightToolNameSchema,
  input: z.unknown(),
  callId: z.string().trim().min(1).max(200).optional(),
  conversationId: z.string().trim().min(1).max(200).optional(),
});

function elapsedMilliseconds(startedAt: number) {
  return Math.round(performance.now() - startedAt);
}

export async function POST(request: Request) {
  const startedAt = performance.now();
  const body: unknown = await request.json().catch(() => null);
  const parsed = requestSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          code: "invalid_tool_request",
          message: "The requested freight tool or its input is invalid.",
        },
        latencyMs: elapsedMilliseconds(startedAt),
      },
      { status: 400 },
    );
  }

  try {
    const execution = await executeFreightTool(
      parsed.data.tool,
      parsed.data.input,
      request.signal,
    );

    await writeCallLog({
      event: "tool_call",
      conversationId: parsed.data.conversationId,
      callId: parsed.data.callId,
      ...execution,
    });

    return NextResponse.json({
      data: execution,
      latencyMs: elapsedMilliseconds(startedAt),
    });
  } catch (error) {
    const status =
      error instanceof WarpApiError
        ? error.status === 499
          ? 499
          : error.status
        : error instanceof z.ZodError
          ? 400
          : 500;

    const code =
      error instanceof WarpApiError
        ? error.code
        : error instanceof z.ZodError
          ? "invalid_tool_input"
          : "tool_failed";

    const message =
      error instanceof WarpApiError
        ? error.message
        : error instanceof z.ZodError
          ? "The request is missing required freight details."
          : "The freight request could not be completed.";

    await writeCallLog({
      event: "tool_error",
      conversationId: parsed.data.conversationId,
      callId: parsed.data.callId,
      tool: parsed.data.tool,
      input: parsed.data.input,
      error: {
        code,
        message,
      },
      latencyMs: elapsedMilliseconds(startedAt),
    });

    return NextResponse.json(
      {
        error: {
          code,
          message,
        },
        latencyMs: elapsedMilliseconds(startedAt),
      },
      { status },
    );
  }
}
