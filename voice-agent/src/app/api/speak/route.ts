import { NextResponse } from "next/server";
import { z } from "zod";

export const runtime = "nodejs";

const speakRequestSchema = z.object({
  text: z.string().trim().min(1).max(2_000),
});

function elapsedMilliseconds(startedAt: number) {
  return Date.now() - startedAt;
}

export async function POST(request: Request) {
  const startedAt = Date.now();

  try {
    const apiKey = process.env.GROQ_API_KEY;

    if (!apiKey) {
      throw new Error("GROQ_API_KEY is not configured.");
    }

    const parsed = speakRequestSchema.safeParse(await request.json());

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: {
            code: "invalid_text",
            message: "Speech text must contain between 1 and 2,000 characters.",
          },
          latencyMs: elapsedMilliseconds(startedAt),
        },
        { status: 400 },
      );
    }

    const model =
      process.env.GROQ_TTS_MODEL ??
      "canopylabs/orpheus-v1-english";

    const voice = process.env.GROQ_TTS_VOICE ?? "troy";

    const response = await fetch(
      "https://api.groq.com/openai/v1/audio/speech",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          Accept: "audio/wav",
        },
        body: JSON.stringify({
          model,
          input: parsed.data.text,
          voice,
          response_format: "wav",
        }),
        cache: "no-store",
      },
    );

    if (!response.ok || !response.body) {
      const details = await response.text();

      console.error(
        "[speak] Groq failed",
        JSON.stringify({
          status: response.status,
          details,
        }),
      );

      throw new Error(`Groq TTS returned ${response.status}.`);
    }

    const latencyMs = elapsedMilliseconds(startedAt);

    console.info(
      "[speak] completed",
      JSON.stringify({
        provider: "groq",
        model,
        voice,
        text: parsed.data.text,
        latencyMs,
      }),
    );

    return new NextResponse(response.body, {
      status: 200,
      headers: {
        "Content-Type": "audio/wav",
        "Cache-Control": "no-store",
        "X-TTS-Latency-Ms": String(latencyMs),
      },
    });
  } catch (error) {
    console.error(
      "[speak] failed",
      error instanceof Error ? error.message : "Unknown error",
    );

    return NextResponse.json(
      {
        error: {
          code: "speech_failed",
          message: "The spoken response could not be generated.",
        },
        latencyMs: elapsedMilliseconds(startedAt),
      },
      { status: 502 },
    );
  }
}