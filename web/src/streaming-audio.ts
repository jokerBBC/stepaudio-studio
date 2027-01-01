import type { ResponseFormat } from "../../src/shared/types.js";

export type TtsPlaybackMode = "independent" | "continuous";

const MAX_PENDING_BYTES = 100 * 1024 * 1024;
const MAX_INCREMENTAL_DECODE_BYTES = 8 * 1024 * 1024;
const INITIAL_DECODE_BYTES = 64 * 1024;

function concatBytes(left: Uint8Array, right: Uint8Array): Uint8Array {
  if (!left.byteLength) return right;
  if (!right.byteLength) return left;
  const combined = new Uint8Array(left.byteLength + right.byteLength);
  combined.set(left, 0);
  combined.set(right, left.byteLength);
  return combined;
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export class StreamingAudioPlayer {
  #context: AudioContext | undefined;
  #nextStart = 0;
  #sources = new Set<AudioBufferSourceNode>();
  #finishing = false;
  #closed = false;
  #hasScheduled = false;
  #pendingChunks: Uint8Array[] = [];
  #pendingBytes = 0;
  #pcmRemainder = new Uint8Array(0);
  #decodedFrames = 0;
  #nextDecodeBytes = INITIAL_DECODE_BYTES;
  #decodeFailed = false;

  async start(): Promise<void> {
    if (this.#closed) return;
    if (!this.#context) {
      const context = new AudioContext();
      this.#context = context;
      try {
        await context.resume();
      } catch (error) {
        this.stop();
        throw error;
      }
      if (this.#closed || this.#context !== context) return;
      if (!this.#hasScheduled) this.#nextStart = context.currentTime + 0.06;
    } else if (this.#context.state === "suspended") {
      const context = this.#context;
      try {
        await context.resume();
      } catch (error) {
        this.stop();
        throw error;
      }
      if (this.#closed || this.#context !== context) return;
      if (!this.#hasScheduled) this.#nextStart = context.currentTime + 0.06;
    }
  }

  async push(base64: string, format: ResponseFormat, sampleRate: number, mode: TtsPlaybackMode): Promise<boolean> {
    if (this.#closed || !this.#context) return false;
    const bytes = decodeBase64(base64);
    if (format === "pcm") return this.#pushPcm(bytes, sampleRate);
    if (mode === "independent") return this.#pushIndependent(bytes);
    return this.#pushContinuous(bytes);
  }

  async finish(format: ResponseFormat, mode: TtsPlaybackMode, _sampleRate: number): Promise<boolean> {
    if (!this.#context || this.#closed) {
      this.stop();
      return false;
    }
    if (format === "pcm" && this.#pcmRemainder.byteLength) {
      this.stop();
      return false;
    }
    if (mode === "independent" && this.#decodeFailed) {
      this.stop();
      return false;
    }
    if (mode === "continuous" && this.#pendingBytes) {
      try {
        const buffer = await this.#decodePending();
        this.#scheduleDecodedSuffix(buffer);
        this.#clearPending();
      } catch {
        this.stop();
        return false;
      }
    }
    this.#finishing = true;
    this.#closeWhenIdle();
    return true;
  }

  stop(): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const source of this.#sources) {
      try { source.stop(); } catch { /* Already stopped. */ }
    }
    this.#sources.clear();
    this.#clearPending();
    this.#pcmRemainder = new Uint8Array(0);
    if (this.#context) void this.#context.close();
    this.#context = undefined;
  }

  #pushPcm(bytes: Uint8Array, sampleRate: number): boolean {
    const data = concatBytes(this.#pcmRemainder, bytes);
    const evenLength = data.byteLength - (data.byteLength % 2);
    if (evenLength) {
      const buffer = this.#decodePcm(data.subarray(0, evenLength), sampleRate);
      this.#schedule(buffer);
    }
    this.#pcmRemainder = evenLength < data.byteLength ? data.slice(evenLength) : new Uint8Array(0);
    return true;
  }

  async #pushIndependent(bytes: Uint8Array): Promise<boolean> {
    if (this.#decodeFailed) return false;
    try {
      const buffer = await this.#decodeBytes(bytes);
      this.#schedule(buffer);
      return true;
    } catch {
      this.#decodeFailed = true;
      return false;
    }
  }

  async #pushContinuous(bytes: Uint8Array): Promise<boolean> {
    this.#pendingChunks.push(bytes);
    this.#pendingBytes += bytes.byteLength;
    if (this.#pendingBytes > MAX_PENDING_BYTES) {
      this.stop();
      return false;
    }
    if (this.#pendingBytes < this.#nextDecodeBytes || this.#pendingBytes > MAX_INCREMENTAL_DECODE_BYTES) return false;
    try {
      const buffer = await this.#decodePending();
      this.#scheduleDecodedSuffix(buffer);
      this.#nextDecodeBytes = Math.min(
        MAX_INCREMENTAL_DECODE_BYTES,
        Math.max(this.#nextDecodeBytes * 2, this.#pendingBytes + INITIAL_DECODE_BYTES),
      );
      return true;
    } catch {
      this.#nextDecodeBytes = Math.min(
        MAX_INCREMENTAL_DECODE_BYTES,
        Math.max(this.#nextDecodeBytes * 2, this.#pendingBytes + INITIAL_DECODE_BYTES),
      );
      return false;
    }
  }

  async #decodePending(): Promise<AudioBuffer> {
    const bytes = new Uint8Array(this.#pendingBytes);
    let offset = 0;
    for (const chunk of this.#pendingChunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return this.#decodeBytes(bytes);
  }

  async #decodeBytes(bytes: Uint8Array): Promise<AudioBuffer> {
    if (!this.#context) throw new Error("AudioContext is not running");
    const buffer = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
      ? bytes.buffer as ArrayBuffer
      : new Uint8Array(bytes).buffer;
    return this.#context.decodeAudioData(buffer);
  }

  #decodePcm(bytes: Uint8Array, sampleRate: number): AudioBuffer {
    if (!this.#context) throw new Error("AudioContext is not running");
    if (bytes.byteLength % 2 !== 0) throw new Error("PCM chunk is not 16-bit aligned");
    const sampleCount = bytes.byteLength / 2;
    const buffer = this.#context.createBuffer(1, sampleCount, sampleRate);
    const channel = buffer.getChannelData(0);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let index = 0; index < sampleCount; index += 1) channel[index] = view.getInt16(index * 2, true) / 32768;
    return buffer;
  }

  #scheduleDecodedSuffix(buffer: AudioBuffer): void {
    const startFrame = Math.min(this.#decodedFrames, buffer.length);
    this.#decodedFrames = Math.max(this.#decodedFrames, buffer.length);
    if (buffer.length > startFrame) this.#schedule(buffer, startFrame);
  }

  #schedule(buffer: AudioBuffer, offsetFrames = 0): void {
    if (!this.#context || this.#closed) return;
    const offset = offsetFrames / buffer.sampleRate;
    const duration = (buffer.length - offsetFrames) / buffer.sampleRate;
    if (duration <= 0) return;
    const source = this.#context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.#context.destination);
    this.#nextStart = Math.max(this.#nextStart, this.#context.currentTime + 0.02);
    source.start(this.#nextStart, offset, duration);
    this.#nextStart += duration;
    this.#hasScheduled = true;
    this.#sources.add(source);
    source.onended = () => {
      this.#sources.delete(source);
      source.disconnect();
      this.#closeWhenIdle();
    };
  }

  #clearPending(): void {
    this.#pendingChunks = [];
    this.#pendingBytes = 0;
  }

  #closeWhenIdle(): void {
    if (this.#finishing && !this.#sources.size && this.#context && !this.#closed) {
      this.#closed = true;
      void this.#context.close();
      this.#context = undefined;
    }
  }
}
