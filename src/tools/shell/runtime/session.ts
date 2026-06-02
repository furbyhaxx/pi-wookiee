import { spawnChild, type SpawnedChild, type SpawnOptions } from "./spawn.ts";
import { RingBuffer } from "./buffer.ts";

const CAP = 1024 * 1024;

export class ExecSession {
  private child?: SpawnedChild;
  private buf = new RingBuffer(CAP);
  private exited = false;
  private exitCode: number | null = null;
  private exitWaiters: Array<(code: number | null) => void> = [];
  readonly startedAt = Date.now();
  constructor(public readonly id: number, private readonly opts: SpawnOptions) {}

  get pid() { return this.child?.pid; }
  get hasExited() { return this.exited; }
  get code() { return this.exitCode; }
  get command() { return this.opts.command; }
  get tty() { return this.child?.tty ?? this.opts.tty; }

  start(): void {
    this.child = spawnChild(this.opts);
    this.child.onData((chunk) => this.buf.push(chunk));
    this.child.onExit((code) => {
      this.exited = true;
      this.exitCode = code;
      for (const w of this.exitWaiters) w(code);
      this.exitWaiters = [];
    });
  }

  write(data: string): boolean { return this.child?.write(data) ?? false; }
  outputText(): string { return this.buf.text(); }
  outputTruncated(): boolean { return this.buf.truncated; }
  kill(signal?: NodeJS.Signals): void { this.child?.kill(signal); }

  /** Resolve with exit code, or null on timeout (process still running). */
  waitForExit(timeoutMs: number): Promise<number | null> {
    if (this.exited) return Promise.resolve(this.exitCode);
    return new Promise((resolve) => {
      const onExit = (code: number | null) => { clearTimeout(timer); resolve(code); };
      const timer = setTimeout(() => {
        this.exitWaiters = this.exitWaiters.filter((w) => w !== onExit);
        resolve(null);
      }, timeoutMs);
      this.exitWaiters.push(onExit);
    });
  }
}
