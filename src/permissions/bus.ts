import type { Outcome, PermissionRequest } from "./types.ts";

export const CH_CLAIM = "wookiee:permissions:claim";
export const CH_REQUEST = "wookiee:permissions:request";
export const CH_RESULT = "wookiee:permissions:result";
export const CH_READY = "wookiee:permissions:ready";

export interface MiniBus {
  emit(channel: string, data: unknown): void;
  on(channel: string, handler: (data: unknown) => void): () => void;
}

export interface ClaimMessage {
  extensionId: string;
  tools: string[];
}
export interface RequestMessage extends PermissionRequest {
  requestId: string;
  replyChannel?: string;
}
export interface ResultMessage {
  requestId: string;
  decision: "allow" | "deny";
  reason?: string;
}

export type Resolver = (req: PermissionRequest) => Promise<Outcome>;

export interface PermissionBus {
  isClaimed(tool: string): boolean;
  listen(): void;
  ready(): void;
}

export function createPermissionBus(events: MiniBus, resolve: Resolver): PermissionBus {
  const claimed = new Set<string>();
  events.on(CH_CLAIM, (data) => {
    const msg = data as ClaimMessage | undefined;
    if (msg && Array.isArray(msg.tools)) for (const t of msg.tools) claimed.add(t);
  });

  return {
    isClaimed: (tool) => claimed.has(tool),
    ready: () => events.emit(CH_READY, {}),
    listen: () => {
      events.on(CH_REQUEST, async (data) => {
        const req = data as RequestMessage | undefined;
        if (!req || typeof req.requestId !== "string") return;
        let result: ResultMessage;
        try {
          const outcome = await resolve(req);
          result = { requestId: req.requestId, decision: outcome.decision, reason: outcome.reason };
        } catch (err: any) {
          result = { requestId: req.requestId, decision: "deny", reason: `permission error: ${err?.message ?? err}` };
        }
        events.emit(req.replyChannel ?? CH_RESULT, result);
      });
    },
  };
}

let counter = 0;

export function requestPermission(
  events: MiniBus,
  req: PermissionRequest,
  timeoutMs = 60000,
): Promise<{ decision: "allow" | "deny"; reason?: string }> {
  const requestId = `req-${++counter}-${Date.now()}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      off();
      reject(new Error("permission request timed out"));
    }, timeoutMs);
    const off = events.on(CH_RESULT, (data) => {
      const msg = data as ResultMessage | undefined;
      if (!msg || msg.requestId !== requestId) return;
      clearTimeout(timer);
      off();
      resolve({ decision: msg.decision, reason: msg.reason });
    });
    events.emit(CH_REQUEST, { ...req, requestId });
  });
}
