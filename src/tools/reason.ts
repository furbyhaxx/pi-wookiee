import { Type, type TObject, type TProperties } from "typebox";

const REASON = Type.String({ description: "Why you are performing this action (one concise sentence)." });

/** Return a new object schema with a required `reason: string` added. */
export function withReason<T extends TProperties>(schema: TObject<T>): TObject<T & { reason: typeof REASON }> {
  return Type.Object({ ...schema.properties, reason: REASON } as T & { reason: typeof REASON });
}

/** Remove `reason` before delegating to a wrapped built-in tool. */
export function stripReason<T extends Record<string, unknown>>(params: T): Omit<T, "reason"> {
  const { reason: _reason, ...rest } = params;
  return rest;
}
