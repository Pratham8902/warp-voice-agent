import Groq from "groq-sdk";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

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

    const formData = await request.formData();
    const audio = formData.get("audio");

    if (!(audio instanceof File) || audio.size === 0) {
      return NextResponse.json(
        {
          error: {
            code: "invalid_audio",
            message: "A non-empty audio file is required.",
          },
          latencyMs: elapsedMilliseconds(startedAt),
        },
        { status: 400 },
      );
    }

    if (audio.size > MAX_AUDIO_BYTES) {
      return NextResponse.json(
        {
          error: {
            code: "audio_too_large",
            message: "The audio file must be smaller than 25 MB.",
          },
          latencyMs: elapsedMilliseconds(startedAt),
        },
        { status: 413 },
      );
    }

    const client = new Groq({ apiKey });

    const transcription = await client.audio.transcriptions.create({
      file: audio,
      model:
        process.env.GROQ_TRANSCRIPTION_MODEL ??
        "whisper-large-v3-turbo",
      language: "en",
      response_format: "json",
      temperature: 0,
    });

    const text = transcription.text.trim();

    console.info(
      "[transcribe] completed",
      JSON.stringify({
        model:
          process.env.GROQ_TRANSCRIPTION_MODEL ??
          "whisper-large-v3-turbo",
        audioBytes: audio.size,
        audioType: audio.type,
        text,
        latencyMs: elapsedMilliseconds(startedAt),
      }),
    );

    return NextResponse.json({
      data: {
        text,
        latencyMs: elapsedMilliseconds(startedAt),
      },
    });
  } catch (error) {
    console.error(
      "[transcribe] failed",
      error instanceof Error ? error.message : "Unknown error",
    );

    return NextResponse.json(
      {
        error: {
          code: "transcription_failed",
          message: "The audio could not be transcribed.",
        },
        latencyMs: elapsedMilliseconds(startedAt),
      },
      { status: 502 },
    );
  }
}