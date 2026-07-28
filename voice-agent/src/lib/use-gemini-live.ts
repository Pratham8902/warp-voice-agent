"use client";

import {
  FunctionResponseScheduling,
  GoogleGenAI,
  type FunctionCall,
  type LiveServerMessage,
  type Session,
} from "@google/genai";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  PcmAudioPlayer,
  startMicrophoneStream,
  type MicrophoneStream,
} from "@/lib/browser-audio";
import { getGeminiLiveConfig } from "@/lib/live-config";

const TOOL_NAMES = new Set([
  "track_shipment",
  "get_freight_quote",
  "get_invoice",
  "get_documents",
]);

export type LiveConnectionStatus =
  | "disconnected"
  | "connecting"
  | "listening"
  | "thinking"
  | "checking"
  | "speaking"
  | "error";

export type LiveToolExecution = {
  tool: string;
  input: Record<string, unknown>;
  output: unknown;
  latencyMs: number;
};

type LiveCallbacks = {
  onInputTranscript: (text: string) => void;
  onOutputTranscript: (text: string) => void;
  onFirstAudio: () => void;
  onTurnComplete: () => void;
  onInterrupted: () => void;
  onToolStart: (tool: string) => void;
  onToolComplete: (execution: LiveToolExecution) => void;
  onError: (message: string) => void;
};

type LiveTokenResponse = {
  data?: {
    token: string;
    model: string;
    voice: string;
  };
  error?: {
    message?: string;
  };
};

function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : "The live voice session failed.";
}

export function useGeminiLive(callbacks: LiveCallbacks) {
  const [status, setStatus] =
    useState<LiveConnectionStatus>("disconnected");
  const [connected, setConnected] = useState(false);

  const callbacksRef = useRef(callbacks);
  const sessionRef = useRef<Session | null>(null);
  const microphoneRef = useRef<MicrophoneStream | null>(null);
  const playerRef = useRef<PcmAudioPlayer | null>(null);
  const toolControllersRef = useRef(
    new Map<string, AbortController>(),
  );
  const stoppingRef = useRef(false);
  const energyFramesRef = useRef(0);
  const turnActiveRef = useRef(false);
  const firstAudioReportedRef = useRef(false);

  useEffect(() => {
    callbacksRef.current = callbacks;
  }, [callbacks]);

  const stop = useCallback(() => {
    stoppingRef.current = true;

    try {
      sessionRef.current?.sendRealtimeInput({
        audioStreamEnd: true,
      });
    } catch {
      // The socket may already be closed.
    }

    microphoneRef.current?.stop();
    microphoneRef.current = null;
    playerRef.current?.close();
    playerRef.current = null;

    for (const controller of toolControllersRef.current.values()) {
      controller.abort();
    }
    toolControllersRef.current.clear();

    sessionRef.current?.close();
    sessionRef.current = null;
    turnActiveRef.current = false;
    firstAudioReportedRef.current = false;
    setConnected(false);
    setStatus("disconnected");
  }, []);

  const executeToolCall = useCallback(
    async (call: FunctionCall) => {
      const id = call.id ?? crypto.randomUUID();
      const name = call.name ?? "";

      if (!TOOL_NAMES.has(name)) {
        sessionRef.current?.sendToolResponse({
          functionResponses: {
            id,
            name,
            response: {
              error: `Unsupported read-only tool: ${name || "unknown"}`,
            },
          },
        });
        return;
      }

      const controller = new AbortController();
      toolControllersRef.current.set(id, controller);
      callbacksRef.current.onToolStart(name);
      setStatus("checking");

      try {
        const response = await fetch("/api/tools", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          signal: controller.signal,
          body: JSON.stringify({
            tool: name,
            input: call.args ?? {},
            callId: id,
          }),
        });
        const result = await response.json();

        if (!response.ok) {
          throw new Error(
            result?.error?.message ?? `${name} failed.`,
          );
        }

        const execution = result.data as LiveToolExecution;
        callbacksRef.current.onToolComplete(execution);

        sessionRef.current?.sendToolResponse({
          functionResponses: {
            id,
            name,
            response: {
              output: execution.output,
            },
            ...(name === "get_freight_quote"
              ? {
                  scheduling:
                    FunctionResponseScheduling.WHEN_IDLE,
                  willContinue: false,
                }
              : {}),
          },
        });
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }

        sessionRef.current?.sendToolResponse({
          functionResponses: {
            id,
            name,
            response: {
              error: errorMessage(error),
            },
            ...(name === "get_freight_quote"
              ? {
                  scheduling:
                    FunctionResponseScheduling.WHEN_IDLE,
                  willContinue: false,
                }
              : {}),
          },
        });
      } finally {
        toolControllersRef.current.delete(id);
      }
    },
    [],
  );

  const handleMessage = useCallback(
    (message: LiveServerMessage) => {
      const content = message.serverContent;

      if (message.toolCall?.functionCalls) {
        for (const call of message.toolCall.functionCalls) {
          void executeToolCall(call);
        }
      }

      if (message.toolCallCancellation?.ids) {
        for (const id of message.toolCallCancellation.ids) {
          toolControllersRef.current.get(id)?.abort();
          toolControllersRef.current.delete(id);
        }
      }

      if (!content) {
        return;
      }

      if (content.interrupted) {
        playerRef.current?.stop();
        turnActiveRef.current = false;
        firstAudioReportedRef.current = false;
        callbacksRef.current.onInterrupted();
        setStatus("listening");
      }

      const inputText = content.inputTranscription?.text;
      if (inputText) {
        if (!turnActiveRef.current) {
          turnActiveRef.current = true;
          firstAudioReportedRef.current = false;
        }

        callbacksRef.current.onInputTranscript(inputText);
        setStatus("thinking");
      }

      const outputText = content.outputTranscription?.text;
      if (outputText) {
        callbacksRef.current.onOutputTranscript(outputText);
      }

      for (const part of content.modelTurn?.parts ?? []) {
        const audio = part.inlineData;

        if (audio?.data) {
          if (!firstAudioReportedRef.current) {
            firstAudioReportedRef.current = true;
            callbacksRef.current.onFirstAudio();
          }

          setStatus("speaking");
          void playerRef.current?.enqueue(
            audio.data,
            audio.mimeType,
          );
        }
      }

      if (content.turnComplete) {
        callbacksRef.current.onTurnComplete();
        turnActiveRef.current = false;
        firstAudioReportedRef.current = false;
        setStatus("listening");
      }
    },
    [executeToolCall],
  );

  const start = useCallback(async () => {
    if (sessionRef.current) {
      return;
    }

    stoppingRef.current = false;
    setStatus("connecting");

    try {
      const player = new PcmAudioPlayer();
      await player.prepare();
      playerRef.current = player;

      const tokenResponse = await fetch("/api/live-token", {
        method: "POST",
      });
      const tokenResult =
        (await tokenResponse.json()) as LiveTokenResponse;

      if (!tokenResponse.ok || !tokenResult.data) {
        throw new Error(
          tokenResult.error?.message ??
            "Gemini Live is unavailable.",
        );
      }

      const ai = new GoogleGenAI({
        apiKey: tokenResult.data.token,
        httpOptions: {
          apiVersion: "v1alpha",
        },
      });

      const session = await ai.live.connect({
        model: tokenResult.data.model,
        config: getGeminiLiveConfig(tokenResult.data.voice),
        callbacks: {
          onopen: () => {
            setConnected(true);
            setStatus("listening");
          },
          onmessage: handleMessage,
          onerror: (event) => {
            console.error("[gemini-live] Socket error:", event);
            setStatus("error");
            callbacksRef.current.onError(
              "The live voice connection had an error.",
            );
          },
          onclose: () => {
            setConnected(false);

            if (!stoppingRef.current) {
              setStatus("disconnected");
              callbacksRef.current.onError(
                "The live voice session ended. Start a new call to continue.",
              );
            }
          },
        },
      });
      sessionRef.current = session;

      const microphone = await startMicrophoneStream({
        onAudio: (data, mimeType) => {
          sessionRef.current?.sendRealtimeInput({
            audio: {
              data,
              mimeType,
            },
          });
        },
        onVoiceEnergy: (energy) => {
          if (energy > 0.035) {
            energyFramesRef.current += 1;
          } else {
            energyFramesRef.current = 0;
          }

          if (
            energyFramesRef.current >= 2 &&
            playerRef.current?.isPlaying
          ) {
            playerRef.current.stop();
          }
        },
      });
      microphoneRef.current = microphone;
      setConnected(true);
      setStatus("listening");
    } catch (error) {
      stop();
      setStatus("error");
      callbacksRef.current.onError(errorMessage(error));
      throw error;
    }
  }, [handleMessage, stop]);

  const sendText = useCallback((text: string) => {
    if (!sessionRef.current) {
      throw new Error("Start the live call before sending a message.");
    }

    setStatus("thinking");
    turnActiveRef.current = true;
    firstAudioReportedRef.current = false;
    sessionRef.current.sendClientContent({
      turns: text,
      turnComplete: true,
    });
  }, []);

  useEffect(() => stop, [stop]);

  return {
    connected,
    status,
    start,
    stop,
    sendText,
  };
}