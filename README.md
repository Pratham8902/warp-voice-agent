# Warp Support Voice Agent

A browser-based voice support agent that answers shipment questions using live data from Warp’s local freight API mock.

Speak naturally, receive a spoken response, and inspect the transcript, tool calls, and measured latency in the interface.

## What works

- Browser microphone recording
- Speech-to-text with Groq Whisper Large V3
- Agent reasoning and function calling with GPT-OSS 120B
- Genuine `track_shipment` calls against the Warp mock
- Spoken responses with Groq Orpheus
- Graceful handling of unknown shipments and upstream failures
- Click-to-interrupt spoken responses
- Visible transcript, tool usage, and latency
- Persistent JSONL call logging
- Server-side secrets only
- Text input for accessibility and easier testing

## Architecture

```mermaid
flowchart TD
    A["Browser microphone"] --> B["POST /api/transcribe"]
    B --> C["Whisper Large V3"]
    C --> D["POST /api/agent"]
    D --> E["GPT-OSS 120B"]
    E --> F["track_shipment tool"]
    F --> G["Warp local mock"]
    G --> E
    E --> H["POST /api/speak"]
    H --> I["Orpheus TTS"]
    I --> A
```

| Component | Choice |
|---|---|
| Application | Next.js, React, TypeScript |
| Speech-to-text | Groq `whisper-large-v3` |
| Agent | Groq `openai/gpt-oss-120b` |
| Text-to-speech | Groq `canopylabs/orpheus-v1-english` |
| Freight data | Supplied Warp local mock |
| Validation | Zod |
| Call storage | Local JSONL |
| Styling | Tailwind entry point with custom CSS |

## Run locally

### Prerequisites

- Node.js 20 or newer
- A free [Groq API key](https://console.groq.com/keys)
- Acceptance of the free [Orpheus model terms](https://console.groq.com/playground?model=canopylabs%2Forpheus-v1-english)

### 1. Install the application

```bash
cd voice-agent
npm install
```

### 2. Configure the environment

Copy the example file:

```bash
cp .env.example .env.local
```

On PowerShell:

```powershell
Copy-Item .env.example .env.local
```

Add your Groq API key to `.env.local`:

```env
WARP_API_KEY=mock
WARP_API_BASE_URL=http://localhost:3001

GROQ_API_KEY=your_key_here
GROQ_AGENT_MODEL=openai/gpt-oss-120b
GROQ_TRANSCRIPTION_MODEL=whisper-large-v3
GROQ_TTS_MODEL=canopylabs/orpheus-v1-english
GROQ_TTS_VOICE=troy
```

`.env.local` is Git-ignored. API keys are used only by server-side routes.

### 3. Start the Warp mock

From the repository root:

```bash
node mock/server.js
```

The mock runs at `http://localhost:3001`.

Verify it at:

```text
http://localhost:3001/health
```

### 4. Start the voice agent

From `voice-agent`:

```bash
npm run dev
```

Open:

```text
http://localhost:3000
```

Allow microphone permission when prompted.

## Demo fixtures

| Tracking number | Expected result |
|---|---|
| `S-1001-IN` | In transit, departed Amarillo, Texas |
| `S-1002-DEL` | Delivered in Chicago, signed by M. Ruiz |
| `S-1003-CAN` | Canceled |
| `S-9999` | Not found; agent asks the caller to verify it |

A useful demo sequence is:

1. Say: “Where is shipment S dash one zero zero two dash D E L?”
2. Confirm that the delivered response is read aloud.
3. Say: “Where is shipment S dash nine nine nine nine?”
4. Confirm that the agent reports it as not found without inventing data.

## Grounding and guardrails

Shipment facts come exclusively from the `track_shipment` function.

The agent:

- Calls the Warp mock before reporting shipment information
- Normalizes tracking numbers before lookup
- Never invents status, location, price, or ETA
- Asks for a tracking number when one is missing
- Handles `not_found`, timeouts, malformed input, and transient upstream errors
- Is explicitly read-only
- Never calls or claims to call a booking endpoint

The Warp client applies schema validation, request timeouts, and one bounded retry for transient failures.

## Logging

Successful and failed agent turns are written to:

```text
voice-agent/logs/voice-calls.jsonl
```

Each record contains:

- UTC timestamp
- Provider and model
- User and assistant transcript
- Tool name, input, output, and tool latency
- Agent and route latency
- Error information when applicable

The JSONL file is excluded from Git because transcripts can contain customer information.

For production, I would send the same structured records to an append-only observability store and add retention controls, redaction, access policies, dashboards, and alerting.

## Verification

```bash
npm run lint
npx --no-install tsc --noEmit
npm run build
npm audit --omit=dev
```

Current verification:

- ESLint passes
- TypeScript passes
- Optimized Next.js build passes
- Production dependency audit reports zero vulnerabilities

## Decisions & tradeoffs

### Provider substitution

The supplied brief recommends OpenAI and ElevenLabs and describes free or trial access. During implementation:

- The OpenAI API account returned `429 quota exceeded`.
- ElevenLabs returned `402 payment required` for Voice Library API use.
- I chose not to make successful execution dependent on paid credits for an evaluation project.

I substituted Groq’s free-tier APIs:

- GPT-OSS 120B for reasoning and tool calling
- Whisper Large V3 for transcription
- Orpheus for speech generation

This preserves the intended architecture and product behavior while requiring only one free provider key. The provider choice is isolated behind server routes and can be replaced without changing the browser interface or Warp tool.

### Scope

I prioritized one freight workflow done end-to-end:

- Track a valid shipment
- Recover naturally when a shipment is not found

I intentionally did not add quote, invoice, document, or booking flows. Booking is outside the permitted read-only scope.

### Whisper model choice

I tested both Whisper Large V3 Turbo and the full Whisper Large V3 model. The full model more reliably captured spoken tracking numbers and complete requests while still producing acceptable measured latency, so accuracy won over the small theoretical speed advantage.

### Latency

The interface exposes measured transcription, tool, and agent latency. TTS is streamed from the server route, although the browser currently buffers the returned audio blob before playback.

With more time, I would stream audio directly into a playback pipeline and overlap speech generation with response generation.

### Storage

JSONL provides durable, inspectable local logging appropriate for this take-home. It is not a production analytics system.

## What I would do next

1. Stream tokens and audio for faster time-to-first-speech.
2. Add server-side voice activity detection and silence rejection.
3. Persist conversation history across multiple turns.
4. Add quote, invoice, and document tools.
5. Move logs to a managed analytics store with PII controls.
6. Add automated tests for tool validation, retries, and API routes.
7. Add distributed tracing across transcription, agent, Warp, and TTS calls.
8. Deploy behind authentication and rate limiting.

## Repository structure

```text
mock/                         Supplied Warp API mock
voice-agent/
  src/app/                    Interface and server routes
  src/lib/agent.ts            GPT-OSS tool-calling loop
  src/lib/warp.ts             Validated Warp API client
  src/lib/call-log.ts         Persistent structured logging
  logs/                       Runtime JSONL logs; Git-ignored
voice-agent/CHALLENGE.md      Original voice-agent brief
SUBMISSION.md                 Original submission instructions
```