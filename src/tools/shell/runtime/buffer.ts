/** Keeps the first and last bytes under a byte cap, eliding the middle. */
export class RingBuffer {
  private chunks: Buffer[] = [];
  private total = 0;
  truncated = false;
  constructor(private readonly cap: number) {}

  push(chunk: Buffer): void {
    this.chunks.push(chunk);
    this.total += chunk.length;
    if (this.total > this.cap) this.compact();
  }

  private compact(): void {
    const all = Buffer.concat(this.chunks);
    if (all.length <= this.cap) { this.chunks = [all]; this.total = all.length; return; }
    this.truncated = true;
    const half = Math.floor(this.cap / 2);
    // Tail must be at least the size of the most recently pushed chunk so the
    // latest output is always fully preserved.
    const lastChunk = this.chunks[this.chunks.length - 1];
    const tailLen = Math.max(half, lastChunk ? lastChunk.length : half);
    const head = all.subarray(0, half);
    const tail = all.subarray(all.length - tailLen);
    this.chunks = [head, tail];
    this.total = head.length + tail.length;
  }

  text(): string {
    if (!this.truncated) return Buffer.concat(this.chunks).toString("utf8");
    const [head, tail] = this.chunks;
    return `${head.toString("utf8")}\n…[output truncated]…\n${tail.toString("utf8")}`;
  }
}
