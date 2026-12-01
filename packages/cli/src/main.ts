// Entry point: parse argv, open the learner's database, run one command, print the result.
import { USAGE, VERSION, parse } from "./cli.ts";
import { httpFetch } from "./page.ts";
import { dbPath } from "./paths.ts";
import { SqliteStore } from "./store/sqlite-store.ts";

async function main(argv: readonly string[]): Promise<number> {
  const parsed = parse(argv);
  if (parsed.kind === "help") {
    console.log(USAGE);
    return 0;
  }
  if (parsed.kind === "version") {
    console.log(VERSION);
    return 0;
  }
  const store = new SqliteStore(dbPath());
  try {
    const output = await parsed.command.run(store, parsed.args, new Date(), httpFetch);
    console.log(parsed.json ? JSON.stringify(output.json) : output.text);
  } finally {
    store.close();
  }
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(`learn: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
