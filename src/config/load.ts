import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import type { Diagnostic, WookieeConfig } from "./schema.ts";
import { normalizeScope } from "./normalize.ts";
import { mergeRaw } from "./merge.ts";
import { validateConfig } from "./validate.ts";

export interface ResolvedPaths {
  globalPath: string;
  projectPath: string;
}

export function resolveConfigPaths(cwd: string, env: NodeJS.ProcessEnv = process.env): ResolvedPaths {
  const agentDir = env.PI_CODING_AGENT_DIR && env.PI_CODING_AGENT_DIR.trim() !== ""
    ? env.PI_CODING_AGENT_DIR
    : join(homedir(), ".pi", "agent");
  return {
    globalPath: join(agentDir, "settings.yaml"),
    projectPath: join(resolve(cwd), ".pi", "settings.yaml"),
  };
}

export interface LoadResult {
  config: WookieeConfig;
  sources: { global?: string; project?: string };
  diagnostics: Diagnostic[];
}

async function readScope(
  path: string,
  scope: "global" | "project",
  diagnostics: Diagnostic[],
): Promise<{ raw: unknown; existed: boolean }> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (err: any) {
    if (err && err.code === "ENOENT") return { raw: undefined, existed: false };
    diagnostics.push({ level: "warning", scope, path, message: `could not read settings.yaml: ${err?.message ?? err}` });
    return { raw: undefined, existed: false };
  }
  try {
    return { raw: parseYaml(text), existed: true };
  } catch (err: any) {
    diagnostics.push({
      level: "error",
      scope,
      path,
      message: `failed to parse settings.yaml (${err?.message ?? err}); ignoring this scope`,
    });
    return { raw: undefined, existed: true };
  }
}

export async function loadWookieeConfig(
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<LoadResult> {
  const diagnostics: Diagnostic[] = [];
  const { globalPath, projectPath } = resolveConfigPaths(cwd, env);

  const g = await readScope(globalPath, "global", diagnostics);
  const p = await readScope(projectPath, "project", diagnostics);

  const rawGlobal = normalizeScope(g.raw, "global", diagnostics);
  const rawProject = normalizeScope(p.raw, "project", diagnostics);

  const merged = mergeRaw(rawGlobal, rawProject);
  const config = validateConfig(merged, diagnostics);

  return {
    config,
    sources: {
      global: g.existed ? globalPath : undefined,
      project: p.existed ? projectPath : undefined,
    },
    diagnostics,
  };
}
