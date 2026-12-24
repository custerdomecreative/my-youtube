// Opens every page in Chrome, at phone size, the way a new device would (no token, no password) and again with a token
// GitHub turns down. Fails on a script error, a blocked request, or a page that stays empty or is wider than the phone.
// Not part of run.sh, because it needs a browser: npm install --no-save playwright-core, then node tests/open-pages.js
const http = require("http"), fs = require("fs"), path = require("path");
const pw = (() => { try { return require("playwright-core"); } catch (e) { return require("playwright"); } })();
const SITE = path.join(__dirname, "../site");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".woff2": "font/woff2" };
const pages = fs.readdirSync(SITE).filter(f => f.endsWith(".html") && fs.readFileSync(path.join(SITE, f), "utf8").includes("toolbar.js"));

(async () => {
  const server = http.createServer((req, res) => {
    const f = path.join(SITE, decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (!f.startsWith(SITE) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "text/plain" }); fs.createReadStream(f).pipe(res);
  }).listen(0);
  const port = server.address().port;
  const browser = await pw.chromium.launch(process.env.CI ? { channel: "chrome" } : {});
  const problems = [];
  const visit = async (name, token) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    if (token) await ctx.addInitScript(() => { if (location.protocol.startsWith("http")) localStorage.setItem("gh-token-v1", "not-a-real-token"); });
    // Nothing leaves the machine: GitHub says no, everything else is offline.
    await ctx.route(u => u.hostname !== "localhost", r => (new URL(r.request().url()).hostname === "api.github.com"
      ? r.fulfill({ status: 401, json: {}, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } }) : r.abort()));
    const page = await ctx.newPage(), say = t => problems.push(`${name}${token ? " (token refused)" : ""}: ${t}`);
    page.on("pageerror", e => say(e.message));
    page.on("console", m => { if (/Content Security Policy/i.test(m.text())) say(m.text()); });
    await page.goto(`http://localhost:${port}/${name}`);
    await page.waitForTimeout(1500);
    const seen = await page.evaluate(() => ({ text: document.querySelector(".wrap, main").innerText.trim().length, tabs: document.querySelectorAll(".tabbar a").length, wide: document.documentElement.scrollWidth }));
    if (seen.text < 10) say("nothing on the page");
    if (!seen.tabs) say("no tab bar");
    if (seen.wide > 392) say(`${seen.wide}px wide on a 390px screen`);
    await ctx.close();
  };
  await Promise.all(pages.flatMap(p => [visit(p, false), visit(p, true)]));
  await browser.close(); server.close();
  if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
  console.log(`open-pages: ${pages.length} pages ok`);
})().catch(e => { console.error(e); process.exit(1); });
