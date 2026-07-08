# Read One A Day

A daily book pulled from Silvia's own "read" shelf on Goodreads (1,164 books as of the July 2026 export). Sibling site to Play One A Day — same daily-pick-with-a-history-and-a-shrug spirit, library card catalog aesthetic instead of a jukebox.

## How the pick works

- Deterministic by date: the same book shows for everyone on a given calendar day, based on a seeded random pick from the "read" shelf.
- **Weighting**: 5-star reads are 3x as likely to come up, 4-star reads 2x, everything else 1x — same weighting philosophy as Liked Songs on Play One A Day.
- **Randomize**: 3 re-rolls per browser session, pulled from the same weighted pool.
- **Tomorrow button**: always rickrolls, matching the running joke on Play One A Day.

## Deploying

1. Push this folder to a new GitHub repo (or drag-and-drop deploy to Netlify).
2. In Netlify: **Site settings → Environment variables** → add `ANTHROPIC_API_KEY` with a valid key. This is the only secret needed; it's read server-side by `netlify/functions/get-book-facts.js` and never touches the client.
3. Deploy. Build command: none needed (static site + two functions) — publish directory is `.` per `netlify.toml`.

Note on cover art: `netlify/functions/get-book-info.js` resolves both cover art and Google Books metadata **server-side** and hands the client a ready-made image. This is deliberate — the first version called `covers.openlibrary.org` and `googleapis.com` directly from the browser, and those calls were getting silently dropped by ad blockers and browser privacy shields (Brave, uBlock, etc. often block third-party image/script domains). Routing everything through your own Netlify function means the browser only ever talks to your own site, which nothing blocks.

## Data source

`books.json` was generated from your Goodreads export (`goodreads_library_export.csv`), filtered to the `read` shelf only (1,164 titles). To refresh it after you've read more books:

1. Goodreads → **My Books** → **Import and Export** → **Export Library**.
2. Re-run the parsing step (ask Claude to regenerate `books.json` from the new CSV — the filter/shape logic is simple and lives in this project's history).
3. Redeploy.

213 books in the export have no ISBN on file — the app falls back to a title+author search against Google Books for those, so covers should still mostly resolve, but a handful may show the fallback spine graphic instead of real cover art.

## Overrides

### `overrides.json` — force a specific book on a specific date

```json
{
  "2026-07-15": "238226942"
}
```

Key = local date in `YYYY-MM-DD` format. Value = the book's Goodreads `Book Id` (visible in `books.json`, or in the Goodreads URL for that book). **Always confirm today's actual date before adding an override** — this bit Play One A Day before via UTC/local mismatches; `app.js` always computes dates from the browser's local clock via `localDateStr()`, never UTC, to avoid a repeat.

### `teaser-overrides.json` — use a real quote instead of the AI-generated teaser

The AI facts function is deliberately instructed to **never generate verbatim quotes** — only an original, in-its-own-words impression of the book's themes (copyright reasons). If you want an actual quoted line under a book's card, add it here yourself, keeping it short (a line or two, not a full passage):

```json
{
  "2026-07-15": "Real short quote you've chosen yourself."
}
```

Key = local date in `YYYY-MM-DD` format, same as above. When present, this replaces the AI teaser for that date and the disclaimer text updates to credit it as your own pick rather than AI-generated.

## Features

- Deterministic daily book card with cover art + metadata via Google Books API
- AI-generated facts about the book and author (Claude API, direct call — no caching layer, per the lesson learned on Play One A Day about Netlify Blobs being unreliable)
- AI-generated "teaser" (never a real quote) — or your own curated quote via `teaser-overrides.json`
- "I remember this one" / "Totally forgot" reaction buttons with confetti on the former
- Checkout History modal — stats + full list, with a clear button
- Randomize (3/session), always-rickrolling Tomorrow button, Open in Goodreads
- Light/dark mode, saved to `localStorage`
- No API keys anywhere in client-side code — the Anthropic key lives only in Netlify's environment variables and is read by the function
