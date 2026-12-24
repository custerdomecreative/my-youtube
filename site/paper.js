// Which stories make up "today's paper". Shared by the front page (Today) and the News edition so both always
// show the same stories and the same count. Pure functions: callers pass in what's been read and saved.
//
// The paper leans towards actual news: RTÉ, BBC World and the NYT make up the paper, plus at most one rugby or
// football story from BBC Sport. The Verge and the rest of the sport (cricket, golf, ...) stay in All stories. The
// sport extra is a newest-first pick, so a quiet day simply has fewer. (VGC left News in Dec 2026: games news is on
// the Games desk, and Today shows its headlines separately.)
const Paper = (() => {
  const HOURS = 24;
  const NEWS_SOURCES = new Set(["RTÉ News", "BBC World", "NYT"]);
  const WANTED_SPORT = /\b(rugby|six nations|munster|leinster|ulster|connacht|urc|champions cup|british and irish lions|all blacks|springboks|football|premier league|champions league|europa league|fa cup|league cup|carabao cup|world cup|league of ireland|women's super league|arsenal|aston villa|celtic|chelsea|everton|liverpool|manchester (city|united)|man (city|utd|united)|newcastle united|tottenham|spurs|west ham)\b/i;
  const OTHER_SPORT = /\b(cricket|ashes|test match|ipl|golf|tennis|f1|formula (1|one)|snooker|darts|boxing|ufc|cycling|athletics|nfl|nba|mlb|nhl)\b/i;
  const wantedSport = s => { const t = `${s.title} ${s.summary || ""}`; return WANTED_SPORT.test(t) && !(OTHER_SPORT.test(t) && !/\b(rugby|football)\b/i.test(t)); };
  const newest = (a, b) => (a.published < b.published ? 1 : -1);
  const inWindow = stories => stories.filter(s => !s.published || Date.now() - new Date(s.published) < HOURS * 3600000);
  // Stories from the last day that you haven't read or saved for later, newest first.
  function recent(stories, read, laterIds) {
    return inWindow(stories).filter(s => !read.has(s.id) && !laterIds.has(s.id)).sort(newest);
  }
  // ---------- What goes first ----------
  // Aaron's order: each paper's top story, then US politics (national and foreign policy), anything AI, the
  // Middle East conflict. Everything else follows, newest first. Topics are matched on the
  // headline and summary. A paper's top story is the first item in its feed (rank 0), as its editors ordered it.
  const TOPICS = [
    s => s.rank === 0 && NEWS_SOURCES.has(s.source),
    s => /\b(Trump|White House|Congress(ional)?|Senate|Senators?|House (Republicans|Democrats|Speaker)|Speaker Johnson|Republicans?|Democrats?|GOP|Supreme Court|Pentagon|State Department|Secretary of State|Rubio|Vance|Hegseth|Oval Office|Capitol Hill|US (president|administration|government|military|troops|tariffs?|sanctions|envoy|foreign policy)|Washington's|tariffs?)\b/.test(text(s)),
    s => /\b(AI|A\.I\.|artificial intelligence|OpenAI|Anthropic|ChatGPT|Gemini|DeepMind|chatbots?|large language models?|LLMs?|Nvidia|machine learning|data cent(re|er)s?)\b/.test(text(s)),
    s => /\b(Israel(i|is)?|Gaza|Hamas|Hezbollah|West Bank|Netanyahu|IDF|Iran(ian)?|Tehran|Houthis?|Yemen|Syria(n)?|Lebanon|Lebanese|Middle East)\b/.test(text(s)),
  ];
  const text = s => `${s.title} ${s.summary || ""}`;
  const priority = s => { const i = TOPICS.findIndex(f => f(s)); return i < 0 ? TOPICS.length : i; };
  const byPriority = (a, b) => priority(a) - priority(b) || newest(a, b);

  // A paper you can finish: at most SIZE stories, in the order above. One topic can't fill it, so US politics, AI
  // and the Middle East each have a limit, and what's left goes to the newest of everything else (and, on a
  // quiet day, back to those topics). The rest is in All stories.
  const SIZE = 15, LIMITS = [Infinity, 5, 3, 3];
  function edition(news, sport) {
    const taken = LIMITS.map(() => 0), over = [], rest = [], picks = [];
    for (const s of news.slice().sort(byPriority)) {
      const i = priority(s);
      if (i >= TOPICS.length) rest.push(s); else if (taken[i]++ < LIMITS[i]) picks.push(s); else over.push(s);
    }
    return [...[...picks, ...rest, ...over].slice(0, SIZE - (sport ? 1 : 0)), ...(sport ? [sport] : [])];
  }

  // The edition is chosen from the day's stories as if nothing had been read, and only then are the ones you've
  // read or saved taken out. So finishing a story doesn't bring in another: the paper gets shorter.
  function todaysPaper(stories, read, laterIds) {
    const list = inWindow(stories).sort(newest);
    const news = list.filter(s => NEWS_SOURCES.has(s.source));
    const sport = list.find(s => s.source === "BBC Sport" && wantedSport(s));
    return edition(news, sport).filter(s => !read.has(s.id) && !laterIds.has(s.id)).sort(byPriority);
  }
  return { SIZE, NEWS_SOURCES, recent, todaysPaper };
})();
