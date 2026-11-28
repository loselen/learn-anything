// Command results and the compact `key=value` line format agents read.

export interface Output {
  /** Plain text, one line per item. */
  text: string;
  /** The same result for `--json`. */
  json: unknown;
}

/** A user-facing error: printed as `learn: <message>` with exit code 1. */
export class CliError extends Error {}

export type Value = string | number | boolean | null | undefined;

/** Quotes values that would break `key=value` parsing (spaces, quotes, `=`, empty). */
export function fmt(value: Exclude<Value, undefined>): string {
  if (value === null) return "-";
  if (typeof value === "boolean") return value ? "yes" : "no";
  const text = String(value);
  return text === "" || /[\s"=]/.test(text) ? JSON.stringify(text) : text;
}

/** `tag k=v k=v`; undefined fields are left out. */
export function line(tag: string, fields: Record<string, Value> = {}): string {
  const parts = Object.entries(fields)
    .filter((entry): entry is [string, Exclude<Value, undefined>] => entry[1] !== undefined)
    .map(([key, value]) => `${key}=${fmt(value)}`);
  return [tag, ...parts].filter((p) => p !== "").join(" ");
}

/** `k=v k=v` without a tag. */
export const kv = (fields: Record<string, Value>) => line("", fields);

export const output = (lines: readonly string[], json: unknown): Output => ({ text: lines.join("\n"), json });
