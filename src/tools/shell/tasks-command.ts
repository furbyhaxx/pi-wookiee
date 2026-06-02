import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { SessionStore } from "./runtime/store.ts";
import { escalateKill } from "./runtime/escalate.ts";

export function registerTasksCommand(pi: ExtensionAPI, store: SessionStore): void {
  pi.registerCommand("tasks", {
    description: "List and manage running shell sessions",
    handler: async (_args, ctx) => {
      const list = store.list();
      if (!ctx.hasUI) { process.stdout.write(JSON.stringify(list, null, 2) + "\n"); return; }
      if (list.length === 0) { ctx.ui.notify("no shell sessions", "info"); return; }
      const labels = list.map((s) => `${s.id} [${s.kind}] ${s.running ? "running" : "exited"} — ${s.command.slice(0, 50)}`);
      const picked = await ctx.ui.select("Shell sessions", [...labels, "Close"]);
      if (!picked || picked === "Close") return;
      const id = Number(picked.split(" ")[0]);
      const action = await ctx.ui.select(`Session ${id}`, ["Stop", "Cancel"]);
      if (action === "Stop") {
        const s = store.get(id);
        if (s) { await escalateKill(s); store.remove(id); ctx.ui.notify(`stopped ${id}`, "info"); }
      }
    },
  });
}
