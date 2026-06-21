"use client";

import { useRef, useState } from "react";
import { toPng } from "html-to-image";
import { type Platform } from "@/lib/prompts";
import { postWithRetry } from "@/lib/fetchRetry";

// Per-platform recommended cover sizes.
const SIZES: Record<Platform, { label: string; w: number; h: number }> = {
  xiaohongshu: { label: "3:4 · 1080×1440", w: 1080, h: 1440 },
  twitter: { label: "16:9 · 1600×900", w: 1600, h: 900 },
  linkedin: { label: "1.91:1 · 1200×628", w: 1200, h: 628 },
};

const THEMES = [
  { name: "Cream", bg: "#fbf8f1", fg: "#211c16", accent: "#c0532e", sub: "#6f665a" },
  { name: "Ink", bg: "#211c16", fg: "#f4ece0", accent: "#e08a5a", sub: "#b3a796" },
  { name: "Paper", bg: "#ffffff", fg: "#1a1a1a", accent: "#2b59c3", sub: "#7a7a7a" },
];

function hookOf(text: string): string {
  const lines = text
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  return (lines[0] || "").replace(/#[^\s#]+/g, "").trim().slice(0, 60);
}

// Cover tied to one platform — size + language come from that platform automatically.
export function PlatformCover({
  platform,
  language,
  text,
}: {
  platform: Platform;
  language: string;
  text: string;
}) {
  const size = SIZES[platform];
  const [themeIdx, setThemeIdx] = useState(0);
  const [title, setTitle] = useState(() => hookOf(text));
  const [busy, setBusy] = useState(false);
  const [waitSec, setWaitSec] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);

  const theme = THEMES[themeIdx];
  const previewW = 360;
  const scale = previewW / size.w;

  // AI: condense the post into a punchy cover headline in the platform language.
  async function regenerate() {
    setBusy(true);
    try {
      const res = await postWithRetry(
        "/api/cover",
        { platform, language, text },
        (s) => setWaitSec(s),
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Cover failed");
      setTitle(data.title || "");
    } catch (e) {
      console.error(e);
    } finally {
      setWaitSec(0);
      setBusy(false);
    }
  }

  async function download() {
    if (!cardRef.current) return;
    setDownloading(true);
    try {
      await document.fonts.ready;
      const dataUrl = await toPng(cardRef.current, {
        pixelRatio: 1,
        cacheBust: true,
        width: size.w,
        height: size.h,
      });
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = `cover-${platform}.png`;
      a.click();
    } catch (e) {
      console.error(e);
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="mt-3 rounded-xl border border-border bg-background p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-xs text-muted">{size.label}</span>
        <div className="flex items-center gap-1.5">
          {THEMES.map((t, i) => (
            <button
              key={t.name}
              onClick={() => setThemeIdx(i)}
              className={`rounded-full border px-2.5 py-1 text-xs transition ${
                i === themeIdx ? "border-accent text-accent" : "border-border"
              }`}
            >
              {t.name}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-4 md:flex-row md:items-start">
        <div
          style={{ width: previewW, height: size.h * scale }}
          className="shrink-0 overflow-hidden rounded-lg border border-border"
        >
          <div style={{ transform: `scale(${scale})`, transformOrigin: "top left" }}>
            <div
              ref={cardRef}
              style={{
                width: size.w,
                height: size.h,
                background: theme.bg,
                color: theme.fg,
                padding: `${size.h * 0.1}px ${size.w * 0.07}px`,
                display: "flex",
                flexDirection: "column",
                justifyContent: "center",
                gap: `${size.h * 0.04}px`,
                fontFamily: "var(--font-fraunces), Georgia, serif",
              }}
            >
              <div
                style={{
                  width: size.w * 0.12,
                  height: Math.max(4, size.h * 0.012),
                  background: theme.accent,
                  borderRadius: 999,
                }}
              />
              <div style={{ fontSize: size.h * 0.075, fontWeight: 600, lineHeight: 1.15 }}>
                {title || "Your hook here"}
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-1 flex-col gap-2">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Cover title"
            className="rounded-lg border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-accent"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={regenerate}
              disabled={busy}
              className="rounded-full border border-border px-3 py-2 text-xs transition hover:border-accent disabled:opacity-40"
              title="Let AI condense the post into a cover headline"
            >
              {waitSec
                ? `Rate-limited ${waitSec}s…`
                : busy
                  ? "Generating…"
                  : "✦ Regenerate (AI)"}
            </button>
            <button
              onClick={download}
              disabled={downloading}
              className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-white transition hover:opacity-90 disabled:opacity-40"
            >
              {downloading ? "Exporting…" : "Download PNG"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
