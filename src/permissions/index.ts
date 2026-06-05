import type { ExtensionAPI, ExtensionContext, ToolCallEvent, ToolCallEventResult } from "@earendil-works/pi-coding-agent";
import { complete } from "@earendil-works/pi-ai";
import { appendPermissionRule, parseModelRef, type ConfigStore } from "../config/index.ts";
import { aliasToolKeys } from "../tools/registry.ts";
import { createPermissionBus, type MiniBus } from "./bus.ts";
import { decide, type DecideDeps, type PromptChoice } from "./engine.ts";
import { GRANT_CUSTOM_TYPE, grantKey, reconstructGrants, type GrantData } from "./grants.ts";
import { buildFormatterContext, renderTemplate } from "./formatter.ts";
import { runJudge, type JudgeMessage } from "./judge.ts";
import { runInteractivePrompt } from "./prompt.ts";
import { resolveParamValues } from "./params.ts";
import type { Outcome, PermissionRequest } from "./types.ts";

const DEFAULT_FORMAT =
  "{{tool.name}}({{match.param.name}}={{match.param.value}})\n ⎿ {{tool.param.reason.value}}";

export function installPermissionEngine(pi: ExtensionAPI, store: ConfigStore): void {
  let grants = new Set<string>();

  const reload = (ctx: ExtensionContext) => {
    // getBranch() returns SessionEntry[] which is structurally compatible with the
    // BranchEntry[] private interface expected by reconstructGrants (same fields:
    // type, customType?, data?). Cast via unknown because TypeScript cannot
    // structurally collapse a discriminated union to a plain interface across modules.
    grants = reconstructGrants(ctx.sessionManager.getBranch() as unknown as { type: string; customType?: string; data?: unknown }[]);
  };

  pi.on("session_start", async (_e, ctx) => reload(ctx));
  pi.on("session_tree", async (_e, ctx) => reload(ctx));

  // pi.events is EventBus (from @earendil-works/pi-coding-agent). MiniBus (from bus.ts)
  // is a structurally identical interface declared independently. Cast via unknown
  // because TypeScript nominal checks prevent direct assignment across module
  // boundaries even when the shapes are byte-for-byte identical.
  const bus = createPermissionBus(pi.events as unknown as MiniBus, async (req) =>
    runDecision(req, undefined),
  );
  bus.listen();
  pi.on("session_start", async () => bus.ready());

  async function makeModelCall(
    ctx: ExtensionContext,
  ): Promise<((m: JudgeMessage[]) => Promise<string>) | undefined> {
    const judgeCfg = store.get().permissions.llm_judge;
    if (!judgeCfg.enabled || !judgeCfg.model) return undefined;
    let provider: string, modelId: string;
    try {
      ({ provider, modelId } = parseModelRef(judgeCfg.model));
    } catch {
      return undefined;
    }
    const model = ctx.modelRegistry.find(provider, modelId);
    if (!model) return undefined;
    const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model);
    // ResolvedRequestAuth is a discriminated union: { ok: true; apiKey?: string; headers?: Record<string,string> }
    // | { ok: false; error: string }. After narrowing with auth.ok we're in the success branch.
    if (!auth.ok || !auth.apiKey) return undefined;
    const apiKey = auth.apiKey;
    const headers = auth.headers;
    return async (messages) => {
      const system = messages.find((m) => m.role === "system")?.content;
      const userMsgs = messages.filter((m) => m.role === "user");
      // Context.messages: Message[] = UserMessage | AssistantMessage | ToolResultMessage
      // UserMessage: { role: "user"; content: string | (TextContent | ImageContent)[]; timestamp: number }
      const res = await complete(
        model,
        {
          systemPrompt: system,
          messages: userMsgs.map((m) => ({
            role: "user" as const,
            content: [{ type: "text" as const, text: m.content }],
            timestamp: Date.now(),
          })),
        },
        { apiKey, headers },
      );
      // AssistantMessage.content is (TextContent | ThinkingContent | ToolCall)[]
      // We only want text content items.
      return res.content
        .filter((c): c is { type: "text"; text: string } => c.type === "text")
        .map((c) => c.text)
        .join("\n");
    };
  }

  async function runDecision(
    req: PermissionRequest,
    ctx: ExtensionContext | undefined,
  ): Promise<Outcome> {
    const config = store.get();
    const hasUI = !!ctx?.hasUI;
    const modelCall = ctx ? await makeModelCall(ctx) : undefined;

    const deps: DecideDeps = {
      grants: {
        has: (k) => grants.has(k),
        add: (k) => {
          grants.add(k);
          // pi.appendEntry<T>(customType: string, data?: T): void — exact match.
          pi.appendEntry<GrantData>(GRANT_CUSTOM_TYPE, {
            key: k,
            tool: req.tool,
            value: matcherVal(config, req),
            ts: Date.now(),
          });
        },
      },
      judge: modelCall ? (r, traces) => runJudge(r, traces, modelCall) : undefined,
      hasUI,
      prompt:
        hasUI && ctx
          ? async (r, _ev, suggestion) => promptUser(ctx, config, r, suggestion)
          : undefined,
      onAllowAlways: async (category, pattern) => {
        const nextRules = [...(config.permissions.rules[category] ?? []), [pattern, "allow"] as [string, "allow"]];
        config.permissions.rules[category] = nextRules;
        await appendPermissionRule({
          cwd: ctx?.cwd ?? process.cwd(),
          category,
          pattern,
          decision: "allow",
        });
        try {
          await store.reload();
          aliasToolKeys(store.get());
        } catch {
          // keep the in-memory mutation above even if reload fails
        }
      },
    };
    return decide(req, config, deps);
  }

  function matcherVal(
    config: ReturnType<ConfigStore["get"]>,
    req: PermissionRequest,
  ): string {
    const tool = config.tools[req.tool];
    return tool?.matcher_param
      ? resolveParamValues(req.params, tool.matcher_param).join(", ")
      : "";
  }

  async function promptUser(
    ctx: ExtensionContext,
    config: ReturnType<ConfigStore["get"]>,
    req: PermissionRequest,
    suggestion?: { reason: string; suggestion?: string },
  ): Promise<PromptChoice> {
    const tool = config.tools[req.tool];
    const matcherParam = tool?.matcher_param ?? "";
    const value = resolveParamValues(req.params, matcherParam).join(", ");
    const fctx = buildFormatterContext({ tool: req.tool, params: req.params, matcherParam });
    let display = renderTemplate(tool?.formater ?? DEFAULT_FORMAT, fctx);
    if (suggestion) display += `\n[judge: ${suggestion.suggestion ?? "suggest"} — ${suggestion.reason}]`;
    const category = req.tool === "shell" ? "shell" : "paths";
    // ctx.ui satisfies PromptUI: both select and input have the same signatures.
    // ExtensionUIContext.select(title, options, opts?) and .input(title, placeholder?, opts?)
    // return Promise<string | undefined> — identical to PromptUI.
    const ui = {
      select: (title: string, options: string[]) => ctx.ui.select(title, options),
      input: (title: string, placeholder?: string) => ctx.ui.input(title, placeholder),
      editor: (title: string, prefill?: string) => ctx.ui.editor(title, prefill),
    };
    return runInteractivePrompt(ui, req.tool, value, category, display);
  }

  // ExtensionAPI.on("tool_call", handler) expects ExtensionHandler<ToolCallEvent, ToolCallEventResult>
  // i.e. (event: ToolCallEvent, ctx: ExtensionContext) => Promise<ToolCallEventResult | void> | ToolCallEventResult | void
  pi.on("tool_call", async (event: ToolCallEvent, ctx: ExtensionContext): Promise<ToolCallEventResult | void> => {
    const config = store.get();
    // ToolCallEvent is a union; .toolName exists on all members (string).
    const toolName = event.toolName;
    if (!(toolName in config.tools)) return;
    if (bus.isClaimed(toolName)) return;
    // event.input has different types per variant; cast to Record<string, unknown>
    // because we only use it generically for param inspection.
    const input = (event.input ?? {}) as Record<string, unknown>;
    const req: PermissionRequest = {
      tool: toolName,
      params: input,
      cwd: ctx.cwd,
      reason: typeof input["reason"] === "string" ? input["reason"] : undefined,
    };
    const outcome = await runDecision(req, ctx);
    if (outcome.decision === "deny") {
      return { block: true, reason: outcome.reason ?? "blocked by wookiee permissions" };
    }
    return;
  });
}
