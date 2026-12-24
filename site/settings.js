// Settings: the four things a device needs (each kept on this device only, checked as it's saved), when each
// automatic job last ran (jobs.js), and what this device has stored.
(() => {
  "use strict";
  const box = document.getElementById("settings");
  const { ago, keyFromPassword, decrypt, savedKey, forgetKey, saveKey } = NewsCore;
  const REPO = "custerdomecreative/my-youtube", STATE = `${REPO}-state`;
  const get = k => { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } };
  const set = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) {} };
  const node = (tag, props, ...kids) => NewsCore.el(tag, props || {}, kids.flat().filter(k => k != null && k !== false && k !== ""));
  const button = (text, cls, onclick) => { const b = node("button", { type: "button", className: cls }, text); b.addEventListener("click", onclick); return b; };
  const out = (href, text) => node("a", { href, target: "_blank", rel: "noopener" }, text);

  const github = (path, token, opts = {}) => fetch(`https://api.github.com/repos/${path}`, { cache: "no-store", ...opts,
    headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
  // Each check returns "" when the value works, or what's wrong with it. The two GitHub ones ask for something GitHub
  // always turns down (a wrong file version, a branch that doesn't exist): how it says no shows whether the
  // token is allowed, and nothing is changed.
  async function checkSave(token) {
    const res = await github(`${STATE}/contents/state.json`, token, { method: "PUT", body: JSON.stringify({ message: "Token check", content: "e30=", sha: "0".repeat(40) }) });
    if (res.status === 401) return "GitHub says this token is invalid or has expired.";
    if (res.status === 403 || res.status === 404) return "This token can't save to my-youtube-state. It needs that repository, with Contents set to Read and write.";
    return "";
  }
  async function checkUpdate(token) {
    const res = await github(`${REPO}/actions/workflows/update.yml/dispatches`, token, { method: "POST", body: JSON.stringify({ ref: "token-check-no-such-branch" }) });
    if (res.status === 401) return "GitHub says this token is invalid or has expired.";
    if (res.status === 403 || res.status === 404) return "This token can't start updates. It needs the my-youtube repository, with Actions set to Read and write.";
    return "";
  }
  async function checkNews(password) {
    const enc = await DataCache.load("news.enc.json"), key = await keyFromPassword(enc, password);
    try { await decrypt(enc, key); } catch (e) { return "That password didn't work."; }
    await saveKey(key);
    return "";
  }
  const make = params => "https://github.com/settings/personal-access-tokens/new?" + new URLSearchParams({ expires_in: "none", ...params });
  const steps = (repo, link) => node("ol", { className: "set-steps" }, node("li", {}, out(link, "Open GitHub's token page ↗"), ", already filled in."),
    node("li", {}, "Under Repository access, choose Only select repositories and pick ", node("b", {}, repo), "."), node("li", {}, "Generate it, copy it, and paste it here."));

  const KEYS = [
    { id: "save", title: "Save my data", about: "A GitHub token that keeps your ticks, highlights, journal and lists in step between devices.", key: "gh-token-v1", check: checkSave,
      how: () => steps("my-youtube-state", make({ name: "The Margin: save", description: "Saves my data for The Margin", contents: "write" })) },
    { id: "update", title: "Start updates", about: "A second GitHub token that can only start updates and price checks.", key: "gh-actions-token-v1", check: checkUpdate,
      how: () => steps("my-youtube", make({ name: "The Margin: updates", description: "Starts updates for The Margin", actions: "write" })) },
    { id: "news", title: "News password", about: "Unlocks the stories, podcasts and newsletters.", check: checkNews, has: async () => !!(await savedKey()), forget: forgetKey },
    { id: "ai", title: "Anthropic key", about: "Lets Claude tidy voice notes and suggest tags. It's only ever sent to Anthropic.", key: "cp-anthropic-key-v1",
      check: async v => (/^sk-ant-/.test(v) ? "" : "Anthropic keys start with sk-ant-."), how: () => node("p", {}, out("https://console.anthropic.com/settings/keys", "Make one in the Anthropic console ↗")) },
  ];
  let open = null;

  const mark = (state, text) => node("span", { className: `set-mark ${state}` }, text);
  async function keyRow(k) {
    const has = k.has ? await k.has() : !!get(k.key), row = node("section", { className: "set-row" });
    const both = k.id === "update" && !has && get("gh-token-v1");      // one older token may still be doing both jobs
    row.append(node("div", { className: "set-head" }, node("h3", {}, k.title), mark(has ? "ok" : both ? "" : "off", has ? "Saved" : both ? "Using the other token" : "Not set")), node("p", { className: "sub" }, k.about));
    if (both) row.append(node("p", { className: "sub" }, "If that token can do both jobs, it can also change the app itself. Two tokens that do one job each are safer if your phone is ever lost."));
    if (open !== k.id) {
      const acts = node("div", { className: "set-acts" }, button(has ? "Change" : "Add", "tick", () => { open = k.id; draw(); }));
      if (has) acts.append(button("Remove", "tick", () => { if (!confirm(`Remove “${k.title}” from this device?`)) return; k.forget ? k.forget() : set(k.key, ""); draw(); }));
      row.append(acts);
      return row;
    }
    const input = node("input", { type: "password", autocomplete: "off", ariaLabel: k.title, placeholder: "Paste it here" }), said = node("p", { className: "set-said", role: "status" });
    const form = node("form", { className: "set-form" }, k.how && k.how(), input, node("div", { className: "set-acts" }, node("button", { type: "submit", className: "tick set-main" }, "Check and save"), button("Cancel", "tick", () => { open = null; draw(); })), said);
    form.addEventListener("submit", async e => {
      e.preventDefault();
      const v = input.value.trim();
      if (!v) return input.focus();
      said.textContent = "Checking…";
      let wrong;
      try { wrong = await k.check(v); } catch (err) { wrong = "Couldn't check it just now. Are you online?"; }
      if (wrong) return void (said.textContent = wrong);
      if (k.key) set(k.key, v);
      open = null;
      await draw();
      if (k.id === "save") location.reload();      // sync starts with the new token
    });
    row.append(form);
    setTimeout(() => input.focus());
    return row;
  }

  const SAYS = { ok: "Working", late: "Stopped?", failed: "Failed", unknown: "Couldn't check" };
  let rows = null, failing = [];
  function jobRow(j) {
    const at = j.at ? `Last ran ${ago(new Date(j.at).toISOString())}` : "";
    return node("section", { className: "set-row" }, node("div", { className: "set-head" }, node("h3", {}, j.name), mark(j.state === "ok" ? "ok" : j.state === "unknown" ? "" : "bad", SAYS[j.state])),
      node("p", { className: "sub" }, [j.when, at].filter(Boolean).join(" · ")),
      j.id === "update" && failing.length > 0 && node("p", { className: "sub" }, `Couldn't be read last time: ${failing.join(", ")}.`),
      j.workflow && j.state !== "ok" && node("p", { className: "sub" }, out(`https://github.com/${REPO}/actions/workflows/${j.workflow}`, "See its runs on GitHub ↗")));
  }
  async function loadJobs() {
    const statuses = await Promise.all(["status.json", "games-status.json", "listen-status.json", "gamepods-status.json"].map(f => fetch(`${f}?t=${Date.now()}`, { cache: "no-store" }).then(r => r.json()).catch(() => null)));
    failing = [...new Set(statuses.flatMap(s => (s && s.sources) || []).filter(s => s.error).map(s => s.name))];
    rows = await Jobs.check();
    draw();
  }

  // GitHub skips most of its own scheduled runs, so the phone can start one on time instead.
  function onTime() {
    const code = t => node("code", {}, t), li = (...kids) => node("li", {}, ...kids);
    return node("details", { className: "set-row set-more" }, node("summary", {}, "Have the paper ready before you open it (iPhone)"),
      node("p", { className: "sub" }, "GitHub skips most of the updates it's asked to run on a schedule. Your iPhone can start one at the times you pick, with nothing to tap."),
      node("ol", { className: "set-steps" },
        li("Make a GitHub token for it: tap ", node("strong", {}, "Start updates"), " above for the link and steps. If you've just made one for this device, use the same one."),
        li("Shortcuts app → + → name it ", node("strong", {}, "Update The Margin"), "."),
        li("Add ", node("strong", {}, "Get Contents of URL"), ". URL: ", code("https://api.github.com/repos/custerdomecreative/my-youtube/actions/workflows/update.yml/dispatches"), "."),
        li("Method: POST. Headers: ", code("Authorization"), " = ", code("Bearer "), " followed by the token, and ", code("Accept"), " = ", code("application/vnd.github+json"), ". Request Body: JSON, with ", code("ref"), " (Text) = ", code("main"), "."),
        li("Run it once. News and videos should show as just updated a few minutes later."),
        li("Automation tab → + → ", node("strong", {}, "Time of Day"), " → about 15 minutes before you usually read, Daily, ", node("strong", {}, "Run Immediately"), " → Update The Margin. Add another for the evening if you like.")),
      node("p", { className: "sub" }, "The token stays in the Shortcut, and it can only start jobs. If your phone is lost, delete it on GitHub."));
  }

  const size = () => { let n = 0; try { for (const k of Object.keys(localStorage)) n += k.length + (localStorage.getItem(k) || "").length; } catch (e) {} return n; };
  async function draw() {
    const keys = await Promise.all(KEYS.map(keyRow)), build = document.querySelector('meta[name="build"]').content;
    box.replaceChildren(
      node("h2", { className: "section-label" }, "This device"), node("p", { className: "sub" }, "Kept on this device only. Each new device needs them once."), ...keys,
      node("h2", { className: "section-label" }, "Automatic jobs"), ...(rows ? rows.map(jobRow) : [node("p", { className: "loading" }, "Checking…")]), onTime(),
      node("h2", { className: "section-label" }, "About"),
      node("p", { className: "sub" }, `Version ${build.startsWith("__") ? "local copy" : build}. About ${(size() / 1e6).toFixed(1)} of the 5 million characters a browser allows are used on this device.`),
      node("p", { className: "sub" }, "Voice notes about games: duplicate your Voice note Shortcut, call it Game note, and change its folder to games/inbox/. Setting up the Voice note Shortcut itself is in ", node("a", { href: "commonplace.html#inbox" }, "Commonplace Book, Inbox"), "."));
  }
  draw();
  loadJobs();
})();
