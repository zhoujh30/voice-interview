"use client";

import { useEffect, useRef, useState } from "react";
import { GoogleGenAI, Modality, type Session } from "@google/genai";
import { INTERVIEWER_SYSTEM_INSTRUCTION } from "@/lib/persona";
import {
  PLATFORMS,
  PLATFORM_LABELS,
  DEFAULT_LANGS,
  LANGUAGES,
  type Platform,
} from "@/lib/prompts";
import { PlatformCover } from "@/components/CoverMaker";
import { postWithRetry } from "@/lib/fetchRetry";

const MODEL = "gemini-3.1-flash-live-preview";
const HISTORY_KEY = "vi-history";

type Line = { role: "you" | "ai"; text: string };
type Status = "idle" | "connecting" | "live" | "generating" | "results";
type Posts = Record<Platform, string>;
type Langs = Record<Platform, string>;
type HistoryEntry = {
  id: string;
  time: number;
  transcript: string;
  posts: Posts;
  langs: Langs;
};

function base64ToInt16(base64: string): Int16Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Int16Array(bytes.buffer);
}
function int16BufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}
function fmtTime(s: number): string {
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, "0")}`;
}
function countLabel(platform: Platform, text: string): string {
  if (platform === "twitter") return `${text.length}/280`;
  if (platform === "linkedin")
    return `${text.trim() ? text.trim().split(/\s+/).length : 0} words`;
  return `${text.length} 字`;
}
function targetHint(platform: Platform): string {
  if (platform === "twitter") return "≤ 280";
  if (platform === "linkedin") return "≈ 80–150 words";
  return "≈ 100–300 字";
}

export default function Home() {
  const [status, setStatus] = useState<Status>("idle");
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [langs, setLangs] = useState<Langs>(DEFAULT_LANGS);
  const [posts, setPosts] = useState<Posts | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState<Partial<Record<Platform, boolean>>>({});
  const [instructions, setInstructions] = useState<Partial<Record<Platform, string>>>({});
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [continuing, setContinuing] = useState(false);

  const sessionRef = useRef<Session | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nextStartRef = useRef(0);
  const sourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const transcriptRef = useRef("");

  useEffect(() => {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      if (raw) setHistory(JSON.parse(raw));
    } catch {}
  }, []);

  // Auto-save text edits / refines / lang changes to the current entry.
  useEffect(() => {
    if (status !== "results" || !currentId || !posts) return;
    setHistory((prev) => {
      const next = prev.map((h) =>
        h.id === currentId ? { ...h, posts, langs } : h,
      );
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, [posts, langs, status, currentId]);

  function persist(next: HistoryEntry[]) {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
    } catch {}
    return next;
  }

  function appendTranscript(role: "you" | "ai", text: string) {
    setLines((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.role === role)
        return [...prev.slice(0, -1), { role, text: last.text + text }];
      return [...prev, { role, text }];
    });
  }

  function playChunk(base64: string) {
    const ctx = outputCtxRef.current;
    if (!ctx) return;
    const int16 = base64ToInt16(base64);
    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) float32[i] = int16[i] / 0x8000;
    const buffer = ctx.createBuffer(1, float32.length, 24000);
    buffer.copyToChannel(float32, 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    const startAt = Math.max(ctx.currentTime, nextStartRef.current);
    source.start(startAt);
    nextStartRef.current = startAt + buffer.duration;
    sourcesRef.current.add(source);
    source.onended = () => sourcesRef.current.delete(source);
  }

  function stopPlayback() {
    for (const s of sourcesRef.current) {
      try {
        s.stop();
      } catch {}
    }
    sourcesRef.current.clear();
    nextStartRef.current = 0;
  }

  function cleanup() {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    try {
      sessionRef.current?.close();
    } catch {}
    sessionRef.current = null;
    try {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    } catch {}
    streamRef.current = null;
    try {
      inputCtxRef.current?.close();
    } catch {}
    inputCtxRef.current = null;
    stopPlayback();
    try {
      outputCtxRef.current?.close();
    } catch {}
    outputCtxRef.current = null;
  }

  // continueSession=true keeps the current entry/transcript and seeds the host
  // with the prior conversation so it picks up where you left off.
  async function start(continueSession = false) {
    setError(null);
    setLines([]);
    setElapsed(0);
    setContinuing(continueSession);
    if (!continueSession) {
      setPosts(null);
      setCurrentId(null);
      transcriptRef.current = "";
    }
    setStatus("connecting");
    try {
      const res = await fetch("/api/token", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to get token");

      const ai = new GoogleGenAI({
        apiKey: data.token,
        httpOptions: { apiVersion: "v1alpha" },
      });
      const outputCtx = new AudioContext({ sampleRate: 24000 });
      outputCtxRef.current = outputCtx;

      const session = await ai.live.connect({
        model: MODEL,
        config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          systemInstruction: INTERVIEWER_SYSTEM_INSTRUCTION,
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } },
          },
        },
        callbacks: {
          onopen: () => {
            setStatus("live");
            timerRef.current = setInterval(() => setElapsed((e) => e + 1), 1000);
          },
          onmessage: (msg) => {
            const sc = msg.serverContent;
            if (sc?.inputTranscription?.text)
              appendTranscript("you", sc.inputTranscription.text);
            if (sc?.outputTranscription?.text)
              appendTranscript("ai", sc.outputTranscription.text);
            const parts = sc?.modelTurn?.parts;
            if (parts)
              for (const p of parts)
                if (p.inlineData?.data) playChunk(p.inlineData.data);
            if (sc?.interrupted) stopPlayback();
          },
          onerror: (e) => setError(e.message || "Live API error"),
          onclose: () => {},
        },
      });
      sessionRef.current = session;

      if (continueSession && transcriptRef.current.trim()) {
        session.sendClientContent({
          turns:
            "We were already in the middle of an interview. Here is what we discussed so far:\n\n" +
            transcriptRef.current +
            "\n\nContinue naturally: welcome me back in one short sentence, then ask your next follow-up question. Do not repeat questions you already asked.",
          turnComplete: true,
        });
      } else {
        session.sendClientContent({
          turns: "Please greet me briefly and ask your first question.",
          turnComplete: true,
        });
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const inputCtx = new AudioContext({ sampleRate: 16000 });
      inputCtxRef.current = inputCtx;
      await inputCtx.audioWorklet.addModule("/pcm-recorder.worklet.js");
      const src = inputCtx.createMediaStreamSource(stream);
      const recorder = new AudioWorkletNode(inputCtx, "pcm-recorder");
      recorder.port.onmessage = (e) => {
        const base64 = int16BufferToBase64(e.data as ArrayBuffer);
        sessionRef.current?.sendRealtimeInput({
          audio: { data: base64, mimeType: "audio/pcm;rate=16000" },
        });
      };
      const mute = inputCtx.createGain();
      mute.gain.value = 0;
      src.connect(recorder);
      recorder.connect(mute);
      mute.connect(inputCtx.destination);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      cleanup();
      setStatus("idle");
    }
  }

  async function runGeneration(transcript: string, isNew: boolean) {
    setStatus("generating");
    setError(null);
    try {
      const res = await postWithRetry(
        "/api/generate",
        { transcript, languages: langs },
        (s) => setNotice(s ? `Rate-limited — auto-retrying in ${s}s…` : null),
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Generation failed");
      setPosts(data.posts);
      if (isNew) {
        const id = globalThis.crypto?.randomUUID?.() ?? String(Date.now());
        const entry: HistoryEntry = {
          id,
          time: Date.now(),
          transcript,
          posts: data.posts,
          langs,
        };
        setCurrentId(id);
        setHistory((prev) => persist([entry, ...prev].slice(0, 50)));
      } else if (currentId) {
        // Continuing / regenerating an existing draft — update its transcript too.
        setHistory((prev) =>
          persist(
            prev.map((h) =>
              h.id === currentId
                ? { ...h, transcript, posts: data.posts, langs, time: Date.now() }
                : h,
            ),
          ),
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setNotice(null);
      setStatus("results");
    }
  }

  function endAndGenerate() {
    cleanup();
    const newPart = lines
      .map((l) => `${l.role === "ai" ? "Host" : "Me"}: ${l.text}`)
      .join("\n");
    const wasContinuing = continuing;
    const full =
      wasContinuing && transcriptRef.current.trim()
        ? `${transcriptRef.current}\n${newPart}`
        : newPart;
    transcriptRef.current = full;
    setContinuing(false);
    if (!full.trim()) {
      setError("No conversation was captured — try talking a bit first.");
      setStatus("results");
      return;
    }
    runGeneration(full, !(wasContinuing && currentId));
  }

  async function applyChange(platform: Platform) {
    const instruction = instructions[platform]?.trim();
    if (!instruction || !posts) return;
    setBusy((b) => ({ ...b, [platform]: true }));
    setError(null);
    try {
      const res = await postWithRetry(
        "/api/refine",
        {
          platform,
          language: langs[platform],
          text: posts[platform],
          instruction,
        },
        (s) => setNotice(s ? `Rate-limited — auto-retrying in ${s}s…` : null),
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Refine failed");
      setPosts((p) => (p ? { ...p, [platform]: data.text } : p));
      setInstructions((m) => ({ ...m, [platform]: "" }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setNotice(null);
      setBusy((b) => ({ ...b, [platform]: false }));
    }
  }

  async function refineWithLang(platform: Platform, lang: string) {
    if (!transcriptRef.current) return;
    setBusy((b) => ({ ...b, [platform]: true }));
    try {
      const res = await postWithRetry(
        "/api/refine",
        { platform, language: lang, transcript: transcriptRef.current },
        (s) => setNotice(s ? `Rate-limited — auto-retrying in ${s}s…` : null),
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Refine failed");
      setPosts((p) => (p ? { ...p, [platform]: data.text } : p));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setNotice(null);
      setBusy((b) => ({ ...b, [platform]: false }));
    }
  }

  function changeLang(platform: Platform, lang: string) {
    setLangs((l) => ({ ...l, [platform]: lang }));
    refineWithLang(platform, lang);
  }

  function reset() {
    cleanup();
    setLines([]);
    setPosts(null);
    setCurrentId(null);
    setError(null);
    setElapsed(0);
    setContinuing(false);
    setLangs(DEFAULT_LANGS);
    setStatus("idle");
  }

  function loadEntry(entry: HistoryEntry) {
    cleanup();
    setPosts(entry.posts);
    setLangs(entry.langs);
    transcriptRef.current = entry.transcript;
    setCurrentId(entry.id);
    setLines([]);
    setError(null);
    setStatus("results");
  }

  function deleteEntry(id: string) {
    setHistory((prev) => persist(prev.filter((h) => h.id !== id)));
    if (id === currentId) setCurrentId(null);
  }

  async function copy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500);
    } catch {}
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-6 py-12">
      <header className="mb-10">
        <p className="font-serif text-sm italic text-accent">voice interview</p>
        <h1 className="mt-1 font-serif text-4xl leading-tight tracking-tight">
          Talk it out.
          <br />
          Get posts that sound like you.
        </h1>
        <p className="mt-3 max-w-md text-sm text-muted">
          A warm AI host asks you good questions for a few minutes, then turns
          your words into posts for 小红书, X, and LinkedIn. Come back anytime to
          keep talking or keep editing.
        </p>
      </header>

      {error && (
        <div className="mb-6 rounded-xl border border-accent/30 bg-accent-soft px-4 py-3 text-sm text-accent">
          {error}
        </div>
      )}

      {notice && (
        <div className="mb-6 flex items-center gap-2 rounded-xl border border-border bg-surface px-4 py-3 text-sm text-muted">
          <span className="h-3 w-3 animate-spin rounded-full border-2 border-border border-t-accent" />
          {notice}
        </div>
      )}

      {status === "idle" && (
        <div className="flex flex-col items-start gap-5 rounded-2xl border border-border bg-surface p-8">
          <button
            onClick={() => start(false)}
            className="rounded-full bg-accent px-7 py-3 font-medium text-white transition hover:opacity-90"
          >
            Start talking
          </button>
          <p className="text-xs text-muted">
            Use Chrome with headphones. Answer naturally, in any language. Output
            language is per-platform (小红书→中文, the rest→English) and adjustable.
          </p>
        </div>
      )}

      {(status === "connecting" || status === "live") && (
        <div className="flex flex-col gap-6">
          <div className="flex items-center justify-between rounded-2xl border border-border bg-surface px-6 py-4">
            <div className="flex items-center gap-3">
              <span className="relative flex h-3 w-3">
                {status === "live" && (
                  <span
                    className="absolute inline-flex h-full w-full rounded-full bg-accent"
                    style={{ animation: "pulse-ring 1.5s ease-out infinite" }}
                  />
                )}
                <span className="relative inline-flex h-3 w-3 rounded-full bg-accent" />
              </span>
              <span className="text-sm text-muted">
                {status === "connecting" ? "Connecting…" : "Live"}
                {continuing && " · continuing"}
              </span>
            </div>
            <span className="font-mono text-sm text-muted">{fmtTime(elapsed)}</span>
          </div>

          <div className="flex min-h-[200px] flex-col gap-4 rounded-2xl border border-border bg-surface p-6">
            {lines.length === 0 && (
              <p className="text-sm text-muted">
                {continuing
                  ? "The host is picking up where you left off…"
                  : "The host is about to speak…"}
              </p>
            )}
            {lines.map((l, i) => (
              <div key={i} className="text-[15px] leading-relaxed">
                <span className="mr-2 font-serif text-xs uppercase tracking-wide text-accent">
                  {l.role === "ai" ? "Host" : "You"}
                </span>
                <span className={l.role === "ai" ? "" : "text-muted"}>
                  {l.text}
                </span>
              </div>
            ))}
          </div>

          <button
            onClick={endAndGenerate}
            disabled={status === "connecting"}
            className="self-start rounded-full bg-accent px-6 py-3 font-medium text-white transition hover:opacity-90 disabled:opacity-40"
          >
            End &amp; write my posts
          </button>
        </div>
      )}

      {status === "generating" && (
        <div className="flex flex-col items-center gap-4 rounded-2xl border border-border bg-surface p-12 text-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-border border-t-accent" />
          <p className="font-serif text-lg">Writing your posts…</p>
        </div>
      )}

      {status === "results" && (
        <div className="flex flex-col gap-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="font-serif text-2xl">Your posts</h2>
            <div className="flex items-center gap-2">
              {transcriptRef.current && (
                <>
                  <button
                    onClick={() => start(true)}
                    className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-white transition hover:opacity-90"
                  >
                    Continue talking
                  </button>
                  <button
                    onClick={() => runGeneration(transcriptRef.current, false)}
                    className="rounded-full border border-border bg-surface px-4 py-2 text-sm transition hover:border-accent"
                  >
                    Regenerate all
                  </button>
                </>
              )}
              <button
                onClick={reset}
                className="rounded-full border border-border bg-surface px-4 py-2 text-sm transition hover:border-accent"
              >
                New
              </button>
            </div>
          </div>

          {posts &&
            PLATFORMS.map((p) => (
              <PostCard
                key={p}
                platform={p}
                label={PLATFORM_LABELS[p]}
                text={posts[p]}
                language={langs[p]}
                busy={!!busy[p]}
                instruction={instructions[p] ?? ""}
                copied={copied === p}
                onEdit={(v) => setPosts((cur) => (cur ? { ...cur, [p]: v } : cur))}
                onLang={(lang) => changeLang(p, lang)}
                onInstruction={(v) =>
                  setInstructions((m) => ({ ...m, [p]: v }))
                }
                onApply={() => applyChange(p)}
                onCopy={() => copy(posts[p], p)}
              />
            ))}
        </div>
      )}

      {history.length > 0 && status !== "live" && status !== "connecting" && (
        <section className="mt-12 border-t border-border pt-6">
          <h3 className="mb-3 font-serif text-sm uppercase tracking-wide text-muted">
            History — pick one to keep talking or editing
          </h3>
          <ul className="flex flex-col gap-2">
            {history.map((h) => (
              <li
                key={h.id}
                className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-2 text-sm ${
                  h.id === currentId
                    ? "border-accent bg-accent-soft"
                    : "border-border bg-surface"
                }`}
              >
                <button
                  onClick={() => loadEntry(h)}
                  className="flex-1 truncate text-left hover:text-accent"
                  title={h.posts.xiaohongshu}
                >
                  <span className="text-muted">
                    {new Date(h.time).toLocaleString()}
                  </span>
                  <span className="ml-3 text-foreground">
                    {h.posts.xiaohongshu.slice(0, 40)}…
                  </span>
                </button>
                <button
                  onClick={() => deleteEntry(h.id)}
                  className="text-xs text-muted hover:text-accent"
                >
                  delete
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

function PostCard({
  platform,
  label,
  text,
  language,
  busy,
  instruction,
  copied,
  onEdit,
  onLang,
  onInstruction,
  onApply,
  onCopy,
}: {
  platform: Platform;
  label: string;
  text: string;
  language: string;
  busy: boolean;
  instruction: string;
  copied: boolean;
  onEdit: (v: string) => void;
  onLang: (v: string) => void;
  onInstruction: (v: string) => void;
  onApply: () => void;
  onCopy: () => void;
}) {
  const [showCover, setShowCover] = useState(false);
  const over = platform === "twitter" && text.length > 280;
  return (
    <div className="rounded-2xl border border-border bg-surface p-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="font-serif text-sm uppercase tracking-wide text-accent">
          {label}
        </span>
        <div className="flex items-center gap-2">
          <span
            className={`font-mono text-xs ${over ? "text-accent" : "text-muted"}`}
            title={`target ${targetHint(platform)}`}
          >
            {countLabel(platform, text)}
          </span>
          <select
            value={language}
            onChange={(e) => onLang(e.target.value)}
            disabled={busy}
            className="rounded-full border border-border bg-background px-2 py-1 text-xs"
          >
            {LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
          <button
            onClick={onCopy}
            className="rounded-full border border-border px-3 py-1 text-xs transition hover:border-accent"
          >
            {copied ? "Copied ✓" : "Copy"}
          </button>
        </div>
      </div>

      <textarea
        value={text}
        onChange={(e) => onEdit(e.target.value)}
        disabled={busy}
        rows={Math.min(14, Math.max(4, Math.ceil(text.length / 42)))}
        className="w-full resize-y rounded-xl border border-border bg-background p-3 text-[15px] leading-relaxed outline-none focus:border-accent disabled:opacity-50"
      />

      <div className="mt-3 flex items-center gap-2">
        <input
          value={instruction}
          onChange={(e) => onInstruction(e.target.value)}
          placeholder="Tell it what to change, then Enter…"
          disabled={busy}
          onKeyDown={(e) => {
            if (e.key === "Enter" && instruction.trim()) onApply();
          }}
          className="min-w-[180px] flex-1 rounded-full border border-border bg-background px-4 py-2 text-sm outline-none focus:border-accent"
        />
        <button
          onClick={onApply}
          disabled={busy || !instruction.trim()}
          className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-white transition hover:opacity-90 disabled:opacity-40"
        >
          Apply
        </button>
        {busy && (
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-border border-t-accent" />
        )}
      </div>

      <button
        onClick={() => setShowCover((v) => !v)}
        className="mt-3 text-xs text-muted transition hover:text-accent"
      >
        {showCover ? "▾ Cover image" : "▸ Cover image / 封面图"}
      </button>
      {showCover && (
        <PlatformCover platform={platform} language={language} text={text} />
      )}
    </div>
  );
}
