import { afterEach, describe, expect, it, vi } from "vitest";
import { StreamingAudioPlayer } from "../web/src/streaming-audio.js";

function audioBuffer(length: number, sampleRate: number): AudioBuffer {
  const channel = new Float32Array(length);
  return {
    length,
    sampleRate,
    duration: length / sampleRate,
    numberOfChannels: 1,
      getChannelData: () => channel,
  } as unknown as AudioBuffer;
}

class FakeSource {
  buffer: AudioBuffer | null = null;
  onended: (() => void) | null = null;
  start = vi.fn();
  connect = vi.fn();
  disconnect = vi.fn();
  stop = vi.fn();
}

class FakeAudioContext {
  currentTime = 10;
  state: AudioContextState = "running";
  sampleRate = 24000;
  destination = {} as AudioDestinationNode;
  resume = vi.fn(async () => { this.state = "running"; });
  close = vi.fn(async () => { this.state = "closed"; });
  createBuffer = vi.fn((_channels: number, length: number, sampleRate: number) => audioBuffer(length, sampleRate));
  decodeAudioData = vi.fn(async (buffer: ArrayBuffer) => audioBuffer(Math.floor(buffer.byteLength / 2), this.sampleRate));
  createBufferSource = vi.fn(() => new FakeSource());
}

function installAudioContext(): FakeAudioContext {
  const context = new FakeAudioContext();
  vi.stubGlobal("AudioContext", function () { return context; });
  return context;
}

function base64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("StreamingAudioPlayer", () => {
  it("decodes PCM incrementally and closes after scheduled audio ends", async () => {
    const context = installAudioContext();
    const player = new StreamingAudioPlayer();
    await player.start();

    const decoded = await player.push(base64(new Uint8Array([0, 0, 255, 127])), "pcm", 24000, "continuous");
    expect(decoded).toBe(true);
    const source = context.createBufferSource.mock.results[0]!.value as FakeSource;
    expect(source.buffer?.getChannelData(0)[1]).toBeCloseTo(32767 / 32768);
    expect(await player.finish("pcm", "continuous", 24000)).toBe(true);
    expect(context.close).not.toHaveBeenCalled();
    source.onended?.();
    expect(context.close).toHaveBeenCalledOnce();
  });

  it("schedules only the newly decoded suffix for continuous compressed audio", async () => {
    const context = installAudioContext();
    const player = new StreamingAudioPlayer();
    await player.start();

    expect(await player.push(base64(new Uint8Array(64 * 1024)), "mp3", 24000, "continuous")).toBe(true);
    expect(await player.push(base64(new Uint8Array(64 * 1024)), "mp3", 24000, "continuous")).toBe(true);

    const first = context.createBufferSource.mock.results[0]!.value as FakeSource;
    const second = context.createBufferSource.mock.results[1]!.value as FakeSource;
    expect(first.start.mock.calls[0]?.[1]).toBe(0);
    expect(second.start.mock.calls[0]?.[1]).toBe((64 * 1024 / 2) / 24000);
    expect(second.start.mock.calls[0]?.[2]).toBe((64 * 1024 / 2) / 24000);
  });

  it("closes the audio context when final compressed decoding fails", async () => {
    const context = installAudioContext();
    context.decodeAudioData.mockRejectedValue(new Error("invalid audio"));
    const player = new StreamingAudioPlayer();
    await player.start();

    expect(await player.push(base64(new Uint8Array(4)), "mp3", 24000, "continuous")).toBe(false);
    expect(await player.finish("mp3", "continuous", 24000)).toBe(false);
    expect(context.close).toHaveBeenCalledOnce();
  });

  it("does not recreate a context after stop wins a resume race", async () => {
    const context = installAudioContext();
    let release: (() => void) | undefined;
    context.resume.mockImplementation(() => new Promise<void>((resolve) => { release = resolve; }));
    const player = new StreamingAudioPlayer();

    const starting = player.start();
    player.stop();
    release?.();
    await expect(starting).resolves.toBeUndefined();
    expect(context.close).toHaveBeenCalledOnce();
  });

  it("does not reset the playback cursor when resume completes after audio was scheduled", async () => {
    const context = installAudioContext();
    let release: (() => void) | undefined;
    context.resume.mockImplementation(() => new Promise<void>((resolve) => { release = resolve; }));
    const player = new StreamingAudioPlayer();

    const starting = player.start();
    await player.push(base64(new Uint8Array(4)), "mp3", 24000, "independent");
    release?.();
    await starting;
    await player.push(base64(new Uint8Array(4)), "mp3", 24000, "independent");

    const first = context.createBufferSource.mock.results[0]!.value as FakeSource;
    const second = context.createBufferSource.mock.results[1]!.value as FakeSource;
    expect(second.start.mock.calls[0]?.[0]).toBeCloseTo(
      (first.start.mock.calls[0]?.[0] as number) + (first.buffer?.duration ?? 0),
    );
  });
});
