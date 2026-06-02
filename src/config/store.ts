import { defaultConfig, type Diagnostic, type WookieeConfig } from "./schema.ts";
import { loadWookieeConfig, type LoadResult } from "./load.ts";

export interface ConfigStore {
  load(cwd: string): Promise<LoadResult>;
  reload(): Promise<LoadResult>;
  get(): WookieeConfig;
  getDiagnostics(): Diagnostic[];
  getSources(): { global?: string; project?: string };
}

export function createConfigStore(env: NodeJS.ProcessEnv = process.env): ConfigStore {
  let config: WookieeConfig = defaultConfig();
  let diagnostics: Diagnostic[] = [];
  let sources: { global?: string; project?: string } = {};
  let cwd: string | undefined;

  async function load(nextCwd: string): Promise<LoadResult> {
    cwd = nextCwd;
    const result = await loadWookieeConfig(nextCwd, env);
    config = result.config;
    diagnostics = result.diagnostics;
    sources = result.sources;
    return result;
  }

  return {
    load,
    reload: () => {
      if (cwd === undefined) throw new Error("ConfigStore.reload() called before load()");
      return load(cwd);
    },
    get: () => config,
    getDiagnostics: () => diagnostics,
    getSources: () => sources,
  };
}
