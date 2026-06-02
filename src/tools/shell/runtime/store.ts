import { ExecSession } from "./session.ts";
import type { SpawnOptions } from "./spawn.ts";

export type SessionKind = "background" | "monitor";
export interface CreateOptions extends SpawnOptions { kind: SessionKind; maxConcurrent: number; }

export class SessionStore {
  private sessions = new Map<number, ExecSession>();
  private kinds = new Map<number, SessionKind>();
  private nextId = 1;

  create(opts: CreateOptions): ExecSession {
    const live = [...this.sessions.values()].filter((s) => !s.hasExited && this.kinds.get(s.id) === opts.kind);
    if (live.length >= opts.maxConcurrent) {
      throw new Error(`max concurrent ${opts.kind} sessions reached (${opts.maxConcurrent})`);
    }
    const id = this.nextId++;
    const session = new ExecSession(id, opts);
    this.sessions.set(id, session);
    this.kinds.set(id, opts.kind);
    session.start();
    return session;
  }

  get(id: number): ExecSession | undefined { return this.sessions.get(id); }
  list(): Array<{ id: number; kind: SessionKind; command: string; running: boolean; pid?: number }> {
    return [...this.sessions.values()].map((s) => ({ id: s.id, kind: this.kinds.get(s.id)!, command: s.command, running: !s.hasExited, pid: s.pid }));
  }
  remove(id: number): void { this.sessions.delete(id); this.kinds.delete(id); }
  terminateAll(): void { for (const s of this.sessions.values()) if (!s.hasExited) s.kill("SIGKILL"); this.sessions.clear(); this.kinds.clear(); }
}
