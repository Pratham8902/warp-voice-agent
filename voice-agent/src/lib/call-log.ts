import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";

export type CallLogRecord = {
  event: "agent_turn" | "agent_error";
  provider: string;
  model: string;
  transcript?: {
    user: string;
    assistant: string;
  };
  tools?: unknown[];
  latencies?: Record<string, number>;
  error?: string;
};

const logDirectory = path.join(process.cwd(), "logs");
const logFile = path.join(logDirectory, "voice-calls.jsonl");

export async function writeCallLog(record: CallLogRecord) {
  try {
    await mkdir(logDirectory, { recursive: true });

    await appendFile(
      logFile,
      `${JSON.stringify({
        timestamp: new Date().toISOString(),
        ...record,
      })}\n`,
      "utf8",
    );
  } catch (error) {
    // Logging must never interrupt the customer conversation.
    console.error(
      "[call-log] write failed",
      error instanceof Error ? error.message : "Unknown error",
    );
  }
}