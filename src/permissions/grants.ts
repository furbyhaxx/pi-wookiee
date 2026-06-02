export const GRANT_CUSTOM_TYPE = "wookiee:grant";

export interface GrantData {
  key: string;
  tool: string;
  value: string;
  ts: number;
}

/** A stable identity for an allow-once grant. */
export function grantKey(tool: string, value: string): string {
  return `${tool} ${value}`;
}

interface BranchEntry {
  type: string;
  customType?: string;
  data?: unknown;
}

/** Rebuild the set of granted keys by walking a session branch. */
export function reconstructGrants(branch: BranchEntry[]): Set<string> {
  const set = new Set<string>();
  for (const entry of branch) {
    if (entry.type === "custom" && entry.customType === GRANT_CUSTOM_TYPE) {
      const data = entry.data as GrantData | undefined;
      if (data && typeof data.key === "string") set.add(data.key);
    }
  }
  return set;
}
