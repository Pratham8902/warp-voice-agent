"use client";

const INPUT_SAMPLE_RATE = 16_000;
const OUTPUT_SAMPLE_RATE = 24_000;

function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  const chunkSize = 0x8000;

  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(
      ...bytes.subarray(offset, offset + chunkSize),
    );
  }

  return btoa(binary);
}

function base64ToBytes(base64: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return bytes;
}

function resample(
  input: Float32Array,
  inputRate: number,
  outputRate: number,
) {
  if (inputRate === outputRate) {
    return input;
  }

  const ratio = inputRate / outputRate;
  const outputLength = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(outputLength);

  for (let index = 0; index < outputLength; index += 1) {
    const sourcePosition = index * ratio;
    const lower = Math.floor(sourcePosition);
    const upper = Math.min(lower + 1, input.length - 1);
    const fraction = sourcePosition - lower;
    output[index] =
      input[lower] * (1 - fraction) + input[upper] * fraction;
  }

  return output;
}

function encodePcm16(samples: Float32Array) {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);

  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index]));
    view.setInt16(
      index * 2,
      sample < 0 ? sample * 0x8000 : sample * 0x7fff,
      true,
    );
  }

  return bytesToBase64(new Uint8Array(buffer));
}

export type MicrophoneStream = {
  stop: () => void;
  sampleRate: number;
};

export async function startMicrophoneStream(options: {
  onAudio: (base64Pcm: string, mimeType: string) => void;
  onVoiceEnergy?: (rootMeanSquare: number) => void;
}): Promise<MicrophoneStream> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });
  const context = new AudioContext({
    latencyHint: "interactive",
  });
  await context.resume();

  const source = context.createMediaStreamSource(stream);
  const processor = context.createScriptProcessor(2048, 1, 1);
  const silentGain = context.createGain();
  silentGain.gain.value = 0;

  processor.onaudioprocess = (event) => {
    const input = event.inputBuffer.getChannelData(0);
    let sum = 0;

    for (const sample of input) {
      sum += sample * sample;
    }

    options.onVoiceEnergy?.(Math.sqrt(sum / input.length));

    const samples = resample(
      input,
      context.sampleRate,
      INPUT_SAMPLE_RATE,
    );
    options.onAudio(
      encodePcm16(samples),
      `audio/pcm;rate=${INPUT_SAMPLE_RATE}`,
    );
  };

  source.connect(processor);
  processor.connect(silentGain);
  silentGain.connect(context.destination);

  return {
    sampleRate: INPUT_SAMPLE_RATE,
    stop() {
      processor.onaudioprocess = null;
      source.disconnect();
      processor.disconnect();
      silentGain.disconnect();
      stream.getTracks().forEach((track) => track.stop());
      void context.close();
    },
  };
}

export class PcmAudioPlayer {
  private context: AudioContext | null = null;
  private nextStartTime = 0;
  private sources = new Set<AudioBufferSourceNode>();

  async prepare() {
    if (!this.context || this.context.state === "closed") {
      this.context = new AudioContext({
        sampleRate: OUTPUT_SAMPLE_RATE,
        latencyHint: "interactive",
      });
    }

    await this.context.resume();
  }

  get isPlaying() {
    return this.sources.size > 0;
  }

  async enqueue(base64Pcm: string, mimeType?: string) {
    await this.prepare();
    const context = this.context;

    if (!context) {
      return;
    }

    const match = mimeType?.match(/rate=(\d+)/i);
    const sampleRate = match ? Number(match[1]) : OUTPUT_SAMPLE_RATE;
    const bytes = base64ToBytes(base64Pcm);
    const view = new DataView(
      bytes.buffer,
      bytes.byteOffset,
      bytes.byteLength,
    );
    const sampleCount = Math.floor(bytes.byteLength / 2);
    const buffer = context.createBuffer(1, sampleCount, sampleRate);
    const channel = buffer.getChannelData(0);

    for (let index = 0; index < sampleCount; index += 1) {
      channel[index] = view.getInt16(index * 2, true) / 0x8000;
    }

    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.onended = () => {
      source.disconnect();
      this.sources.delete(source);
    };

    const startAt = Math.max(
      context.currentTime + 0.015,
      this.nextStartTime,
    );
    source.start(startAt);
    this.nextStartTime = startAt + buffer.duration;
    this.sources.add(source);
  }

  stop() {
    for (const source of this.sources) {
      try {
        source.stop();
      } catch {
        // The source may already have ended.
      }
      source.disconnect();
    }

    this.sources.clear();
    this.nextStartTime = this.context?.currentTime ?? 0;
  }

  close() {
    this.stop();

    if (this.context && this.context.state !== "closed") {
      void this.context.close();
    }

    this.context = null;
  }
}
