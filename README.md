# Voice Interview → Posts

Talk it out, get posts that sound like you.

A warm AI host interviews you by **voice** for a few minutes, then turns what you
said into ready-to-publish posts for **小红书 (Xiaohongshu), X, and LinkedIn** —
plus matching cover images. Inspired by [mysay.ai](https://mysay.ai).

The idea: most people freeze at a blank page but talk easily. So start from a
conversation, then refine.

## Features

- 🎙️ **Real-time voice interview** — a podcast-host-style AI asks you good
  questions, in any language (powered by the Gemini Live API, speech-to-speech).
- ✍️ **Posts that sound like you** — clear, concise, with a human (not
  AI-perfect) voice. Per-platform output language (小红书 → Chinese, X & LinkedIn
  → English by default; each adjustable).
- 🪄 **Edit + refine** — edit any post directly, or tell it what to change.
- 🖼️ **Cover images** — per-platform sizes (小红书 3:4, X 16:9, LinkedIn 1.91:1),
  AI-generated headline, exported as PNG. No image API cost.
- 🔁 **Keep polishing over time** — every session is saved locally; come back to
  continue talking (with context) or keep editing.

## Tech

- [Next.js](https://nextjs.org) (App Router) + Tailwind CSS
- [Gemini Live API](https://ai.google.dev/gemini-api/docs/live-api) for realtime
  voice (`gemini-3.1-flash-live-preview`)
- Gemini Flash (`gemini-3-flash-preview`) for writing posts & cover headlines
- `html-to-image` for PNG export
- Ephemeral tokens so the API key stays server-side, never in the browser

## Getting started

1. Get a Gemini API key (free): https://aistudio.google.com/apikey
2. Copy the env template and paste your key:
   ```bash
   cp .env.local.example .env.local
   # then edit .env.local and set GEMINI_API_KEY=...
   ```
3. Install and run:
   ```bash
   npm install
   npm run dev
   ```
4. Open the printed URL in **Chrome with headphones**, click **Start talking**,
   and allow the microphone.

> Your API key lives only in `.env.local` (gitignored) and is used server-side
> to mint short-lived tokens. It is never shipped to the browser or committed.

## Notes

- The free Gemini tier has low rate limits; the app auto-retries on a per-minute
  limit. For heavy use, enable billing on your Google project.
- Best in Chrome. Mobile isn't supported yet (iOS Safari audio quirks).

## License

MIT — see [LICENSE](./LICENSE).
