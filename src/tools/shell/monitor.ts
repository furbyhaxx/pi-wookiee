/** Accumulates raw output and yields complete lines; flags floods. */
export class MonitorStream {
  private buf = "";
  private count = 0;
  flooded = false;
  constructor(private readonly floodLimit = 500) {}

  feed(chunk: Buffer | string): string[] {
    this.buf += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    const out: string[] = [];
    let idx: number;
    while ((idx = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, idx);
      this.buf = this.buf.slice(idx + 1);
      if (line.length === 0) continue;
      this.count++;
      if (this.count > this.floodLimit) { this.flooded = true; break; }
      out.push(line);
    }
    return out;
  }
}
