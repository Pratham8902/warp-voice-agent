import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";

export type CallLogRecord = {
  event:
    | "agent_turn"
    | "agent_error"
    | "tool_call"
    | "tool_error"
    | "live_session"
    | "live_turn";
  provider?: string;
  model?: string;
  conversationId?: string;
  callId?: string;
  sessionStatus?: "started" | "ended" | "error";
  transcript?: {
    user: string;
    assistant: string;
  };
  interrupted?: boolean;
  tools?: unknown[];
  latencies?: Record<string, number>;
  tool?: string;
  input?: unknown;
  output?: unknown;
  latencyMs?: number;
  error?:
    | string
    | {
        code: string;
        message: string;
      };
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