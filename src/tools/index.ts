import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { ConfigStore } from "../config/index.ts";
import { BUILTIN_TOOL_NAMES, CONFIG_KEY_TO_TOOL } from "./registry.ts";
import { createFileReadTool } from "./file-read.ts";
import { createFileWriteTool } from "./file-write.ts";
import { createFileEditTool } from "./file-edit.ts";
import { createFindTool, createGrepTool } from "./search.ts";
import { createShellTools, type ShellNotice } from "./shell/shell-tools.ts";
import { SessionStore } from "./shell/runtime/store.ts";
import { registerTasksCommand } from "./shell/tasks-command.ts";
import { registerToolOptionsSchemas } from "./options-schemas.ts";
import { makeRenderCall, makeRenderResult } from "./display.ts";
import { makeToolRenderers, DEFAULT_CAPS } from "./render/index.ts";

export function installToolSuite(pi: ExtensionAPI, configStore: ConfigStore): void {
  registerToolOptionsSchemas();
  const sessions = new SessionStore();
  const registered = new Set<string>();

  const notify = (n: ShellNotice) => {
    pi.sendMessage({ customType: "wookiee:shell", content: n.text, display: true, details: n }, { triggerTurn: n.kind !== "monitor-line", deliverAs: "followUp" });
  };

  const buildAndRegister = (cwd: string) => {
    const config = configStore.get();
    const defs = [
      createFileReadTool(cwd, config),
      createFileWriteTool(cwd, config),
      createFileEditTool(cwd, config),
      createFindTool(cwd, config),
      createGrepTool(cwd, config),
      ...createShellTools(cwd, config, { store: sessions, notify }),
    ];
    for (const def of defs) {
      const cfgKey = Object.keys(CONFIG_KEY_TO_TOOL).find((k) => CONFIG_KEY_TO_TOOL[k] === def.name);
      const enabled = cfgKey ? (config.tools[cfgKey]?.enabled !== false && config.tools[def.name]?.enabled !== false) : true;
      if (enabled && !registered.has(def.name)) {
        const tcfg = cfgKey ? config.tools[cfgKey] ?? config.tools[def.name] : config.tools[def.name];
        if (def.name in DEFAULT_CAPS) {
          // Claude-Code-style self-rendered frame; collapse cap is config-driven.
          const cap = tcfg?.display_options?.collapsed_lines ?? DEFAULT_CAPS[def.name];
          const showReason = tcfg?.display_options?.show_reason ?? true;
          Object.assign(def as any, makeToolRenderers(def.name, cap, showReason));
        } else if (tcfg?.matcher_param) {
          // Other tools (find/grep) keep the lightweight template renderer when configured.
          const dc = { tool: def.name, matcherParam: tcfg.matcher_param, formater: tcfg.formater, display: tcfg.display ?? "collapsed" };
          (def as any).renderCall = makeRenderCall(dc);
          (def as any).renderResult = makeRenderResult(dc);
        }
        pi.registerTool(def as any);
        registered.add(def.name);
      }
    }
    const active = pi.getActiveTools().filter((n) => !(BUILTIN_TOOL_NAMES as readonly string[]).includes(n));
    for (const def of defs) if (registered.has(def.name) && !active.includes(def.name)) active.push(def.name);
    pi.setActiveTools(active);
  };

  pi.on("session_start", async (_e, ctx: ExtensionContext) => buildAndRegister(ctx.cwd));
  pi.on("session_tree", async (_e, ctx: ExtensionContext) => buildAndRegister(ctx.cwd));
  pi.on("session_shutdown", async () => sessions.terminateAll());
  registerTasksCommand(pi, sessions);
}
