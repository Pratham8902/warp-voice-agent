Warp Freight Voice Agent

A browser-based, full-duplex freight support agent built for Warp's engineeringtake-home. Customers can speak naturally, interrupt the agent while it istalking, and receive answers grounded in the supplied local freight API.

Demo capabilities

Track a shipment and retrieve its latest events

Rate-shop palletized freight using origin ZIP, destination ZIP, pallet count,total weight, and an optional pickup date

Retrieve invoice totals and payment status

Retrieve BOL and POD document links

Refuse booking, cancellation, dispatch, and other write operations

Recover conversationally from missing identifiers, unknown records, andupstream failures

Accept typed questions as an accessibility and testing fallback

Example requests:

Where is shipment S-1001-IN?
Quote two pallets weighing 1,000 pounds from 90001 to 60601.
What do I owe on order P-1001?
Show me the BOL for order P-1002.
Go ahead and book the cheapest quote.

The final request is intentionally refused because the agent is read-only.

Architecture

flowchart LR
    Browser["Browser microphone"] <-->|Streaming audio| Gemini["Gemini Live 3.1"]
    Browser -->|Ephemeral token request| Token["Next.js token route"]
    Gemini -->|Function call| Browser
    Browser -->|Validated tool request| Tools["Next.js tool gateway"]
    Tools --> Mock["Supplied Warp API mock"]
    Mock --> Tools
    Tools -->|Grounded result| Browser
    Browser -->|Function response| Gemini
    Gemini -->|Streaming speech| Browser

Layer

Implementation

UI and server routes

Next.js 16, React 19, TypeScript

Primary voice runtime

Gemini Live gemini-3.1-flash-live-preview

Browser authentication

One-use, short-lived Gemini token

Freight tools

Server-side Next.js gateway with Zod validation

Freight data

Supplied local Warp mock

Fallback pipeline

Groq Whisper, GPT-OSS 120B, and Orpheus

Audit trail

Git-ignored JSONL server logs

The long-lived Gemini key remains on the server. The browser receives only anephemeral token and cannot call the Warp mock directly.

Voice behavior

The primary path uses one persistent bidirectional Gemini Live session insteadof separate record, transcribe, reason, and synthesize requests.

Audio is streamed continuously while a call is active

Voice activity detection determines turn boundaries

Responses stream back as audio

Speaking while the agent is responding interrupts playback (barge-in)

The interface shows tool latency, time to first audio, and full-turn duration

The supplied quote endpoint deliberately adds several seconds of latency andoccasionally fails. The agent acknowledges the lookup, waits for the real toolresult, and never fills the delay with an invented rate.

Grounding and guardrails

All freight facts must come from one of four server-side tools:

Tool

Grounded result

track_shipment

Status, location, and recent events

get_freight_quote

Carrier options, rates, and transit days

get_invoice

Invoice total, balance, and payment status

get_documents

BOL and POD links

The live system instruction and tool gateway enforce these rules:

Never invent a status, event, price, balance, ETA, or document

Call the quote tool before stating any freight price

Treat found: false as not found and ask the caller to verify the reference

Normalize spoken tracking and order references before lookup

Never book, cancel, dispatch, or modify freight

Never claim a write action will be completed

Tool inputs and Warp responses are validated with Zod. The API client also usesbounded timeouts and retries for transient failures.

Run locally

Requirements

Node.js 20 or newer

A Gemini API key

A Groq API key only if the fallback pipeline is required

1. Install dependencies

cd voice-agent
npm install

2. Configure environment variables

Copy-Item .env.example .env.local

Then edit .env.local:

WARP_API_KEY=mock
WARP_API_BASE_URL=http://localhost:3001

GEMINI_API_KEY=your_key_here
GEMINI_LIVE_MODEL=gemini-3.1-flash-live-preview
GEMINI_LIVE_VOICE=Kore

# Optional fallback
GROQ_API_KEY=
GROQ_AGENT_MODEL=openai/gpt-oss-120b
GROQ_TRANSCRIPTION_MODEL=whisper-large-v3
GROQ_TTS_MODEL=canopylabs/orpheus-v1-english
GROQ_TTS_VOICE=troy

.env.local is Git-ignored.

3. Start the supplied Warp mock

From the repository root:

node mock/server.js

Verify it at http://localhost:3001/health.

4. Start the application

In another terminal:

cd voice-agent
npm run dev

Open http://localhost:3000 and allow microphone access.

Useful demo fixtures

Request

Expected grounded result

Shipment S-1001-IN

In transit; departed Amarillo, Texas

Shipment S-1002-DEL

Delivered in Chicago; signed by M. Ruiz

Shipment S-9999

Not found

Quote: 90001 to 60601, 2 pallets, 1,000 lb

Forward Air is cheapest and fastest at $432.29 and 3 days

Invoice for P-1001

$739.68, payment pending

Documents for P-1002

BOL and POD links

Verification

npm run lint
npx --no-install tsc --noEmit
npm run build
npm audit --omit=dev

Logging

Server-executed freight tool calls and fallback agent turns are appended to:

voice-agent/logs/voice-calls.jsonl

Records include timestamps, validated inputs, grounded outputs, and latency.The file is ignored by Git because transcripts and freight references maycontain customer information.

For production I would move this audit trail to a managed observability storewith redaction, retention, access controls, trace IDs, and alerts. Persistingevery Gemini Live transcript event reliably is the main remaining loggingimprovement.

Design tradeoffs

Gemini Live is the primary path because it provides natural streaming,automatic turn detection, and barge-in in a single session.

Freight tools remain server-side so browser clients cannot bypass validationor receive long-lived provider credentials.

The Groq implementation remains available as a fallback and as an independentlytestable HTTP pipeline.

The supplied mock is intentionally slow and failure-prone for quote requests;the application exposes this latency rather than masking it with fabricateddata.

Repository structure

mock/                              Supplied Warp API mock
voice-agent/
  src/app/                         Interface and server routes
  src/app/api/live-token/          Ephemeral Gemini token creation
  src/app/api/tools/               Validated freight tool gateway
  src/lib/use-gemini-live.ts       Live session and audio orchestration
  src/lib/live-config.ts           Voice configuration and guardrails
  src/lib/freight-tools.ts         Tool execution and input normalization
  src/lib/warp.ts                  Validated Warp API client
  src/lib/agent.ts                 Groq fallback tool-calling loop
  src/lib/call-log.ts              Structured JSONL audit logging
  logs/                            Runtime logs; Git-ignored
  CHALLENGE.md                     Original voice-agent brief
SUBMISSION.md                      Original submission instructions