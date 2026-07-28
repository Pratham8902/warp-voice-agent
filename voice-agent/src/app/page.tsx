"use client";

import type { FormEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  type LiveConnectionStatus,
  type LiveToolExecution,
  useGeminiLive,
} from "@/lib/use-gemini-live";

type Message = {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestamp?: string;
  latencyMs?: number;
  firstAudioLatencyMs?: number;
  tools?: LiveToolExecution[];
  interrupted?: boolean;
};

const WELCOME_MESSAGE: Message = {
  id: "welcome",
  role: "assistant",
  text: "Hi, I’m Warp Support. Start a live call, then ask about a shipment, quote, invoice, or document.",
};

const STATUS_TEXT: Record<LiveConnectionStatus, string> = {
  disconnected: "Ready to start",
  connecting: "Connecting live voice...",
  listening: "Listening — speak anytime",
  thinking: "Understanding...",
  checking: "Checking the Warp API...",
  speaking: "Speaking — interrupt anytime",
  error: "Live voice needs attention",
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

function mergeTranscript(current: string, incoming: string) {
  if (!current) {
    return incoming.trimStart();
  }

  if (incoming.startsWith(current)) {
    return incoming;
  }

  if (current.endsWith(incoming)) {
    return current;
  }

  // Gemini Live sends transcription deltas at arbitrary character
  // boundaries (for example "ship" followed by "ment"). The delta
  // already contains whitespace when a word boundary is intended.
  return `${current}${incoming}`;
}

function documentLinks(tools?: LiveToolExecution[]) {
  const links: Array<{ type: string; url: string }> = [];

  for (const execution of tools ?? []) {
    if (
      execution.tool !== "get_documents" ||
      !execution.output ||
      typeof execution.output !== "object"
    ) {
      continue;
    }

    const documents = (
      execution.output as {
        documents?: Array<{ type?: string; url?: string }>;
      }
    ).documents;

    for (const document of documents ?? []) {
      if (document.url) {
        links.push({
          type: (document.type ?? "document").toUpperCase(),
          url: document.url,
        });
      }
    }
  }

  return links;
}

export default function Home() {
  const [messages, setMessages] = useState<Message[]>([
    WELCOME_MESSAGE,
  ]);
  const [error, setError] = useState("");
  const [textInput, setTextInput] = useState("");

  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const inputMessageIdRef = useRef<string | null>(null);
  const outputMessageIdRef = useRef<string | null>(null);
  const turnStartedAtRef = useRef<number | null>(null);
  const firstAudioLatencyRef = useRef<number | null>(null);
  const turnToolsRef = useRef<LiveToolExecution[]>([]);

  const updateTranscript = useCallback(
    (role: Message["role"], text: string) => {
      const messageIdRef =
        role === "user"
          ? inputMessageIdRef
          : outputMessageIdRef;

      if (!messageIdRef.current) {
        messageIdRef.current = newId();

        if (role === "user") {
          turnStartedAtRef.current = performance.now();
        }

        const message: Message = {
          id: messageIdRef.current,
          role,
          text: text.trimStart(),
          timestamp: timestamp(),
          ...(role === "assistant" &&
          firstAudioLatencyRef.current !== null
            ? {
                firstAudioLatencyMs:
                  firstAudioLatencyRef.current,
              }
            : {}),
          ...(role === "assistant" &&
          turnToolsRef.current.length > 0
            ? { tools: [...turnToolsRef.current] }
            : {}),
        };
        setMessages((current) => [...current, message]);
        return;
      }

      const id = messageIdRef.current;
      setMessages((current) =>
        current.map((message) =>
          message.id === id
            ? {
                ...message,
                text: mergeTranscript(message.text, text),
              }
            : message,
        ),
      );
    },
    [],
  );

  const handleTurnComplete = useCallback(() => {
    const outputId = outputMessageIdRef.current;
    const elapsed =
      turnStartedAtRef.current === null
        ? undefined
        : Math.round(
            performance.now() - turnStartedAtRef.current,
          );

    if (outputId) {
      setMessages((current) =>
        current.map((message) =>
          message.id === outputId
            ? {
                ...message,
                latencyMs: elapsed,
                firstAudioLatencyMs:
                  firstAudioLatencyRef.current ??
                  message.firstAudioLatencyMs,
                tools:
                  turnToolsRef.current.length > 0
                    ? [...turnToolsRef.current]
                    : message.tools,
              }
            : message,
        ),
      );
    }

    inputMessageIdRef.current = null;
    outputMessageIdRef.current = null;
    turnStartedAtRef.current = null;
    firstAudioLatencyRef.current = null;
    turnToolsRef.current = [];
  }, []);

  const handleFirstAudio = useCallback(() => {
    if (
      turnStartedAtRef.current === null ||
      firstAudioLatencyRef.current !== null
    ) {
      return;
    }

    firstAudioLatencyRef.current = Math.round(
      performance.now() - turnStartedAtRef.current,
    );
  }, []);

  const handleInterrupted = useCallback(() => {
    const outputId = outputMessageIdRef.current;

    if (outputId) {
      setMessages((current) =>
        current.map((message) =>
          message.id === outputId
            ? { ...message, interrupted: true }
            : message,
        ),
      );
    }

    outputMessageIdRef.current = null;
    inputMessageIdRef.current = null;
    turnStartedAtRef.current = performance.now();
    firstAudioLatencyRef.current = null;
    turnToolsRef.current = [];
  }, []);

  const handleToolComplete = useCallback(
    (execution: LiveToolExecution) => {
      turnToolsRef.current.push(execution);
      const outputId = outputMessageIdRef.current;

      if (outputId) {
        setMessages((current) =>
          current.map((message) =>
            message.id === outputId
              ? {
                  ...message,
                  tools: [...turnToolsRef.current],
                }
              : message,
          ),
        );
      }
    },
    [],
  );

  const live = useGeminiLive({
    onInputTranscript: (text) =>
      updateTranscript("user", text),
    onOutputTranscript: (text) =>
      updateTranscript("assistant", text),
    onFirstAudio: handleFirstAudio,
    onTurnComplete: handleTurnComplete,
    onInterrupted: handleInterrupted,
    onToolStart: () => setError(""),
    onToolComplete: handleToolComplete,
    onError: setError,
  });

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({
      behavior: "smooth",
    });
  }, [messages, live.status]);

  async function startCall() {
    setError("");

    try {
      await live.start();
    } catch {
      // useGeminiLive publishes the actionable error.
    }
  }

  function endCall() {
    live.stop();
    handleTurnComplete();
  }

  async function submitText(text: string) {
    const trimmed = text.trim();

    if (!trimmed) {
      return;
    }

    setError("");

    try {
      if (!live.connected) {
        await live.start();
      }

      turnStartedAtRef.current = performance.now();
      inputMessageIdRef.current = null;
      outputMessageIdRef.current = null;
      firstAudioLatencyRef.current = null;
      turnToolsRef.current = [];

      setMessages((current) => [
        ...current,
        {
          id: newId(),
          role: "user",
          text: trimmed,
          timestamp: timestamp(),
        },
      ]);
      setTextInput("");
      live.sendText(trimmed);
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "The message could not be sent.",
      );
    }
  }

  function handleTextSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitText(textInput);
  }

  function clearTranscript() {
    setMessages([WELCOME_MESSAGE]);
    setError("");
    inputMessageIdRef.current = null;
    outputMessageIdRef.current = null;
    turnStartedAtRef.current = null;
    firstAudioLatencyRef.current = null;
    turnToolsRef.current = [];
  }

  const busy = live.status === "connecting";
  const callLabel = live.connected
    ? "End live call"
    : "Start live call";

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">W</span>
          <span>WARP</span>
        </div>

        <div className="connection-status">
          <span
            className={`status-dot ${
              live.connected ? "connected" : ""
            }`}
          />
          {live.connected
            ? "Gemini Live + local freight API"
            : "Local freight API ready"}
        </div>
      </header>

      <section className="workspace">
        <aside className="context-panel">
          <p className="eyebrow">VOICE OPERATIONS</p>
          <h1>Freight support that actually checks.</h1>
          <p className="intro">
            A full-duplex voice agent grounded in Warp’s freight API.
            Speak naturally, interrupt whenever you need to, and keep
            the conversation moving.
          </p>

          <div className="capability-list">
            <div>
              <span>01</span>
              <p>
                <strong>Natural turn-taking</strong>
                Streaming audio, automatic VAD, and real barge-in.
              </p>
            </div>
            <div>
              <span>02</span>
              <p>
                <strong>Four grounded tools</strong>
                Tracking, quotes, invoices, and documents.
              </p>
            </div>
            <div>
              <span>03</span>
              <p>
                <strong>Read-only by design</strong>
                No booking, promises, or invented freight facts.
              </p>
            </div>
          </div>

          <div className="example-card">
            <span>TRY ASKING</span>
            <button
              type="button"
              onClick={() =>
                void submitText("Where is shipment S-1001-IN?")
              }
              disabled={busy}
            >
              “Where is shipment S-1001-IN?”
            </button>
            <button
              type="button"
              onClick={() =>
                void submitText(
                  "What would it cost to ship two pallets weighing 1,000 pounds from 90001 to 60601?",
                )
              }
              disabled={busy}
            >
              “Quote two pallets from 90001 to 60601.”
            </button>
            <button
              type="button"
              onClick={() =>
                void submitText("What do I owe on order P-1001?")
              }
              disabled={busy}
            >
              “What do I owe on order P-1001?”
            </button>
            <button
              type="button"
              onClick={() =>
                void submitText("Send me the BOL for P-1002.")
              }
              disabled={busy}
            >
              “Send me the BOL for P-1002.”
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
              onClick={clearTranscript}
            >
              Clear
            </button>
          </div>

          <div className="transcript" aria-live="polite">
            {messages.map((message) => {
              const links = documentLinks(message.tools);

              return (
                <article
                  key={message.id}
                  className={`message ${message.role}`}
                >
                  <div className="message-label">
                    <span>
                      {message.role === "user" ? "YOU" : "WARP"}
                    </span>
                    {message.timestamp && (
                      <time>{message.timestamp}</time>
                    )}
                  </div>

                  <p>{message.text}</p>

                  {links.length > 0 && (
                    <div className="document-links">
                      {links.map((link) => (
                        <a
                          key={`${link.type}-${link.url}`}
                          href={link.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Open {link.type}
                        </a>
                      ))}
                    </div>
                  )}

                  {(message.latencyMs ||
                    message.firstAudioLatencyMs ||
                    message.tools?.length ||
                    message.interrupted) && (
                    <div className="message-metadata">
                      {message.tools?.map((tool, index) => (
                        <span key={`${tool.tool}-${index}`}>
                          Tool: {tool.tool} · {tool.latencyMs} ms
                        </span>
                      ))}
                      {message.firstAudioLatencyMs && (
                        <span>
                          First audio: {message.firstAudioLatencyMs} ms
                        </span>
                      )}
                      {message.latencyMs && (
                        <span>
                          Full turn: {message.latencyMs} ms
                        </span>
                      )}
                      {message.interrupted && (
                        <span>Interrupted by caller</span>
                      )}
                    </div>
                  )}
                </article>
              );
            })}

            {(live.status === "thinking" ||
              live.status === "checking") && (
              <article className="message assistant pending">
                <div className="thinking-dots">
                  <span />
                  <span />
                  <span />
                </div>
                <p>{STATUS_TEXT[live.status]}</p>
              </article>
            )}

            <div ref={transcriptEndRef} />
          </div>

          <div className="voice-controls">
            <div className={`voice-state ${live.status}`}>
              <span className="voice-state-dot" />
              {STATUS_TEXT[live.status]}
            </div>

            {error && <p className="error-message">{error}</p>}

            <button
              className={`mic-button ${live.status}`}
              type="button"
              onClick={
                live.connected
                  ? endCall
                  : () => void startCall()
              }
              disabled={busy}
              aria-label={callLabel}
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

            <p className="mic-label">
              {live.connected
                ? "Live mic on — speak or interrupt anytime"
                : callLabel}
            </p>

            <form className="text-form" onSubmit={handleTextSubmit}>
              <input
                value={textInput}
                onChange={(event) =>
                  setTextInput(event.target.value)
                }
                placeholder="Or type a freight question..."
                disabled={busy}
              />
              <button
                type="submit"
                disabled={busy || !textInput.trim()}
              >
                Send
              </button>
            </form>

            <p className="privacy-note">
              The microphone streams only during an active call.
              Freight actions are read-only.
            </p>
          </div>
        </section>
      </section>
    </main>
  );
}