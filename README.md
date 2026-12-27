# The Margin

A private app for my own reading and watching, styled like the quest log in an RPG: a **Today** front
page, a **Commonplace Book** of highlights, **News**, **Podcasts & Newsletters**, a **Games** desk and **Watch**.
No algorithm, no recommendations, nothing endless. It's a static site (`site/`)
published with GitHub Pages, and it opens on Today.

| Section | Page | What it is |
| --- | --- | --- |
| Today | `index.html` | The front page: **Continue** (the pinned book, the games being played with *+ Note*), today's review, news and games headlines, a backlog game (from Classics To Play and Modern Games to Play), On this day, Up next, a game on sale, and one short **Watch and listen** list, new gaming videos first. The end says what's still to go, or that you're up to date. Built on this device from the other sections' data. |
| Commonplace Book | `commonplace.html` | Highlights and review (private, see below). On the phone tab bar it's "Book". |
| Writing | `writing.html` | Fiction: stories with drafts that save as you type, story notes (characters, places, world), editor's notes from Claude (it comments, never writes your prose), saved versions, an Ideas inbox (typed, a Commonplace highlight's **Story idea** button, or text shared to Save quote starting "Story idea") and Progress (words and writing days per week up to the end-of-March review). Private, synced to `writing/` in the state repository. On the phone tab bar it's "Write". |
| News | `news.html` | **Today's paper** (a short finished list that ends "You're up to date") and **All stories** (the whole feed, with New / Later / All, source filter and search). |
| Podcasts & Newsletters | `listen.html` | New episodes of The Daily and The Book Review (each opens the show in the NYT app) and James Clear's 3-2-1, readable on the page. On the phone tab bar it's "Listen". |
| Games | `games.html` | Four parts: **Play** (the games being played, each with its play journal, Up next and the backlog), **Follow** (games news, videos and podcasts in one feed, or one kind at a time), **Upcoming** (a calendar of new games to track or pass on, and a plan of what to play around them) and **Buy** (what's on sale, coming out and wanted for the shelf, with one search box). Old links such as `#prices` still work. |
| Search | `find.html` | The magnifying glass at the top (or `/` on a keyboard): one search across highlights, books, the play journal, games, stories, podcasts, newsletters and videos. Nothing typed is sent anywhere. |
| Settings | `settings.html` | In the Menu: the two GitHub tokens, the news password and the Anthropic key (each kept on the device only and checked as it's saved), and when each automatic job last ran (`site/jobs.js`). |
| Watch | `watch.html` | The watch list (everything but the games channels), with **Channels** (every channel's full catalogue, with search) as a tab: `watch.html#channels`. **Queue** plays videos one after another: tap *Add to queue* on any video (Watch, Channels, Lectures or the Games desk), play one, and the next starts in the same player when it ends. An *Up next* list sits under the playing video. One queue, synced between devices; works for videos played in the app, not on YouTube itself. |

Old links still work: `channels.html` goes to the Channels tab and `today.html` goes to Today.
The AI desk was removed in December 2026 (its channels, AI Explained and Dwarkesh Patel, are in
Watch now, and its AI news is gone); `ai.html` and the old `?s=ai` links open Watch or Today instead.
The Games desk took its place in the tab bar.

## How it works

- `channels.json` lists the YouTube channels for Watch.
- Through the day (about every 30 minutes), a GitHub Action runs `scripts/fetch_feeds.py`, which reads each
  channel's public YouTube feed (long-form uploads only, no Shorts) and builds the page data.
- The site is published with GitHub Pages. Videos play embedded on the page.
- "Mark watched" and "Mark read" ticks are stored on your device (and synced, see below).

## Add or remove a channel

Edit `channels.json` on GitHub (pencil icon) and commit. Each entry needs a
`name` plus either a `handle` (e.g. `"@SpawnWave"`) or a channel `id` (starts with `UC`).
The page rebuilds automatically after the commit.

## Refresh now

Actions tab → "Update watch list" → "Run workflow".

## News

`news.html` reads the feeds in `feeds.json`, with the article text readable on the
page where the site allows it (not NYT).

- **Today's paper** is RTÉ News, BBC World and the NYT from the last 24 hours, plus
  at most one rugby or football story from BBC Sport (VGC is on the Games desk). Which stories
  make the paper is decided in `site/paper.js`, shared with the front page so they
  always agree; edit the sport word lists at the top of that file. It stops at
  15 stories (`SIZE` in that file). The paper is chosen before you start reading, so it only gets shorter. Everything else
  (The Verge, other sport, older stories) is in **All stories**, one tap deeper.
- The story data is encrypted with the `NEWS_PASSWORD` repository secret
  before publishing, so the public page is unreadable without it. Each device
  asks for the password once.
- `site/status.json` (unencrypted) lists per-source counts and errors only.
- To add or remove a source, edit `feeds.json`. Set `"fulltext": false` for
  paywalled sites.

## Podcasts & Newsletters

`listen.html` has two tabs, from `listen-feeds.json`, fetched with the news by
`scripts/fetch_news.py listen` (about every 30 minutes) and encrypted with the same
`NEWS_PASSWORD` into `listen-news.enc.json`:

- **Podcasts:** episodes from each show's RSS feed (`"kind": "podcast"`), newest first,
  with a show filter. **Listen in the NYT app** opens the show's page on nytimes.com
  (the source's `"open"` address), which the NYT app opens on the phone, and marks the
  episode played. A show with `"app"` names another app on the button. Played ticks are the synced read ticks.
- **Newsletters:** 3-2-1 has no feed, so `"kind": "archive"` reads the issue links off
  its archive page (`"pattern"` matches them and gives the date) and each issue's text
  is shown in the reader, with Read later (synced) like News. A newsletter with an
  RSS feed (most Substack and Beehiiv ones) can be added as a plain feed instead.

`"max_items"` and `"max_age_days"` on a source replace the news limits (25 stories,
48 hours). The front page shows the newest unplayed episode of each show and an
unread issue from the last week.

## Games desk

`games.html` has three parts: Play, Follow (News, Videos, Podcasts) and Buy (On sale, Coming out, Shelf). What each is made from:

- **Playing**: the games on the Backloggd "Playing" shelf (user `custerdome`), from
  `playing.json` at the top of this repository, which the update job publishes as
  `site/playing.json`. A weekly scheduled Claude task reads the shelf through the
  Backloggd connector on Aaron's Mac and commits that file (Backloggd shows GitHub's
  servers a bot check, so the update job can't read it). Edit the file by hand on
  GitHub to change it sooner. The same task copies the private "Up Next" list (covers and
  time to beat) to `games/upnext.json` in the private state repository for Today. Each
  game shows its **play journal**:
  notes typed on the page, or spoken into a **Game note** Shortcut (below). Games
  that leave the shelf keep their notes under "Earlier games". Today shows the same
  games under **Now playing**, with the latest note.
- **News**: `games-feeds.json` (VGC, This Week in Videogames, Game File, Nintendo Life),
  fetched by `scripts/fetch_news.py games` into `games-news.enc.json` with the same
  `NEWS_PASSWORD`.
- **Videos**: `games-channels.json`, fetched by `scripts/fetch_feeds.py games` into
  `games-videos.json` (each video tagged `"section": "games"`). They're browsable in
  Watch's Channels tab too (`"catalog": true`).
- **Podcasts**: `gamepods-feeds.json` (Triple Click, which opens in Apple Podcasts),
  fetched by `scripts/fetch_news.py gamepods` into `gamepods-news.enc.json`. Same
  format as `listen-feeds.json`; played ticks are shared with Podcasts & Newsletters.
- **Prices**: what the games on two Backloggd to-play lists (Classics To Play and Modern
  Games to Play) cost in Ireland, and when the unreleased ones come out (below).
- **Collecting**: the physical games he wants for the shelf, and the ones on it (below).

Read and watched ticks are shared with News and Watch; Read Later and Watch Later
are the Games ones (`games-news-later-v1`, `games-later-v1`), synced like the rest.
Videos from these channels saved in Watch before the move are brought over the
first time the Games desk opens.

### Prices (`site/prices.js`, `site/pr-data.js`)

The *Game prices* workflow (`prices.yml`, once a day, or run it by hand from Actions) runs
`scripts/prices.py`, which checks Steam, the PlayStation Store and the Nintendo eShop. Its
files are in `games/` in the private state repository:

- `pricelist.json`: the games, copied from Backloggd by the weekly Claude task, with pins
  where a store needs one (the top of `prices.py` lists them). PlayStation games always
  need theirs, because that store's search can't be read.
- `prices.json`: today's prices, sale end dates, release dates, and each price change since
  the check began. A store that can't be reached keeps its last prices, and the page says so.
- `prices-mine.json`: set in the app. **Set your price** puts a game at the top once it costs
  that or less; **I have it** takes a game out and, on the day's deal, brings up the next one.

Today shows one game on sale under **On sale from your lists**, and for three days any price
drop, new release date or game that has come out. The logs are public, so the script prints
counts only. Tests: `python3 tests/prices_test.py` and `node tests/pr-data.test.js`.

### Upcoming (`site/upcoming.js`, `site/up-data.js`)

The *Upcoming games* workflow (`upcoming.yml`, once a day, or run it by hand from Actions) runs `scripts/upcoming.py`,
which asks IGDB for everything coming out on PC, PlayStation and Switch in the next year and writes `games/releases.json`
in the private state repository. It needs two secrets in this repository, `IGDB_CLIENT_ID` and `IGDB_CLIENT_SECRET`, from an
application at https://dev.twitch.tv/console/apps (free for personal use). Without them it does nothing, and the
calendar only has the unreleased games on the to-play lists. *Notable* is the 12 most wanted games of each month on IGDB.

What he taps goes in `games/upcoming-mine.json`: **Track** a game, **Pass** on it (it's hidden, and listed under *Passed*
at the bottom), or, in **My plan**, leave it for later. Unreleased games on the to-play lists start out tracked. The plan
sets the time between releases, at his hours a week, against the time to beat of the games on Up next. `prices.py` also
prices the tracked games, so they show in Buy, and on Today in the week they come out. Tests: `python3 tests/upcoming_test.py`
and `node tests/up-data.test.js`.

### Collecting (`site/collecting.js`, `site/col-data.js`)

The list came from Notion once, in December 2026, and lives in `games/collecting.json` in the
private state repository, changed only by the app. **Got it** puts a game on the shelf and asks
what it cost. **Got it digitally** moves it to *Trying digitally*, which then asks whether it
earned a physical copy. **Add a game** looks on the to-play lists, then Wikipedia, for the cover.

`scripts/collecting.py` runs in the *Collecting prices* workflow (`collecting.yml`), daily for every
game and within a minute or so for one just added, which the app starts with the Update button's token.
It writes `games/collecting-prices.json`: prices for physical copies from Gameshop Enter, a Dutch shop
that posts to Ireland and has a price search open to programs, digital prices for the games `prices.py` doesn't cover and, with
`CEX_CHECK` on in the workflow (it's off), CeX's price and stock for each game with a CeX link. Amazon, Smyths and Fangamer rule out automatic
checks in their terms, so the app only links to them. A shop that refuses the check isn't tried
again that day. Tests: `python3 tests/collecting_test.py` and `node tests/col-data.test.js`.

### The play journal (`site/gm-data.js`)

Stored in `games/journal.json` in the private state repository, merged per note
between devices. A **Game note** Shortcut is a copy of the Voice note Shortcut
(see Commonplace below) with the folder changed to `games/inbox/` and the message
`Game note`:
`https://api.github.com/repos/custerdomecreative/my-youtube-state/contents/games/inbox/`
+ *Formatted Date* + `.txt`. On the next sync each note is filed on the game it's
about: the only game being played; else the one it names; else Claude's pick; else
it waits under **Which game?** for a tap. Claude (Haiku, with the same Anthropic key
as the Commonplace Book) tidies spoken notes into a short note in your voice, and
what you said is kept under "As spoken". Each inbox file is deleted once it's
safely in `journal.json`.

## Update now button

Each page has an "Update now" button that runs the update workflow on demand
(30-minute cooldown per device, set in `site/updater.js`). Because GitHub runs
scheduled jobs late or skips them, a page also starts an update by itself when
it's opened and the data is more than 45 minutes old (or joins one another device
has already started). It uses the "Start updates"
token from Settings: a GitHub fine-grained token with access to this repository
only and the permission "Actions: Read and write". It is kept in that browser's
storage, never committed or published. A device without one tries its "Save my
data" token, which did both jobs until December 2026. If GitHub refuses the token,
the button shows GitHub's reason and asks for one for updates.

**Every half hour.** GitHub starts only about 3 of a schedule's runs a day, so `clock.yml` keeps time instead: each
run waits half an hour, starts an update (not from 1am to 6am) and starts the next run. The waiting is the wait
timer on the `half-hour` environment (repository Settings → Environments → half-hour → Wait timer, 29 minutes),
which uses no machine time. If the chain breaks, the next update of any kind starts it again. `update.yml` keeps a
schedule as a fallback. The repository is public, so its Actions minutes are free.

## Sync between devices

`site/sync.js` keeps watched/read ticks and the Later lists in step across
devices by storing them in `state.json` in the private repository
`custerdomecreative/my-youtube-state`. Each change is timestamped and the most
recent change to each item wins. It uses the "Save my data" token from
Settings, a fine-grained token with "Contents: Read and write" on that repository only.

### YouTube watch history

A weekly job on the Mac keeps the app and YouTube's own watch history in step:

- **App to YouTube:** playing a video here to 90% (or the end) ticks it and records it under
  `finished` in `state.json`. The job marks those as watched on YouTube. Ticking a video yourself,
  or "Mark all", doesn't count as finishing, so it's never sent.
- **YouTube to app:** the job writes videos watched to 90% on YouTube to `youtube/history.json` in
  the state repository, only for videos the app knows about. `site/sync.js` ticks them off, unless
  you've unticked or saved them for later since.

## Reload and Block

- **⟳ Reload app** reloads the page from GitHub, skipping cached copies. Each
  deploy stamps the commit into `version.json` and the asset URLs, and pages
  reload themselves once when they see a newer version.
- **Block 1 hr** (in the Menu) hides all pages until the time is up, on every synced device.

## Kept on the device (opens instantly, works offline)

`site/sw.js` is a service worker that keeps the app itself (pages, styles,
scripts, fonts) on the phone, so it opens and switches sections without waiting
for the network, and still opens offline. Pages are shown from the device at once
and a fresh copy is fetched in the background; when a new version is published,
the page fetches it and reloads itself once, as before. **⟳ Reload app** fetches
every page fresh first. The news and video data are kept by `site/datacache.js`,
which waits at most 0.7 s for the network before showing the copy on the device,
then offers the newer edition if one arrives. The Menu says "opens offline ✓" when
this is working. Nothing here touches the ticks, tokens or notes in localStorage.

`site/manifest.json` makes the site an installable web app. Sections cross-fade
instead of flashing white (CSS view transitions).

If it ever misbehaves: set `OFF = true` at the top of `site/sw.js` and publish.
Each device drops the kept copies on its next visit and goes back to plain pages.

## Commonplace Book (highlights and review)

`commonplace.html` is a private, Readwise-style place for highlights from the
Kindle, physical books, articles and spoken or typed thoughts. It has four
views: **Review** (the daily set), **Library** (books with covers and their
highlights), **Add** and **Browse**.

**Browse** (`#search`) searches every highlight, sorts them (newest, oldest, by
book in reading order, recently changed, longest or shortest; the sort is kept
on the device) and filters them by book or article, where they came from
(Kindle, typed, spoken, article, reading chat), favourites, with or without a
note, not in review, and tags. Each highlight has a Delete button, and
**Select to delete** picks several (or all that match) to delete together.
Every delete can be undone from the toast for a few seconds.

**Nothing you highlight or write is ever published.** It lives in the private
repository `custerdomecreative/my-youtube-state`, in a `commonplace/` folder
(one file per book or article under `commonplace/sources/`, plus
`commonplace/review.json`, and `commonplace/voice.json` for voice notes), and in this device's storage so the page opens
instantly and keeps working offline (changes made offline are sent later). It
uses the same device-only token as Sync, so a device that has Sync set up
already has this. A device without one shows "Commonplace needs sync set up"
with a link to where the token is entered (Settings, in the Menu).

- **Kindle import:** either connect the Kindle to the Mac, open its `documents`
  folder, copy `My Clippings.txt`, or, with no cable, use the Kindle app's
  Notebook → Export Notebook (an `.html` file, one book at a time) and email it
  to yourself. Then Library → Import Kindle and choose the file.
  The page shows a preview ("312 highlights in 9 books, 41 new") before saving.
  Import is safe to repeat: the same passage is never added twice, a passage
  you extended or trimmed on the Kindle updates the existing highlight, and
  your own notes, tags and favourites are never overwritten. Something you
  deleted in the app stays deleted.
- **Daily Review:** up to 7 highlights a day, due ones first, then ones you
  haven't seen, favourites a little more often. Keep (next in 2x the interval,
  at least 7 days), Sooner (half, at least 2 days), Less often (4x, at least 30
  days) or Discard (never in review again; still in the Library, and "Back in
  review" brings it back). New highlights start at 3 days. Each action has an
  Undo for a few seconds. The count for the day is shared between devices.
- **Covers** come from Open Library (Google Books as a fallback) and are looked
  up once, then saved. Change one from a book's page.
- **Block 1 hr** does not cover Commonplace.

- **Notes typed on the Kindle:** type them fast and messy. On import, Commonplace
  offers to have Claude tidy them (spelling, typos and obvious shorthand fixed;
  your words, meaning and length kept), using the Anthropic key on that device.
  The note as typed is kept and shown underneath ("Typed on Kindle: …"). Notes
  saved without tidying can be tidied later from the book's page (Tidy Kindle
  notes); it asks for the key if this device doesn't have it. If you
  later edit the note in the app, your version wins and a re-import never
  changes it.

### Book pages

Each book's page (Library → a book) gathers everything on it in one place:

- **How your thinking has developed:** a few lines from Claude on how your notes,
  voice notes and reading chat takeaways on the book have moved, written only when
  you tap **Write it with Claude** (one call with the Anthropic key on this device,
  using Sonnet; a few cents at most). It's saved on the book in the private
  repository, so every device sees it, and shows how many new notes and highlights
  came in since, with **Update with Claude** (`site/cp-book.js`).
- Then two tabs (the choice stays in the address, so Back and a reload keep it):
  - **Your thinking:** your notes, voice notes and reading chat takeaways, oldest
    first. A note shows its passage in brief; tap it to jump to the highlight.
  - **Highlights:** every passage in reading order, as before.

### Hands-free thoughts (iPhone Shortcut)

The Shortcut opens the page with the text after a `#`, which never leaves the
phone (a `?` would be sent to the server). No token goes into a Shortcut: the
page saves with its own.

1. Shortcuts app → **+** → name it **Commonplace thought**.
2. Add **Dictate Text**.
3. Add **URL Encode** (search "encode"); its input is the *Dictated Text*.
4. Add **Text** and type, with the address of this site (the same as your watch
   list, ending in `commonplace.html`), then the *URL Encoded Text* variable:
   `https://custerdomecreative.github.io/my-youtube/commonplace.html#add?kind=thought&text=`
5. Add **Open URLs** with that Text as its input.
6. Optional: tap the shortcut's name → **Add to Home Screen**, or say "Hey Siri,
   Commonplace thought".

The page opens with your words in the box; tap **Save**. They're filed under
"My thoughts".

### Quotes from web articles (Share Sheet Shortcut or Mac bookmark)

Select a passage in an article and send it to Commonplace in one step
(`site/cp-clips.js`). Each article becomes a source in the Library like a book
(title, "Byline · Site", and an Open article link), found again by its link so
every quote from one piece lands together. Quotes go into Browse and the Daily
Review like any highlight.

- **iPhone, iPad, Safari on the Mac:** a **Save quote** Shortcut in the Share
  Sheet runs a short script on the page (the selection, link, title, site and
  byline) and PUTs it as JSON to `commonplace/clips/<time>.json` in the private
  repository, the same way Voice note does. Nothing opens. Each file is removed
  once its quote is saved in the article's source file.
- **Any browser on the Mac:** the **Save quote** bookmarklet opens
  `commonplace.html#clip?text=…&url=…`, which saves with that browser's token,
  shows what was saved (with Undo and a note box) and closes itself. The text is
  after a `#`, so it never reaches a server.
- **From other apps (the NYT app, Brave):** copy the passage, then Share the
  article → Save quote. The Shortcut's Otherwise branch sends `{ shared, clipboard }`
  (the shared link, maybe the headline, and the copied passage). A clipboard that's
  already saved as a highlight is ignored, so an old one is never saved again. With no
  headline shared, the title is made from the link until a later quote brings the real one.
- A Voice note spoken within a few minutes attaches to the quote just saved.

Setup for both is in the app: Add → Save quotes from articles.

### Takeaways from a reading chat with Claude

A reading chat (the Reading button on the Claude widget) is for thinking a book
through out loud; only its short takeaway is kept. The chat ends a session with:

```
Takeaway · Book title
Two or three lines in your own voice.
```

Share that message to **Save quote** (or copy it, then share anything). Text with a
`Takeaway` heading isn't treated as a quote: it's filed as an entry on that book
(marked "Reading chat"), matched by title ignoring case, punctuation, a leading
"The" and subtitles. If no book matches, it goes on the "now reading" book, and if
there's none, into My thoughts. The same takeaway shared twice is saved once.

### Voice notes while reading on the Kindle (iPhone / Apple Watch)

Highlight on the Kindle as usual, then speak your thought into a **Voice note**
Shortcut (Action Button, Back Tap, Siri or the Watch). Nothing opens: the
Shortcut saves the words as a text file in the private repository
(`commonplace/inbox/<time>.txt`) through the GitHub API. Next time Commonplace
syncs (`site/cp-voice.js`):

- Claude tidies each note into a short note in your voice (filler, false starts
  and a spoken quote of the passage removed, nothing added). What you said is
  kept under "What you said".
- It's matched to its Kindle highlight once that's imported. It attaches on its
  own only when the evidence is plain: you started by quoting the passage; the
  highlight's own Kindle time (My Clippings.txt) is within a few minutes before
  you spoke; the "v" notes you typed on the Kindle line up one for one with the
  voice notes, in reading order; or Claude is sure *and* the book and timing
  agree. Otherwise it waits in the **Inbox** tab with the two or three likeliest
  passages to tap (or "Keep as a thought"). Every automatic match is listed under
  "Matched" with a **Wrong passage** button.
- The note becomes the highlight's note (a "v" marker is replaced; a real typed
  note is kept above it). A Kindle re-import never overwrites it.
- Without an Anthropic key on the device, notes are kept as spoken and matched
  by quotes, "v" marks and timing only; a device with the key tidies them later.

Notes are stored in `commonplace/voice.json`; each inbox file is deleted once
it's safely copied there. The Notebook export from the Kindle app has no
highlight times, so for that route the "v" marks, the now-reading book (pin
it), reading position and Claude do the matching.

**Setup** (also in the app: Inbox → Set up the Voice note Shortcut):

1. github.com → Settings → Developer settings → Fine-grained tokens → Generate.
   Only select repositories → `my-youtube-state`; Contents: Read and write. This
   token lives only in the Shortcut; revoke it on GitHub if the phone is lost.
2. Shortcuts → **+** → name it **Voice note**.
3. **Dictate Text** (Stop Listening: On Tap).
4. **Base64 Encode** (input: Dictated Text; Line Breaks: None).
5. **Format Date** (Current Date; Custom; `yyyyMMdd-HHmmssZ`).
6. **Get Contents of URL**:
   `https://api.github.com/repos/custerdomecreative/my-youtube-state/contents/commonplace/inbox/`
   + *Formatted Date* + `.txt`. Method PUT. Headers `Authorization` =
   `Bearer <token>`, `Accept` = `application/vnd.github+json`. Request Body JSON:
   `message` = `Voice note`, `content` = *Base64 Encoded*.
7. Optional **Show Notification** "Saved". In the shortcut's ⓘ turn on
   **Show on Apple Watch**; assign it to the Action Button or Back Tap.

### Physical books (iPhone share sheet)

1. Photograph the page. In Photos (or the Camera), press and hold the text, drag
   to select the passage, and tap **Share**.
2. One-time setup: Shortcuts → **+** → name it **Add to Commonplace** → tap the
   **i** at the bottom → turn on **Show in Share Sheet** and set it to accept
   **Text** only.
3. Add **URL Encode** (its input is *Shortcut Input*), then **Text**:
   `https://custerdomecreative.github.io/my-youtube/commonplace.html#add?kind=book&text=`
   followed by the *URL Encoded Text* variable, then **Open URLs**.

The page opens with the passage filled in and asks which book, and the page.

If you keep the site on your Home Screen, Shortcuts opens links in **Safari**,
which keeps its own separate storage on iPhone. Enter the sync token there once
too (open Watch in Safari → Update now) or Commonplace will say it needs sync
set up.

### Suggested tags (Claude)

On a book's page, **Suggest tags** sends that book's passages (and your notes on
them) to Claude, which suggests themes from your tag list: power, leadership,
ambition, institutions, persuasion, corruption, war, geopolitics, middle-east,
ai, technology, ai-parallel, human-nature, habits, focus, mastery, career,
decisions, data, adversity, emotions, mindfulness, stoicism, relationships,
meaning, running, writing, plus any tags you already use. Your
judgement tags (quotable, writing-craft, essay-idea) are never suggested. You
review the suggestions, untick any you don't want, and only then are they saved.
To change the theme list, edit `THEMES` in `site/cp-suggest.js`.

- It needs an Anthropic API key (Claude Console → API keys). Set a monthly
  spend limit there. The key is pasted into the app once per device (and once in
  Safari if you use Shortcuts), kept in that browser's storage only, and sent
  only to Anthropic. It is never synced or published.
- Haiku is the default (well under a cent for a few hundred passages); Sonnet is
  sharper and costs about 20 times more. The cost of each run is shown.
- Results you've paid for are kept until you apply or discard them, even if the
  page reloads.
- To switch the feature off, remove `cp-suggest.js` and its `<script>` tag.

### Now reading follows Goodreads

Start a book on Goodreads (shelve it as "Currently reading") and it becomes the
Now reading book here within a couple of hours, on every device.

- Every 2 hours the "Goodreads now reading" Action (`scripts/goodreads.py`) reads
  the public currently-reading shelf of Goodreads user 41850829 and, when it has
  changed, saves it to `commonplace/goodreads.json` in the private state repository.
  Goodreads ended its shelf RSS feeds in October 2026, so it reads the public shelf
  widget instead. It needs the `STATE_TOKEN` secret (the one the Kindle paper uses).
- The app pins the book most recently added to the shelf. It's matched to a book
  you already have by title (subtitles and series numbers ignored) and author; if
  there's no match, an empty entry is made with the Goodreads cover, and the pin
  moves to the Kindle's own entry once highlights for it come in.
- It counts as pinning by hand at the moment the shelf changed: pin or unpin a
  book here afterwards and that stays until the shelf changes again. When the
  shelf empties, a pin that came from Goodreads comes off (back to the book with
  your latest highlight).
- Run it now: Actions tab → "Goodreads now reading" → "Run workflow". To stop it,
  disable that workflow.

The Kindle editions (a daily paper and a Saturday AI digest emailed to the Kindle) were switched off
in December 2026; `scripts/kindle.py` and its workflow are in the git history if they're ever wanted again.

## Which sites the pages may talk to

Every page carries the same Content-Security-Policy tag, so scripts can only send data to the services the
app uses. Fetching from a new site means adding it to `connect-src` on every page; `tests/pages.test.js`
fails if they differ or a script uses a site that isn't allowed.

## Saving to the private repository

`site/store.js` is the only code that reads and writes files in `my-youtube-state`. Ticks, the Commonplace Book, the
play journal, prices, Upcoming, Collecting and Writing all use it, each with its own way of merging. It asks GitHub "has anything
changed?" first, so opening the app when nothing has costs one small request. For a new kind of saved data, use
`Store.file` (written elsewhere, only read here) or `Store.syncFile` with `Store.syncer` (also changed here).

## Tests

`bash tests/run.sh` runs everything in `tests/` and checks that every script parses. It runs on each
pull request and before every publish: if a test fails, the site stays on the last good version.

`tests/open-pages.js` opens every page in Chrome and fails on a script error or an empty page. GitHub runs it with
the rest; by hand it needs `npm install --no-save playwright-core` first.
