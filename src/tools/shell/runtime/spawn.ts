import { spawn as cpSpawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

export interface SpawnOptions {
  command: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  tty: boolean;
}
export type ExitHandler = (code: number | null, signal: string | null) => void;

export interface SpawnedChild {
  readonly pid: number | undefined;
  readonly tty: boolean;
  write(data: string): boolean;
  onData(handler: (chunk: Buffer) => void): void;
  onExit(handler: ExitHandler): void;
  kill(signal?: NodeJS.Signals): void;
}

let ptyMod: any | null | undefined;
function loadPty(): any | null {
  if (ptyMod !== undefined) return ptyMod;
  try { ptyMod = require("node-pty-prebuilt-multiarch"); } catch { ptyMod = null; }
  return ptyMod;
}
export function isPtyAvailable(): boolean { return loadPty() !== null; }

export function spawnChild(opts: SpawnOptions): SpawnedChild {
  // node-pty (precompiled) is a REQUIRED dependency; PTY sessions must use it.
  // tty=false (e.g. oneshot) intentionally uses plain pipes — no PTY needed there.
  const pty = opts.tty ? loadPty() : null;
  if (opts.tty && !pty) {
    throw new Error(
      "node-pty-prebuilt-multiarch is required for PTY (tty) sessions but failed to load. " +
        "It ships precompiled binaries — reinstall dependencies (npm install).",
    );
  }
  if (pty) {
    const child = pty.spawn("bash", ["-lc", opts.command], { name: "xterm-256color", cols: 120, rows: 30, cwd: opts.cwd, env: opts.env });
    let exited = false;
    return {
      pid: child.pid, tty: true,
      write: (d) => { if (exited) return false; try { child.write(d); return true; } catch { return false; } },
      onData: (h) => child.onData((s: string) => h(Buffer.from(s, "utf8"))),
      onExit: (h) => child.onExit((e: { exitCode: number; signal?: number }) => { exited = true; h(e.exitCode, e.signal != null ? String(e.signal) : null); }),
      kill: (sig) => { try { child.kill(sig); } catch { /* gone */ } },
    };
  }
  const child = cpSpawn("bash", ["-lc", opts.command], { cwd: opts.cwd, env: opts.env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
  return {
    pid: child.pid, tty: false,
    write: (d) => { if (!child.stdin || child.stdin.destroyed) return false; return child.stdin.write(d); },
    onData: (h) => { child.stdout?.on("data", h); child.stderr?.on("data", h); },
    onExit: (h) => child.on("exit", (code, signal) => h(code, signal)),
    kill: (sig = "SIGTERM") => { if (child.pid) { try { process.kill(-child.pid, sig); } catch { try { process.kill(child.pid, sig); } catch { /* gone */ } } } },
  };
}
