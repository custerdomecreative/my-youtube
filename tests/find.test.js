// Search everything (site/find.js): what matches, in what order, the part of a long text shown, and one entry per game.
const assert = require("assert");
const F = require(require("path").join(__dirname, "../site/find.js"));
const titles = (items, q) => F.search(items, q).map(x => x.title);

// Accents, case, apostrophes and punctuation don't matter; a word can be half typed, but only from its start.
const list = [{ title: "Pokémon: Let's Go" }, { title: "Baldur’s Gate III" }, { title: "The Reform Act" }, { title: "Form and Function" }];
assert.deepStrictEqual(titles(list, "pokemon lets"), ["Pokémon: Let's Go"]);
assert.deepStrictEqual(titles(list, "baldurs ga"), ["Baldur’s Gate III"]);
assert.deepStrictEqual(titles(list, "form"), ["Form and Function"]);
assert.deepStrictEqual(titles(list, "  "), []);
assert.deepStrictEqual(titles(list, "?!"), []);

// Every word has to be there, in any order, and anywhere in the item.
const h = [{ title: "", text: "Habits are the compound interest of self-improvement.", sub: "Atomic Habits" }];
assert.strictEqual(F.search(h, "interest atomic").length, 1);
assert.strictEqual(F.search(h, "interest rates").length, 0);

// Titles first, a title that starts with it before one that mentions it, then the newest.
const s = [{ title: "News of the day", text: "A review of Zelda", at: "2026-12-24" }, { title: "Is Zelda back?", at: "2026-12-01" }, { title: "Zelda sells well", at: "2026-11-01" }, { title: "Is Zelda over?", at: "2026-12-20" }];
assert.deepStrictEqual(titles(s, "zelda"), ["Zelda sells well", "Is Zelda over?", "Is Zelda back?", "News of the day"]);

// A highlight that says it comes before one from a book named for it.
const hl = [{ title: "", text: "Small steps add up.", sub: "Atomic Habits", at: "2026-12-24" }, { title: "", text: "A habit is a vote.", sub: "Other", at: "2026-01-01" }];
assert.deepStrictEqual(F.search(hl, "habit").map(x => x.sub), ["Other", "Atomic Habits"]);

// The words found are marked, whole, and the text itself is never changed.
assert.deepStrictEqual(F.marked("It’s a Pokémon game", ["pokemon"]), [["It’s a ", false], ["Pokémon", true], [" game", false]]);
const odd = "<b>Tom & Jerry</b> — naïve café";
assert.strictEqual(F.marked(odd, ["jerry", "cafe"]).map(x => x[0]).join(""), odd);

// A long text is cut around the first word found, at whole words.
const long = "word ".repeat(100) + "needle in here " + "more ".repeat(100), bit = F.snippet(long, ["needle"]);
assert(bit.startsWith("… word") && bit.includes("needle in here") && bit.endsWith("more …") && bit.length < 190, bit);
assert.strictEqual(F.snippet("Short text", ["text"]), "Short text");
assert(F.snippet("x".repeat(400), ["x"]).length >= 20);

// A game on several lists is one entry that says so; the first list decides where it opens.
const g = F.games([
  { label: "Playing now", list: [{ title: "Hollow Knight: Silksong" }], href: () => "play" },
  { label: x => (x.got ? "On your shelf" : "Collecting"), list: [{ title: "Hollow Knight Silksong", cover: "c.jpg", got: true }, { title: "Okami" }], href: x => `col-${x.title}` },
]);
assert.deepStrictEqual(g.map(x => [x.title, x.sub, x.href, x.cover]), [["Hollow Knight: Silksong", "Playing now · On your shelf", "play", "c.jpg"], ["Okami", "Collecting", "col-Okami", ""]]);
console.log("find: ok");
