"use client";

import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";

type Status =
  | "idle"
  | "listening"
  | "transcribing"
  | "thinking"
  | "speaking"
  | "error";

type ToolExecution = {
  tool: string;
  input: Record<string, unknown>;
  output: unknown;
  latencyMs: number;
};

type Message = {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestamp?: string;
  latencyMs?: number;
  tools?: ToolExecution[];
};

const STATUS_TEXT: Record<Status, string> = {
  idle: "Ready to help",
  listening: "Listening...",
  transcribing: "Understanding your request...",
  thinking: "Checking Warp...",
  speaking: "Speaking...",
  error: "Something went wrong",
};

function newId() {
  return crypto.randomUUID();
}

function timestamp() {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function cleanReply(text: string) {
  return text
    .replace(/\*\*/g, "")
    .replace(/[`#_]/g, "")
    .replace(/[–—]/g, "-")
    .trim();
}

export default function Home() {
  const [status, setStatus] = useState<Status>("idle");
  const [messages, setMessages] = useState<Message[]>([
    {
      id: "welcome",
      role: "assistant",
      text: "Hi, I’m Warp Support. Ask me where your shipment is.",
    },
  ]);
  const [error, setError] = useState("");
  const [textInput, setTextInput] = useState("");

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingStartedAtRef = useRef<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, status]);

  useEffect(() => {
    return () => {
      mediaRecorderRef.current?.stream
        .getTracks()
        .forEach((track) => track.stop());

      if (audioRef.current) {
        audioRef.current.pause();
      }

      window.speechSynthesis?.cancel();
    };
  }, []);

  function stopPlayback() {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }

    window.speechSynthesis?.cancel();
  }

  function addMessage(message: Message) {
    setMessages((current) => [...current, message]);
  }

  async function playWithBrowserVoice(text: string) {
    await new Promise<void>((resolve, reject) => {
      if (!("speechSynthesis" in window)) {
        reject(new Error("Browser speech is unavailable."));
        return;
      }

      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = 1;
      utterance.pitch = 1;
      utterance.onend = () => resolve();
      utterance.onerror = () =>
        reject(new Error("Browser speech playback failed."));

      window.speechSynthesis.speak(utterance);
    });
  }

  async function speakReply(text: string) {
    try {
      const response = await fetch("/api/speak", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ text }),
      });

      if (!response.ok) {
        throw new Error("Voice generation failed.");
      }

      const audioBlob = await response.blob();
      const audioUrl = URL.createObjectURL(audioBlob);
      const audio = new Audio(audioUrl);

      audioRef.current = audio;

      await new Promise<void>((resolve, reject) => {
        audio.onended = () => {
          URL.revokeObjectURL(audioUrl);
          audioRef.current = null;
          resolve();
        };

        audio.onerror = () => {
          URL.revokeObjectURL(audioUrl);
          audioRef.current = null;
          reject(new Error("Audio playback failed."));
        };

        audio.play().catch(reject);
      });
    } catch {
      await playWithBrowserVoice(text);
    }
  }

  async function sendToAgent(userText: string) {
    setStatus("thinking");

    const response = await fetch("/api/agent", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ message: userText }),
    });

    const result = await response.json();

    if (!response.ok) {
      throw new Error(
        result?.error?.message ??
          "The support agent is temporarily unavailable.",
      );
    }

    const reply = cleanReply(result.data.reply);

    addMessage({
      id: newId(),
      role: "assistant",
      text: reply,
      timestamp: timestamp(),
      latencyMs: result.data.latencyMs,
      tools: result.data.tools,
    });

    setStatus("speaking");
    await speakReply(reply);
    setStatus("idle");
  }

  async function handleAudio(audioBlob: Blob) {
    try {
      if (audioBlob.size === 0) {
        throw new Error("No audio was recorded.");
      }

      setError("");
      setStatus("transcribing");

      const formData = new FormData();
      formData.append("audio", audioBlob, "question.webm");

      const response = await fetch("/api/transcribe", {
        method: "POST",
        body: formData,
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result?.error?.message ?? "Your audio could not be understood.",
        );
      }

      const userText = result.data.text.trim();

      if (!userText) {
        throw new Error("I didn’t hear anything. Please try again.");
      }

      addMessage({
        id: newId(),
        role: "user",
        text: userText,
        timestamp: timestamp(),
        latencyMs: result.data.latencyMs,
      });

      await sendToAgent(userText);
    } catch (caughtError) {
      const message =
        caughtError instanceof Error
          ? caughtError.message
          : "Please try again.";

      setError(message);
      setStatus("error");

      const spokenError =
        "Sorry, I couldn’t complete that request. Please try again.";

      addMessage({
        id: newId(),
        role: "assistant",
        text: spokenError,
        timestamp: timestamp(),
      });

      try {
        await playWithBrowserVoice(spokenError);
      } catch {
        // The visible error remains available if audio recovery also fails.
      }
    }
  }

  async function startRecording() {
    try {
      stopPlayback();
      setError("");

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      const preferredType = [
        "audio/webm;codecs=opus",
        "audio/webm",
      ].find((type) => MediaRecorder.isTypeSupported(type));

      const recorder = preferredType
        ? new MediaRecorder(stream, { mimeType: preferredType })
        : new MediaRecorder(stream);

      audioChunksRef.current = [];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());

        const audioBlob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });

        void handleAudio(audioBlob);
      };

      recordingStartedAtRef.current = Date.now();
      recorder.start();
      setStatus("listening");
    } catch {
      setError(
        "Microphone access was blocked. Allow microphone permission and try again.",
      );
      setStatus("error");
    }
  }

  function stopRecording() {
  const recorder = mediaRecorderRef.current;
  const startedAt = recordingStartedAtRef.current;

  if (recorder?.state !== "recording") {
    return;
  }

  if (startedAt && Date.now() - startedAt < 1_000) {
    setError("Keep recording for at least one second.");
    return;
  }

  recordingStartedAtRef.current = null;
  recorder.stop();
}

  async function submitText(text: string) {
    const trimmedText = text.trim();

    if (!trimmedText) {
      return;
    }

    try {
      stopPlayback();
      setError("");
      setTextInput("");

      addMessage({
        id: newId(),
        role: "user",
        text: trimmedText,
        timestamp: timestamp(),
      });

      await sendToAgent(trimmedText);
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Please try again.",
      );
      setStatus("error");
    }
  }

  function handleTextSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitText(textInput);
  }

  const processing =
    status === "transcribing" || status === "thinking";

  const buttonLabel =
  status === "listening"
    ? "Click to stop and send"
    : status === "speaking"
      ? "Interrupt and speak"
      : "Click to speak";

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">W</span>
          <span>WARP</span>
        </div>

        <div className="connection-status">
          <span className="status-dot" />
          Local freight API
        </div>
      </header>

      <section className="workspace">
        <aside className="context-panel">
          <p className="eyebrow">VOICE OPERATIONS</p>
          <h1>Shipment support that actually checks.</h1>
          <p className="intro">
            Ask naturally. Every shipment answer is grounded in the
            local Warp freight API.
          </p>

          <div className="capability-list">
            <div>
              <span>01</span>
              <p>
                <strong>Speak naturally</strong>
                Groq Whisper transcribes each request.
              </p>
            </div>
            <div>
              <span>02</span>
              <p>
                <strong>Grounded answers</strong>
                GPT-OSS calls the Warp tracking tool.
              </p>
            </div>
            <div>
              <span>03</span>
              <p>
                <strong>Voice response</strong>
                Groq Orpheus responds out loud.
              </p>
            </div>
          </div>

          <div className="example-card">
            <span>TRY SAYING</span>
            <button
              type="button"
              onClick={() =>
                void submitText("Where is shipment S-1001-IN?")
              }
              disabled={processing || status === "listening"}
            >
              “Where is shipment S-1001-IN?”
            </button>
            <button
              type="button"
              onClick={() =>
                void submitText("Where is shipment S-9999?")
              }
              disabled={processing || status === "listening"}
            >
              “Where is shipment S-9999?”
            </button>
          </div>
        </aside>

        <section className="agent-panel">
          <div className="agent-heading">
            <div>
              <p className="eyebrow">LIVE CONVERSATION</p>
              <h2>Warp Support</h2>
            </div>

            <button
              className="clear-button"
              type="button"
              onClick={() => {
                stopPlayback();
                setMessages([messages[0]]);
                setError("");
                setStatus("idle");
              }}
            >
              Clear
            </button>
          </div>

          <div className="transcript" aria-live="polite">
            {messages.map((message) => (
              <article
                key={message.id}
                className={`message ${message.role}`}
              >
                <div className="message-label">
                  <span>
                    {message.role === "user" ? "YOU" : "WARP"}
                  </span>
                  {message.timestamp && <time>{message.timestamp}</time>}
                </div>

                <p>{message.text}</p>

                {(message.latencyMs || message.tools?.length) && (
                  <div className="message-metadata">
                    {message.tools?.map((tool, index) => (
                      <span key={`${tool.tool}-${index}`}>
                        Tool: {tool.tool} · {tool.latencyMs} ms
                      </span>
                    ))}
                    {message.latencyMs && (
                      <span>Turn: {message.latencyMs} ms</span>
                    )}
                  </div>
                )}
              </article>
            ))}

            {processing && (
              <article className="message assistant pending">
                <div className="thinking-dots">
                  <span />
                  <span />
                  <span />
                </div>
                <p>{STATUS_TEXT[status]}</p>
              </article>
            )}

            <div ref={transcriptEndRef} />
          </div>

          <div className="voice-controls">
            <div className={`voice-state ${status}`}>
              <span className="voice-state-dot" />
              {STATUS_TEXT[status]}
            </div>

            {error && <p className="error-message">{error}</p>}

            <button
              className={`mic-button ${status}`}
              type="button"
              onClick={
                status === "listening"
                  ? stopRecording
                  : () => void startRecording()
              }
              disabled={processing}
              aria-label={buttonLabel}
            >
              <span className="mic-rings" />
              <svg
                viewBox="0 0 24 24"
                aria-hidden="true"
                width="28"
                height="28"
              >
                <path
                  fill="currentColor"
                  d="M12 14a3 3 0 0 0 3-3V5a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21H8v2h8v-2h-3v-3.08A7 7 0 0 0 19 11h-2Z"
                />
              </svg>
            </button>

            <p className="mic-label">{buttonLabel}</p>

            <form className="text-form" onSubmit={handleTextSubmit}>
              <input
                value={textInput}
                onChange={(event) => setTextInput(event.target.value)}
                placeholder="Or type a shipment question..."
                disabled={processing || status === "listening"}
              />
              <button
                type="submit"
                disabled={
                  processing ||
                  status === "listening" ||
                  !textInput.trim()
                }
              >
                Send
              </button>
            </form>

            <p className="privacy-note">
              Your microphone is active only while recording.
            </p>
          </div>
        </section>
      </section>
    </main>
  );
}