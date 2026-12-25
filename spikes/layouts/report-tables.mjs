// Prints the REPORT.md tables from results/*.json (written by layouts.spec.ts). Run: node report-tables.mjs
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const order = ["sidebar", "canvas", "notebook"];
const r = order.map((n) => JSON.parse(readFileSync(join(here, "results", `${n}.json`), "utf8")));
const tasks = Object.keys(r[0].tasks);
const cell = (t) => `${t.clicks} / ${t.steps}`;
const yes = (b) => (b ? "yes" : "**no**");

console.log("| Layout | " + tasks.join(" | ") + " | Total (clicks / steps) | Answer fully visible | Diagram fully visible | Tabs to \"Choose files\" |");
console.log("|---|" + "---|".repeat(tasks.length + 4));
for (const x of r)
  console.log(`| ${x.layout} | ${tasks.map((t) => cell(x.tasks[t])).join(" | ")} | **${cell(x.total)}** | ${yes(x.answerInView)} | ${yes(x.diagramInView)} | ${x.tabsToChooseFiles} |`);

console.log("\n| Layout | critical | serious | moderate | minor | Rule ids | Rules passed |");
console.log("|---|---|---|---|---|---|---|");
for (const x of r) {
  const b = x.axe.byImpact;
  const ids = x.axe.violations.map((v) => `${v.id} (${v.nodes})`).join(", ") || "none";
  console.log(`| ${x.layout} | ${b.critical} | ${b.serious} | ${b.moderate} | ${b.minor} | ${ids} | ${x.axe.rulesPassed} |`);
}
