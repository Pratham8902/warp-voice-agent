import { NextResponse } from "next/server";
import { z } from "zod";

import { trackShipment, WarpApiError } from "@/lib/warp";

const requestSchema = z.object({
  trackingNumber: z.string().trim().min(1).max(50),
});

function elapsedMilliseconds(startedAt: number) {
  return Math.round(performance.now() - startedAt);
}

export async function POST(request: Request) {
  const startedAt = performance.now();

  try {
    const body: unknown = await request.json().catch(() => null);
    const parsed = requestSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: {
            code: "invalid_request",
            message: "A tracking number is required.",
          },
          latencyMs: elapsedMilliseconds(startedAt),
        },
        { status: 400 },
      );
    }

    const result = await trackShipment(parsed.data.trackingNumber);

    return NextResponse.json({
      data: result,
      latencyMs: elapsedMilliseconds(startedAt),
    });
  } catch (error) {
    if (error instanceof WarpApiError) {
      return NextResponse.json(
        {
          error: {
            code: error.code,
            message: error.message,
          },
          latencyMs: elapsedMilliseconds(startedAt),
        },
        { status: error.status },
      );
    }

    console.error("[track] Unexpected error:", error);

    return NextResponse.json(
      {
        error: {
          code: "internal_error",
          message: "The tracking request could not be completed.",
        },
        latencyMs: elapsedMilliseconds(startedAt),
      },
      { status: 500 },
    );
  }
}