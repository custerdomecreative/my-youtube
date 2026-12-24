// What every page needs: the same rule about which sites it may talk to (and that the rule covers the sites the
// scripts use), scripts that exist, and a place in the service worker's list.
const assert = require("assert"), fs = require("fs"), path = require("path");
const dir = path.join(__dirname, "../site"), read = f => fs.readFileSync(path.join(dir, f), "utf8");
const pages = fs.readdirSync(dir).filter(f => f.endsWith(".html") && read(f).includes('src="toolbar.js"'));
assert(pages.length >= 8);
const rules = new Set(pages.map(f => (read(f).match(/http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1]));
assert.strictEqual(rules.size, 1, "one rule, the same on every page");
const connect = [...rules][0].match(/connect-src ([^;]+)/)[1].split(" ");
for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".js"))) {
  for (const [, origin] of read(f).matchAll(/\bfetch\(\s*["'`](https:\/\/[^/"'`]+)/g)) assert(connect.includes(origin), `${f} fetches from ${origin}, which connect-src doesn't allow`);
}
const kept = read("sw.js").match(/const PAGES = \[([^\]]+)\]/)[1];
for (const f of pages) {
  if (f !== "index.html") assert(kept.includes(`"${f}"`), `${f} isn't kept for offline use (PAGES in sw.js)`);
  for (const [, file] of read(f).matchAll(/(?:<script src|<link rel="stylesheet" href)="([^"]+)"/g)) assert(file === "search-config.js" || fs.existsSync(path.join(dir, file)), `${f} asks for ${file}`);
}
console.log("pages: ok");
