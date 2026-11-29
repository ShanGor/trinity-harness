/**
 * Streams raw mono PCM16LE chunks into a Web Audio playback graph.
 *
 * The TTS service streams token-decoded audio chunks; AudioBufferSourceNodes
 * are scheduled back-to-back ahead of the playhead so playback is gapless once
 * the first chunk lands.
 */
export class PcmPlayer {
  private readonly context: AudioContext;
  private readonly ownsContext: boolean;
  private nextStartTime = 0;
  private audioEndTime = 0;
  /** Odd trailing byte carried over until the next chunk completes the sample. */
  private carry: Uint8Array | null = null;
  private startFrame: number | null = null;
  private started = false;
  private finished = false;
  private stopped = false;
  private readonly sources = new Set<AudioBufferSourceNode>();

  constructor(
    sampleRate: number,
    private readonly onEnded?: () => void,
    context?: AudioContext,
    private readonly onStarted?: () => void,
  ) {
    this.context = context ?? new AudioContext({ sampleRate });
    this.ownsContext = !context;
  }

  get sampleRate(): number {
    return this.context.sampleRate;
  }

  /** Resumes autoplay-suspended audio; call synchronously from a user gesture. */
  async resume(): Promise<void> {
    if (this.stopped) return;
    if (this.context.state !== 'running') await this.context.resume();
    if (this.context.state !== 'running') {
      throw new Error('Audio playback is blocked by the browser. Please click Play again.');
    }
  }

  /** Queues one little-endian signed 16-bit PCM chunk for playback. */
  append(chunk: Uint8Array): void {
    if (this.stopped || this.finished) return;
    const bytes = this.carry && this.carry.length > 0 ? concatBytes(this.carry, chunk) : chunk;
    this.carry = null;
    const frameCount = Math.floor(bytes.length / 2);
    if (frameCount === 0) {
      this.carry = bytes.slice();
      return;
    }
    if (bytes.length % 2 !== 0) this.carry = bytes.subarray(frameCount * 2).slice();
    const buffer = this.context.createBuffer(1, frameCount, this.context.sampleRate);
    const channel = buffer.getChannelData(0);
    const view = new DataView(bytes.buffer, bytes.byteOffset, frameCount * 2);
    for (let i = 0; i < frameCount; i += 1) {
      channel[i] = view.getInt16(i * 2, true) / 0x8000;
    }
    this.nextStartTime = Math.max(this.context.currentTime + 0.02, this.nextStartTime);
    if (!this.started && this.startFrame === null && this.onStarted) {
      const startTime = this.nextStartTime;
      // Follow the audio clock, including a suspended context. A network chunk
      // or successful synthesis alone does not mean playback has begun.
      const observeStart = (): void => {
        this.startFrame = null;
        if (this.stopped) return;
        if (this.context.state === 'running' && this.context.currentTime >= startTime) {
          this.notifyStarted();
        } else {
          this.startFrame = requestAnimationFrame(observeStart);
        }
      };
      this.startFrame = requestAnimationFrame(observeStart);
    }
    this.schedule(buffer);
    this.audioEndTime = this.nextStartTime;
  }

  private schedule(buffer: AudioBuffer): void {
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.context.destination);
    this.sources.add(source);
    source.onended = () => {
      // Very short clips can end between animation frames.
      if (!this.stopped) this.notifyStarted();
      source.disconnect();
      this.sources.delete(source);
      this.drainIfDone();
    };
    source.start(this.nextStartTime);
    this.nextStartTime += buffer.duration;
  }

  /** Signals that no more chunks will arrive; onEnded fires once playback drains. */
  finish(): void {
    if (this.stopped || this.finished) return;
    this.finished = true;
    if (this.nextStartTime > 0) {
      // Source ended means rendering finished, not that the output device has
      // played its buffered samples. Keep the graph alive with silence before
      // closing it (manual Play) or reopening the microphone (phone calls).
      // Older browsers do not report outputLatency; allow 100 ms in that case.
      const latency = (this.context.baseLatency || 0) + (this.context.outputLatency ?? 0.1) + 0.02;
      this.nextStartTime = Math.max(this.context.currentTime, this.nextStartTime);
      this.schedule(
        this.context.createBuffer(1, Math.ceil(latency * this.sampleRate), this.sampleRate),
      );
    }
    this.drainIfDone();
  }

  /** Immediately stops playback and releases the AudioContext. */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.startFrame !== null) cancelAnimationFrame(this.startFrame);
    this.startFrame = null;
    for (const source of this.sources) {
      source.onended = null;
      try {
        source.stop();
        source.disconnect();
      } catch {
        // Already ended sources reject stop(); nothing to clean up.
      }
    }
    this.sources.clear();
    if (this.ownsContext) void this.context.close();
  }

  private notifyStarted(): void {
    if (this.started) return;
    this.started = true;
    if (this.startFrame !== null) cancelAnimationFrame(this.startFrame);
    this.startFrame = null;
    this.onStarted?.();
  }

  private drainIfDone(): void {
    if (this.stopped || !this.finished || this.sources.size > 0) return;
    const outputTime = this.context.getOutputTimestamp?.().contextTime;
    if (outputTime && outputTime < this.audioEndTime) {
      // Reported latency can change while playing (for example Bluetooth).
      // Use device-clock evidence when available, checking again on the next
      // silent source's ended event rather than closing over audible samples.
      this.nextStartTime = Math.max(this.context.currentTime, this.nextStartTime);
      this.schedule(
        this.context.createBuffer(
          1,
          Math.ceil((this.audioEndTime - outputTime + 0.02) * this.sampleRate),
          this.sampleRate,
        ),
      );
      return;
    }
    this.stopped = true;
    if (this.startFrame !== null) cancelAnimationFrame(this.startFrame);
    this.startFrame = null;
    if (this.ownsContext) void this.context.close();
    this.onEnded?.();
  }
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}
