// status: the session-start summary (hard cap 25 lines).
import type { Store } from "@learn-anything/core";
import { goalSummary, nextStep, planFields, planJson } from "./goal.ts";
import { line, output, type Output } from "./output.ts";
import { dueList, goalView, recheck } from "./shared.ts";

const SHOWN_GOALS = 5;

export function status(store: Store, _args: unknown, now: Date): Output {
  const goals = store.listGoals();
  if (goals.length === 0) {
    return output(["no goals yet (create one with: learn goal add)"], { goals: [], next: null, due: 0, recheck: false, language: null });
  }
  const edges = store.listAllEdges();
  const views = goals.slice(0, SHOWN_GOALS).map((g) => goalView(store, g, edges));
  const summaries = views.map((v) => goalSummary(v, now));
  const latest = views[0];
  const plan = latest === undefined ? null : nextStep(store, latest, now);
  const dueCount = dueList(store, now).length;
  const needsRecheck = recheck(store, dueCount, now);
  const language = store.getProfile().language;
  const more = goals.length - views.length;

  const lines = summaries.map((g) => line("goal", { id: g.id, target: g.target, touched: g.touched, mastered: `${g.mastered}/${g.total}` }));
  if (more > 0) lines.push(`${line("", { more_goals: more })} (see: learn goal list)`);
  if (latest !== undefined && plan !== null) lines.push(line("next", { goal: latest.goal.id, ...planFields(plan) }));
  lines.push(line("", { due: dueCount }));
  if (needsRecheck) lines.push(line("", { recheck: true }));
  if (language !== null) lines.push(line("", { language }));
  return output(lines, {
    goals: summaries,
    moreGoals: more,
    next: plan?.step == null || latest === undefined ? null : { goalId: latest.goal.id, ...planJson(plan).next },
    transferPending: plan === null ? [] : planJson(plan).transferPending,
    due: dueCount,
    recheck: needsRecheck,
    language,
  });
}
