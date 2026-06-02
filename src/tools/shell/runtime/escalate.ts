import type { ExecSession } from "./session.ts";

/** SIGTERM, wait, then SIGKILL. Returns true if it exited. */
export async function escalateKill(session: ExecSession, graceMs = 2000): Promise<boolean> {
  if (session.hasExited) return true;
  session.kill("SIGTERM");
  const code = await session.waitForExit(graceMs);
  if (code !== null || session.hasExited) return true;
  session.kill("SIGKILL");
  await session.waitForExit(500);
  return session.hasExited;
}
