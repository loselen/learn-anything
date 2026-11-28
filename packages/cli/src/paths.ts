// Where the learner's database lives.
import { homedir } from "node:os";
import { posix, win32 } from "node:path";

export interface PathContext {
  env: Readonly<Record<string, string | undefined>>;
  platform: NodeJS.Platform;
  home: string;
}

const current = (): PathContext => ({ env: process.env, platform: process.platform, home: homedir() });

const set = (value: string | undefined): value is string => value !== undefined && value !== "";

/** `LEARN_HOME` if set, else the platform's per-user data directory plus `learn`. */
export function dataDir(ctx: PathContext = current()): string {
  const { env, platform, home } = ctx;
  if (set(env["LEARN_HOME"])) return env["LEARN_HOME"];
  if (platform === "win32") return win32.join(set(env["APPDATA"]) ? env["APPDATA"] : win32.join(home, "AppData", "Roaming"), "learn");
  if (platform === "darwin") return posix.join(home, "Library", "Application Support", "learn");
  return posix.join(set(env["XDG_DATA_HOME"]) ? env["XDG_DATA_HOME"] : posix.join(home, ".local", "share"), "learn");
}

export function dbPath(ctx: PathContext = current()): string {
  return (ctx.platform === "win32" ? win32 : posix).join(dataDir(ctx), "learn.db");
}
