// Usage: node review-add.mjs <model>/<pipeline> '<json {id: [legible(1|0), reason]}>'
// Merges human visual-check verdicts into review.json. The verdicts come from viewing each PNG, not from lint.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const [prefix, json] = process.argv.slice(2);
const file = new URL("./review.json", import.meta.url);
const review = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
for (const [id, [ok, reason]] of Object.entries(JSON.parse(json))) review[`${prefix}/${id}`] = { legible: ok === 1, reason };
writeFileSync(file, JSON.stringify(review, null, 1));
console.log(Object.keys(review).length, "verdicts");
