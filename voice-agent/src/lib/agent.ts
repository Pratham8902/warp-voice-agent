import Groq from "groq-sdk";
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "groq-sdk/resources/chat/completions";
import { z } from "zod";

import { trackShipment } from "@/lib/warp";

const SYSTEM_PROMPT = `
You are Warp's concise voice support agent.

Rules:
- Help users with shipment tracking.
- Use the track_shipment tool whenever a user asks about a shipment.
- Ask for the tracking number if it is missing.
- Valid tracking numbers begin with "S-".
- Never invent shipment details.
- Base shipment answers only on tool results.
- Explain clearly when a shipment is not found or the tool fails.
- Keep responses brief and natural because they will be spoken aloud.
- Return plain text only. Do not use Markdown or special Unicode punctuation.
`.trim();

const trackingArgumentsSchema = z.object({
  trackingNumber: z.string().trim().min(1),
});

const tools: ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "track_shipment",
      description:
        "Look up the latest status, location, and event for a Warp shipment.",
      parameters: {
        type: "object",
        properties: {
          trackingNumber: {
            type: "string",
            description: "Warp tracking number beginning with S-.",
          },
        },
        required: ["trackingNumber"],
        additionalProperties: false,
      },
    },
  },
];

export type ToolExecution = {
  tool: string;
  input: Record<string, unknown>;
  output: unknown;
  latencyMs: number;
};

export type AgentResult = {
  reply: string;
  tools: ToolExecution[];
  latencyMs: number;
};

function getGroqClient() {
  const apiKey = process.env.GROQ_API_KEY;

  if (!apiKey) {
    throw new Error("GROQ_API_KEY is not configured.");
  }

  return new Groq({ apiKey });
}

function elapsedMilliseconds(startedAt: number) {
  return Date.now() - startedAt;
}

function normalizeSpokenText(text: string) {
  return text
    .replace(/\*\*/g, "")
    .replace(/[`#_]/g, "")
    .replace(/[\u00a0\u202f]/g, " ")
    .replace(/[\u2010-\u2015]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

export async function runSupportAgent(
  userMessage: string,
): Promise<AgentResult> {
  const startedAt = Date.now();
  const client = getGroqClient();
  const model =
    process.env.GROQ_AGENT_MODEL ?? "openai/gpt-oss-120b";

  const messages: ChatCompletionMessageParam[] = [
    {
      role: "system",
      content: SYSTEM_PROMPT,
    },
    {
      role: "user",
      content: userMessage,
    },
  ];

  const toolExecutions: ToolExecution[] = [];

  for (let round = 0; round < 3; round += 1) {
    const completion = await client.chat.completions.create({
      model,
      messages,
      tools,
      tool_choice: "auto",
      temperature: 0.2,
    });

    const responseMessage = completion.choices[0]?.message;

    if (!responseMessage) {
      throw new Error("Groq returned no assistant message.");
    }

    messages.push({
      role: "assistant",
      content: responseMessage.content,
      tool_calls: responseMessage.tool_calls,
    });

    const functionCalls = responseMessage.tool_calls ?? [];

    if (functionCalls.length === 0) {
      const reply = normalizeSpokenText(
        responseMessage.content ||
            "I'm sorry, but I couldn't produce a response.",
        );

      const result = {
        reply,
        tools: toolExecutions,
        latencyMs: elapsedMilliseconds(startedAt),
      };

      console.info(
        "[agent] completed",
        JSON.stringify({
          provider: "groq",
          model,
          userMessage,
          ...result,
        }),
      );

      return result;
    }

    for (const functionCall of functionCalls) {
      const toolStartedAt = Date.now();
      let input: Record<string, unknown> = {};
      let output: unknown;

      try {
        if (functionCall.function.name !== "track_shipment") {
          throw new Error(
            `Unsupported tool: ${functionCall.function.name}`,
          );
        }

        const parsedArguments = trackingArgumentsSchema.parse(
          JSON.parse(functionCall.function.arguments),
        );

        input = parsedArguments;
        output = await trackShipment(parsedArguments.trackingNumber);
      } catch (error) {
        output = {
          error: true,
          message:
            error instanceof Error
              ? error.message
              : "The tracking tool failed.",
        };
      }

      const execution: ToolExecution = {
        tool: functionCall.function.name,
        input,
        output,
        latencyMs: elapsedMilliseconds(toolStartedAt),
      };

      toolExecutions.push(execution);

      console.info("[agent] tool_call", JSON.stringify(execution));

      messages.push({
        role: "tool",
        tool_call_id: functionCall.id,
        content: JSON.stringify(output),
      });
    }
  }

  const finalCompletion = await client.chat.completions.create({
    model,
    messages,
    tool_choice: "none",
    temperature: 0.2,
  });

  const reply = normalizeSpokenText(
    finalCompletion.choices[0]?.message.content ||
        "I'm sorry, but I couldn't complete that request.",
    );

  const result = {
    reply,
    tools: toolExecutions,
    latencyMs: elapsedMilliseconds(startedAt),
  };

  console.info(
    "[agent] completed",
    JSON.stringify({
      provider: "groq",
      model,
      userMessage,
      ...result,
    }),
  );

  return result;
}