import { Type } from "typebox";
import { StringEnum } from "@earendil-works/pi-ai";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { WookieeConfig } from "../../config/index.ts";
import { parseDuration } from "../../config/index.ts";
import { withReason, stripReason } from "../reason.ts";
import { ExecSession } from "./runtime/session.ts";
import { escalateKill } from "./runtime/escalate.ts";
import { SessionStore } from "./runtime/store.ts";
import { MonitorStream } from "./monitor.ts";

export interface ShellNotice { kind: "background-exit" | "monitor-line" | "wait-wake"; taskId?: number; text: string; }
export interface ShellDeps { store: SessionStore; notify: (n: ShellNotice) => void; }

function decodeChars(s: string): string {
  return s.replace(/\\x([0-9a-fA-F]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\t/g, "\t").replace(/\\0/g, "\0");
}

const shellSchema = withReason(Type.Object({
  command: Type.String({ description: "Command (for type=wait, the taskId to join, or empty to just wait)." }),
  type: StringEnum(["oneshot", "background", "monitor", "wait"] as const),
  timeout: Type.Optional(Type.String({ description: 'Humantime e.g. "2m" (oneshot/wait).' })),
  tty: Type.Optional(Type.Boolean({ description: "Allocate a PTY (background/monitor)." })),
}));

const writeSchema = withReason(Type.Object({
  session_id: Type.Number(),
  chars: Type.Optional(Type.String({ description: "Text with C-escapes (\\n, \\x03, …)." })),
  chars_b64: Type.Optional(Type.String({ description: "Raw bytes, base64. Mutually exclusive with chars." })),
}));

const shellsSchema = withReason(Type.Object({
  action: StringEnum(["list", "stop", "output"] as const),
  session_id: Type.Optional(Type.Number()),
  signal: Type.Optional(Type.String()),
}));

export function createShellTools(cwd: string, config: WookieeConfig, deps: ShellDeps): ToolDefinition<any, any>[] {
  const o = (config.tools.shell?.options ?? {}) as any;
  const defTimeout = typeof o.timeout?.default === "string" ? o.timeout.default : "2m";
  const maxTimeout = typeof o.timeout?.max === "string" ? o.timeout.max : "10m";
  const bgCap = o.background?.max_concurrent ?? 10;
  const monCap = o.monitor?.max_concurrent ?? 2;

  function ms(t: string | undefined, fallback: string): number {
    try { return parseDuration(t ?? fallback); } catch { try { return parseDuration(fallback); } catch { return 120000; } }
  }
  function timeoutMs(t: string | undefined): number {
    let max = 600000; try { max = parseDuration(maxTimeout); } catch { /* */ }
    return Math.min(ms(t, defTimeout), max);
  }

  const shell: ToolDefinition<typeof shellSchema, any> = {
    name: "shell", label: "shell", description: "Run a shell command (oneshot|background|monitor|wait).",
    promptSnippet: "Run shell commands (shell).", parameters: shellSchema,
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const p = stripReason(params) as { command: string; type: string; timeout?: string; tty?: boolean };
      const wd = (ctx as any)?.cwd ?? cwd;
      if (p.type === "oneshot") {
        const s = new ExecSession(-1, { command: p.command, cwd: wd, env: process.env, tty: false });
        const t0 = Date.now();
        s.start();
        const code = await s.waitForExit(timeoutMs(p.timeout));
        const durationMs = Date.now() - t0;
        const out = s.outputText();
        const lines = out ? out.split("\n").length : 0;
        if (code === null) { await escalateKill(s); return { content: [{ type: "text", text: `Timed out.\n${out}` }], details: { timedOut: true, durationMs, lines } }; }
        return { content: [{ type: "text", text: `exit ${code}\n${out}` }], details: { exitCode: code, durationMs, lines } };
      }
      if (p.type === "background" || p.type === "monitor") {
        const kind = p.type;
        const session = deps.store.create({ command: p.command, cwd: wd, env: process.env, tty: p.tty ?? (kind === "background"), kind, maxConcurrent: kind === "background" ? bgCap : monCap });
        if (kind === "background") {
          void session.waitForExit(timeoutMs(maxTimeout)).then((code) => {
            deps.notify({ kind: "background-exit", taskId: session.id, text: `[task ${session.id}] exited ${code}\n${session.outputText().slice(-2000)}` });
          });
        }
        if (kind === "monitor") {
          const stream = new MonitorStream();
          session.onData((chunk) => {
            const lines = stream.feed(chunk);
            if (lines.length) {
              deps.notify({ kind: "monitor-line", taskId: session.id, text: lines.map((l) => `[monitor ${session.id}] ${l}`).join("\n") });
            }
            if (stream.flooded) {
              deps.notify({ kind: "monitor-line", taskId: session.id, text: `[monitor ${session.id}] output flooded — auto-stopping` });
              session.kill("SIGTERM");
              deps.store.remove(session.id);
            }
          });
        }
        return { content: [{ type: "text", text: `[task ${session.id}] started (${kind}). Use shells(action=output, session_id=${session.id}) or wait.` }], details: { taskId: session.id, kind } };
      }
      // wait
      const taskId = parseInt(p.command, 10);
      if (Number.isFinite(taskId)) {
        const s = deps.store.get(taskId);
        if (!s) return { content: [{ type: "text", text: `no such task ${taskId}` }], details: { error: "no-such-task" } };
        const code = await s.waitForExit(timeoutMs(p.timeout));
        return { content: [{ type: "text", text: code === null ? `[task ${taskId}] still running\n${s.outputText()}` : `[task ${taskId}] exit ${code}\n${s.outputText()}` }], details: { taskId, exitCode: code } };
      }
      // no task → schedule a wake after the timeout (re-invokes the agent later)
      const delay = timeoutMs(p.timeout);
      const timer = setTimeout(() => {
        deps.notify({ kind: "wait-wake", text: `wait elapsed (${p.timeout ?? defTimeout})` });
      }, delay);
      // don't keep the process alive solely for this timer
      if (typeof timer.unref === "function") timer.unref();
      return { content: [{ type: "text", text: `scheduled wake in ${p.timeout ?? defTimeout}` }], details: { scheduled: true, delayMs: delay } };
    },
  };

  const shell_write: ToolDefinition<typeof writeSchema, any> = {
    name: "shell_write", label: "shell_write", description: "Send stdin to a running background/monitor session.",
    promptSnippet: "Send input to a shell session (shell_write).", parameters: writeSchema,
    async execute(_id, params) {
      const p = stripReason(params) as { session_id: number; chars?: string; chars_b64?: string };
      const s = deps.store.get(p.session_id);
      if (!s) throw new Error(`no such session ${p.session_id}`);
      const data = p.chars_b64 != null ? Buffer.from(p.chars_b64, "base64").toString("binary") : decodeChars(p.chars ?? "");
      const ok = s.write(data);
      return { content: [{ type: "text", text: ok ? "sent" : "write failed (session not writable)" }], details: { ok, bytes: data.length } };
    },
  };

  const shells: ToolDefinition<typeof shellsSchema, any> = {
    name: "shells", label: "shells", description: "Manage shell sessions: list | stop | output.",
    promptSnippet: "List/stop/read shell sessions (shells).", parameters: shellsSchema,
    async execute(_id, params) {
      const p = stripReason(params) as { action: string; session_id?: number; signal?: string };
      if (p.action === "list") {
        return { content: [{ type: "text", text: JSON.stringify(deps.store.list(), null, 2) }], details: { sessions: deps.store.list() } };
      }
      if (p.session_id == null) throw new Error(`shells ${p.action} requires session_id`);
      const s = deps.store.get(p.session_id);
      if (!s) throw new Error(`no such session ${p.session_id}`);
      if (p.action === "output") {
        const out = s.outputText();
        return { content: [{ type: "text", text: out }], details: { taskId: p.session_id, running: !s.hasExited, lines: out ? out.split("\n").length : 0 } };
      }
      const ok = await escalateKill(s);
      deps.store.remove(p.session_id);
      return { content: [{ type: "text", text: ok ? `stopped ${p.session_id}` : `failed to stop ${p.session_id}` }], details: { ok } };
    },
  };

  return [shell, shell_write, shells];
}
