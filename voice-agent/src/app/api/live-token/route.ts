import { GoogleGenAI } from "@google/genai";
import { NextResponse } from "next/server";

import { DEFAULT_GEMINI_LIVE_MODEL } from "@/lib/live-config";

export const runtime = "nodejs";

export async function POST() {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    return NextResponse.json(
      {
        error: {
          code: "gemini_not_configured",
          message:
            "Gemini Live is not configured. The Groq push-to-talk fallback is still available.",
        },
      },
      { status: 503 },
    );
  }

  const model =
    process.env.GEMINI_LIVE_MODEL ?? DEFAULT_GEMINI_LIVE_MODEL;
  const voice = process.env.GEMINI_LIVE_VOICE ?? "Kore";
  const now = Date.now();

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        apiVersion: "v1alpha",
      },
    });

    const token = await ai.authTokens.create({
      config: {
        uses: 1,
        expireTime: new Date(now + 30 * 60_000).toISOString(),
        newSessionExpireTime: new Date(now + 60_000).toISOString(),
      },
    });

    if (!token.name) {
      throw new Error("Gemini returned an empty ephemeral token.");
    }

    return NextResponse.json({
      data: {
        token: token.name,
        model,
        voice,
        expiresAt: new Date(now + 30 * 60_000).toISOString(),
      },
    });
  } catch (error) {
    console.error(
      "[live-token] Failed to create Gemini ephemeral token:",
      error instanceof Error ? error.message : "Unknown error",
    );

    return NextResponse.json(
      {
        error: {
          code: "live_token_failed",
          message:
            "The live voice session could not be started. Use the Groq fallback or try again.",
        },
      },
      { status: 502 },
    );
  }
}