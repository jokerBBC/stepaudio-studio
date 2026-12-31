export interface RecordedWav {
  file: File;
  duration: number;
}

function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeString = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index));
  };
  writeString(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index] ?? 0));
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    offset += 2;
  }
  return new Blob([buffer], { type: "audio/wav" });
}

export class WavRecorder {
  #context: AudioContext | null = null;
  #stream: MediaStream | null = null;
  #processor: ScriptProcessorNode | null = null;
  #chunks: Float32Array[] = [];
  #startedAt = 0;
  #sampleRate = 48000;

  async start(): Promise<void> {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const context = new AudioContext();
    await context.resume();
    const source = context.createMediaStreamSource(stream);
    const processor = context.createScriptProcessor(4096, 1, 1);
    this.#chunks = [];
    processor.onaudioprocess = (event) => {
      this.#chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
    };
    source.connect(processor);
    processor.connect(context.destination);
    this.#context = context;
    this.#stream = stream;
    this.#processor = processor;
    this.#sampleRate = context.sampleRate;
    this.#startedAt = performance.now();
  }

  async stop(): Promise<RecordedWav> {
    const context = this.#context;
    const stream = this.#stream;
    const processor = this.#processor;
    if (!context || !stream || !processor) throw new Error("Recorder is not running");
    processor.disconnect();
    stream.getTracks().forEach((track) => track.stop());
    await context.close();
    const length = this.#chunks.reduce((total, chunk) => total + chunk.length, 0);
    const samples = new Float32Array(length);
    let offset = 0;
    for (const chunk of this.#chunks) {
      samples.set(chunk, offset);
      offset += chunk.length;
    }
    const duration = (performance.now() - this.#startedAt) / 1000;
    this.#context = null;
    this.#stream = null;
    this.#processor = null;
    this.#chunks = [];
    return {
      file: new File([encodeWav(samples, this.#sampleRate)], "recording.wav", { type: "audio/wav" }),
      duration,
    };
  }

  cancel(): void {
    this.#processor?.disconnect();
    this.#stream?.getTracks().forEach((track) => track.stop());
    void this.#context?.close();
    this.#context = null;
    this.#stream = null;
    this.#processor = null;
    this.#chunks = [];
  }
}
