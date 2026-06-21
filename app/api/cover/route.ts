import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import { NextResponse } from "next/server";
import { PLATFORM_LABELS, type Platform } from "@/lib/prompts";

// Condenses a post into ONE punchy cover headline, in the platform's language.
// Plain text (no JSON schema) + title-only keeps this fast.
export async function POST(request: Request) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "Missing GEMINI_API_KEY" }, { status: 500 });
  }

  const { platform, language, text } = (await request.json()) as {
    platform?: Platform;
    language?: string;
    text?: string;
  };

  if (!platform || !PLATFORM_LABELS[platform]) {
    return NextResponse.json({ error: "Unknown platform" }, { status: 400 });
  }
  if (!text || !text.trim()) {
    return NextResponse.json({ error: "Empty post" }, { status: 400 });
  }

  const lang = language || "中文";
  const ai = new GoogleGenAI({ apiKey });

  const prompt = `Write ONE punchy cover headline for a shareable image, based on this ${PLATFORM_LABELS[platform]} post.

Language: ${lang}.
Very short — about 8–16 Chinese characters, or 6–11 English words. Capture the single most compelling hook. Clear and human, not AI-perfect.
Return ONLY the headline: no hashtags, no emoji, no quotes, no explanation.

Post:
${text}`;

  try {
    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: prompt,
      // Trivial task — minimize "thinking" to keep it fast.
      config: { thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } },
    });
    const title = (response.text || "")
      .trim()
      .replace(/^["“「『]|["”」』]$/g, "")
      .trim();
    if (!title) {
      return NextResponse.json({ error: "No content generated" }, { status: 502 });
    }
    return NextResponse.json({ title });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Cover failed";
    const rateLimited = msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED");
    const m = msg.match(/"retryDelay":"(\d+(?:\.\d+)?)s"/);
    return NextResponse.json(
      {
        error: rateLimited
          ? "Gemini rate limit hit (free tier). Wait ~30s and try again."
          : msg,
        retryAfter: rateLimited ? (m ? Math.ceil(Number(m[1])) : 20) : undefined,
      },
      { status: rateLimited ? 429 : 502 },
    );
  }
}
