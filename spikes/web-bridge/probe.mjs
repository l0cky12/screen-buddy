import { chromium } from "@playwright/test";
import http from "node:http";
const server = http.createServer((q, s) => { s.writeHead(200, { "access-control-allow-origin": "*", "access-control-allow-private-network": "true" }); s.end("local-cli-bridge"); }).listen(47123);
const browser = await chromium.launch();
const page = await browser.newPage();
const logs = [];
page.on("console", (m) => logs.push(m.text()));
await page.goto("https://example.com/");
const result = await page.evaluate(async () => {
  try { const r = await fetch("http://127.0.0.1:47123/"); return "reached: " + (await r.text()); }
  catch (e) { return "blocked: " + e.message; }
});
console.log("chromium", browser.version(), "->", result);
console.log(logs.join("\n").slice(0, 600));
await browser.close(); server.close();
