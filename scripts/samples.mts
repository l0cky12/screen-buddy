import { mkdir, readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import sharp from "sharp";
import { renderEarth } from "../packages/ui/src/earth.ts";

const destination = "apps/web/public/samples";
const font = await readFile(
  "node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2",
);
const { data, info } = await sharp("packages/ui/src/earth-map.webp")
  .ensureAlpha()
  .raw()
  .toBuffer({ resolveWithObject: true });
const map = { width: info.width, height: info.height, data: new Uint8ClampedArray(data) };
const size = 1232;
const globe = { width: size, height: size, data: new Uint8ClampedArray(size * size * 4) };
renderEarth(globe, map);
const planet = await sharp(globe.data, { raw: { width: size, height: size, channels: 4 } })
  .png()
  .toBuffer();

const base = `
  @font-face{font-family:DM;src:url(data:font/woff2;base64,${font.toString("base64")}) format("woff2");font-weight:100 1000}
  *{box-sizing:border-box}body{margin:0;font:18px DM;color:#212a3d;background:#fff}
  svg{display:block;font-family:DM;fill:currentColor}
  h1,h2,p,pre{margin:0}
  h1{font-size:30px;font-weight:720;letter-spacing:-.025em}
  .rule{height:1px;background:#e2e6ef}
`;

const science = `
<style>
  body{background:radial-gradient(#d9dee8 0.85px, transparent 1px) 0 0/20px 20px, #f9fafc}
  img{position:absolute;left:91px;top:46px;width:356px;filter:drop-shadow(0px 13px 12px #25406625)}
  svg{position:absolute;inset:0;color:#273149;font-size:21px;font-weight:600;letter-spacing:-.4px}
</style>
<img alt="" src="data:image/png;base64,${planet.toString("base64")}">
<svg width="720" height="450" viewBox="0 0 720 450">
  ${[
    [390, 103, 482, 74, "Crust"],
    [392, 175, 490, 156, "Mantle"],
    [336, 230, 491, 243, "Outer core"],
    [283, 224, 462, 337, "Inner core"],
  ]
    .map(
      ([x, y, elbow, row, label]) => `
  <path d="M${x} ${y} L${elbow} ${row} H523" fill="none" stroke="#fff" stroke-opacity=".6" stroke-width="3.5"/>
  <path d="M${x} ${y} L${elbow} ${row} H523" fill="none" stroke="#374056" stroke-width="1.45"/>
  <circle cx="${x}" cy="${y}" r="4" fill="#323b50" stroke="white" stroke-width="1.5"/>
  <text x="538" y="${Number(row) + 7}">${label}</text>`,
    )
    .join("")}
</svg>`;

const math = `
<style>
  body{padding:44px;background:#f9faff}
  h1{font-size:29px}p{font-size:18px;margin-top:9px;color:#596279}
  svg{position:absolute;inset:0;font:500 16px DM}
  .formula{font:italic 32px Georgia,serif;margin-top:67px}
  .formula strong{font-weight:400;font-style:normal;color:#5133cc}
  .hint{max-width:232px;margin-top:32px;line-height:1.55}
</style>
<h1>Where does the curve cross the x-axis?</h1>
<p>Find both roots of the quadratic equation.</p>
<div class="formula">y = x² − 4x + 3</div>
<p class="hint">At each crossing, the height of the graph is zero.</p>
<svg width="720" height="450">
  <defs><clipPath id="chart"><rect x="327" y="128" width="344" height="280" rx="8"/></clipPath></defs>
  <g clip-path="url(#chart)">
    <path d="${Array.from({ length: 9 }, (_, i) => `M${322 + i * 44} 128V408M327 ${112 + i * 44}H671`).join("")}" stroke="#dbe0f1"/>
    <path d="M410 128V408M327 332H671" stroke="#656982" stroke-width="1.5"/>
    <path d="M388 101 Q498 651 608 101" stroke="#5e54d5" fill="none" stroke-width="4"/>
    <circle cx="454" cy="332" r="6" fill="#5e54d5"/><circle cx="542" cy="332" r="6" fill="#5e54d5"/>
  </g>
  ${[0, 1, 2, 3, 4, 5].map((n) => `<text x="${410 + n * 44}" text-anchor="middle" y="355">${n}</text>`).join("")}
  ${[1, 2, 3, 4].map((n) => `<text x="396" text-anchor="end" y="${338 - n * 44}">${n}</text>`).join("")}
  <text x="655" y="321">x</text><text x="421" y="145">y</text>
</svg>`;

const code = `
<style>
  body{color:#f9f9ff;background:#1c2031;font-family:monospace}
  header{height:54px;background:#282e44;color:#dde4fc;display:flex;align-items:center;padding:0 25px;font-size:16px}
  header span{color:#9da6cb;margin-left:14px}
  ol{padding:0 82px;margin:25px 0 31px;white-space:pre;font:20px/39px monospace}
  li::marker{font-size:16px;color:#808caa}
  li{padding-left:20px}
  b{color:#c79dfd;font-weight:400}i{color:#83d7ea;font-style:normal}strong{color:#b4d996;font-weight:400}
  .error{padding:18px 35px;border-top:1px solid #424b68;color:#b3bedc;font:17px/30px monospace}
  .error span{font:600 16px DM;display:block;margin-bottom:10px;color:#f3f3ff}
  .error b{color:#ff938c}
</style>
<header>study.py <span> / Python</span></header>
<ol><li>topics = [<strong>"math"</strong>, <strong>"art"</strong>, <strong>"biology"</strong>]</li><li> </li><li><b>for</b> i <b>in</b> <i>range</i>(<i>len</i>(topics) + 1):</li><li>    <i>print</i>(topics[i])</li><li> </li></ol>
<div class="error"><span>Output</span>File "study.py", line 4, in &lt;module&gt;<br><b>IndexError:</b> list index out of range</div>`;

const workflow = `
<style>
  body{background:#eff1fa;color:#262c45;padding:42px 82px}
  .dialog{padding:28px 32px;background:white;border-radius:16px;box-shadow:0 10px 32px #1f2a4a18}
  h1{font-size:24px}h2{font-size:17px;margin:23px 0 14px}
  .row{display:flex;align-items:center;gap:14px;font-size:17px;margin-bottom:23px}
  .row>div:last-child{margin-left:auto}
  .avatar{border-radius:50%;width:40px;height:40px;display:grid;place-items:center;background:#fcdfbf;color:#604834}
  .avatar.world{background:#daf2e8;color:#277a58}
  small{display:block;font-size:14px;color:#68708b}
  .level{border:1px solid #d2d8e7;border-radius:7px;padding:9px 13px;font-size:16px;display:flex;align-items:center;gap:12px}
  .actions{display:flex;justify-content:space-between;margin-top:24px}
  .button{color:#353cb1;background:#ebedff;padding:10px 21px;border-radius:8px;font-size:16px;font-weight:630}
  .primary{background:#4448c4;color:white}
</style>
<div class="dialog">
<h1>Share “Biology notes”</h1>
<h2>People with access</h2>
<div class="row"><div class="avatar">J</div><div>Jamie (you)<small>jamie@example.com</small></div><div>Owner</div></div>
<div class="rule"></div>
<h2>General access</h2>
<div class="row"><div class="avatar world"><svg width="22" height="22" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5" fill="none"><circle cx="12" cy="12" r="10"/><ellipse cx="12" cy="12" rx="4" ry="10"/><path d="M2 12H22"/></svg></div><div>Anyone with the link<small>No sign-in required</small></div><div class="level">Viewer <svg width="12" height="9" viewBox="0 0 12 9"><path d="M1 2L6 7L11 2" fill="none" stroke="currentColor" stroke-width="1.8"/></svg></div></div>
<div class="actions"><div class="button">Copy link</div><div class="button primary">Done</div></div>
</div>`;

await mkdir(destination, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 720, height: 450 },
    deviceScaleFactor: 2,
  });
  for (const [id, markup] of Object.entries({ science, math, code, workflow })) {
    await page.setContent(
      `<!doctype html><html lang="en"><meta charset="utf-8"><style>${base}</style><body>${markup}</body></html>`,
    );
    await page.evaluate(() => document.fonts.ready);
    await sharp(await page.screenshot())
      .webp({ quality: 94 })
      .toFile(`${destination}/${id}.webp`);
  }
} finally {
  await browser.close();
}
