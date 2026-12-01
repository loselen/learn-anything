// edge add | remove, source add | link
import { wouldCreateCycle, type Edge, type Source, type SourceTier, type Store, type TopicSourceRole } from "@learn-anything/core";
import { CliError, line, output, type Output } from "./output.ts";
import { getActiveTopic, getSource, oneOf, opt, pos, req, uniqueId, type Args } from "./shared.ts";

const TIERS: readonly SourceTier[] = ["A", "B", "C"];
const ROLES: readonly TopicSourceRole[] = ["defines", "teaches", "prereq_evidence", "exercise"];
const MIN_QUOTE_LENGTH = 20;

export function edgeAdd(store: Store, args: Args): Output {
  const topic = getActiveTopic(store, pos(args, 0, "topicId"));
  const prereq = getActiveTopic(store, pos(args, 1, "prereqId"));
  const sourceId = opt(args, "source");
  const locator = opt(args, "locator");
  if (sourceId !== undefined && locator === undefined) throw new CliError("--source needs --locator (section or page)");
  if (locator !== undefined && sourceId === undefined) throw new CliError("--locator needs --source");
  const source = sourceId === undefined ? undefined : getSource(store, sourceId);
  const quote = opt(args, "quote");
  if (sourceId !== undefined && quote === undefined) throw new CliError("--source needs --quote (verbatim text from the source)");
  if (quote !== undefined && sourceId === undefined) throw new CliError("--quote needs --source");
  if (quote !== undefined) {
    const text = quote.trim();
    if (text.length < MIN_QUOTE_LENGTH) throw new CliError(`--quote must be at least ${MIN_QUOTE_LENGTH} characters of verbatim source text`);
    if (text === source?.title.trim() || text === locator?.trim()) {
      throw new CliError("--quote must be text from the source, not its title or the locator");
    }
  }
  const encompassText = opt(args, "encompass");
  const encompass = encompassText === undefined ? 0 : Number(encompassText);
  if (encompassText !== undefined && (encompassText.trim() === "" || !(encompass >= 0 && encompass <= 1))) {
    throw new CliError(`--encompass must be a number from 0 to 1, got '${encompassText}'`);
  }
  if (wouldCreateCycle(store.listAllEdges(), topic.id, prereq.id)) {
    const why = topic.id === prereq.id ? "a topic cannot require itself" : `${prereq.id} already requires ${topic.id}`;
    throw new CliError(`refused: ${topic.id} → ${prereq.id} would create a cycle (${why})`);
  }
  const edge: Edge = {
    topicId: topic.id,
    prereqId: prereq.id,
    evidence: sourceId === undefined || locator === undefined ? null : { sourceId, locator, quote: quote ?? null },
    encompass,
  };
  store.addEdge(edge);
  const evidence = edge.evidence === null ? { evidence: "inferred" } : { evidence: edge.evidence.sourceId, locator: edge.evidence.locator };
  return output([line("edge", { topic: topic.id, prereq: prereq.id, ...evidence, encompass })], edge);
}

export function edgeRemove(store: Store, args: Args): Output {
  const topicId = pos(args, 0, "topicId");
  const prereqId = pos(args, 1, "prereqId");
  if (!store.removeEdge(topicId, prereqId)) throw new CliError(`no edge ${topicId} → ${prereqId}`);
  return output([line("removed", { topic: topicId, prereq: prereqId })], { topicId, prereqId });
}

export function sourceAdd(store: Store, args: Args, now: Date): Output {
  const title = req(args, "title");
  const url = req(args, "url");
  const tier = oneOf("tier", req(args, "tier"), TIERS);
  const outline = req(args, "outline");
  // Source has one "authors or institution" field; a publisher joins it.
  const authors = [opt(args, "authors"), opt(args, "publisher")].filter((x): x is string => x !== undefined && x !== "").join("; ");
  const source: Source = {
    id: uniqueId(title, "source", (x) => store.getSource(x) !== null),
    title,
    authors,
    url,
    license: opt(args, "license") ?? null,
    tier,
    locator: opt(args, "locator") ?? null,
    archiveUrl: opt(args, "archive-url") ?? null,
    outline,
    accessedAt: now,
  };
  store.addSource(source);
  return output([line("", { id: source.id })], { id: source.id });
}

export function sourceLink(store: Store, args: Args): Output {
  const topic = getActiveTopic(store, pos(args, 0, "topicId"));
  const source = getSource(store, pos(args, 1, "sourceId"));
  const role = oneOf("role", req(args, "role"), ROLES);
  const locator = opt(args, "locator") ?? null;
  store.linkTopicSource({ topicId: topic.id, sourceId: source.id, role, locator });
  return output(
    [line("linked", { topic: topic.id, source: source.id, role, locator: locator ?? undefined })],
    { topicId: topic.id, sourceId: source.id, role, locator },
  );
}
