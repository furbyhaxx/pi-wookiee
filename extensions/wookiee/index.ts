import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createConfigStore, type ConfigStore } from "../../src/config/index.ts";
import { installPermissionEngine } from "../../src/permissions/index.ts";
import { installToolSuite } from "../../src/tools/index.ts";
import { aliasToolKeys } from "../../src/tools/registry.ts";

export default function wookiee(pi: ExtensionAPI): void {
  const store: ConfigStore = createConfigStore();

  async function loadAndReport(ctx: ExtensionContext): Promise<void> {
    const { diagnostics, sources } = await store.load(ctx.cwd);
    aliasToolKeys(store.get());
    for (const d of diagnostics) {
      const where = d.scope ? `${d.scope}:` : "";
      const msg = `wookiee config: ${where}${d.path} — ${d.message}`;
      if (ctx.hasUI) ctx.ui.notify(msg, d.level === "error" ? "error" : "warning");
      else process.stderr.write(msg + "\n");
    }
    if (ctx.hasUI && (sources.global || sources.project)) {
      const loaded = [sources.global, sources.project].filter(Boolean).length;
      ctx.ui.notify(`wookiee: loaded config from ${loaded} scope(s)`, "info");
    }
  }

  // Register config loading before subsystems so their session_start handlers see
  // the resolved settings instead of the empty in-memory startup defaults.
  pi.on("session_start", async (_e, ctx) => loadAndReport(ctx));
  pi.on("session_tree", async (_e, ctx) => loadAndReport(ctx));

  installPermissionEngine(pi, store);
  installToolSuite(pi, store);

  pi.registerCommand("wookiee-config", {
    description: "Show the resolved pi-wookiee configuration",
    handler: async (_args, ctx) => {
      const config = store.get();
      const sources = store.getSources();
      const text = [
        `sources: global=${sources.global ?? "(none)"} project=${sources.project ?? "(none)"}`,
        `llm_judge: enabled=${config.permissions.llm_judge.enabled} model=${config.permissions.llm_judge.model || "(unset)"}`,
        `permission categories: ${Object.keys(config.permissions.rules).join(", ") || "(none)"}`,
        `tools: ${Object.keys(config.tools).join(", ") || "(none)"}`,
      ].join("\n");
      if (ctx.hasUI) ctx.ui.notify(text, "info");
      else process.stdout.write(text + "\n");
    },
  });
}
