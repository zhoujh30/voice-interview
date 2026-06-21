import { GoogleGenAI, Type } from "@google/genai";
import { NextResponse } from "next/server";
import {
  DEFAULT_LANGS,
  PLATFORM_SPECS,
  STYLE_RULES,
  type Platform,
} from "@/lib/prompts";

// Generates all three posts at once (one API call) from the interview transcript,
// each in its own per-platform language.
export async function POST(request: Request) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "Missing GEMINI_API_KEY" }, { status: 500 });
  }

  const body = (await request.json()) as {
    transcript?: string;
    languages?: Record<Platform, string>;
  };
  const transcript = body.transcript;
  const langs = { ...DEFAULT_LANGS, ...(body.languages || {}) };

  if (!transcript || !transcript.trim()) {
    return NextResponse.json({ error: "Empty transcript" }, { status: 400 });
  }

  const ai = new GoogleGenAI({ apiKey });

  const prompt = `Based on the spoken interview transcript below, write 3 social posts. The person's authentic ideas and phrasing live in their answers (lines starting with "Me:").

Write EACH post in its own language:
- 小红书 — in ${langs.xiaohongshu}. ${PLATFORM_SPECS.xiaohongshu}
- X/Twitter — in ${langs.twitter}. ${PLATFORM_SPECS.twitter}
- LinkedIn — in ${langs.linkedin}. ${PLATFORM_SPECS.linkedin}

${STYLE_RULES}

Transcript:
${transcript}`;

  try {
    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            xiaohongshu: { type: Type.STRING },
            twitter: { type: Type.STRING },
            linkedin: { type: Type.STRING },
          },
          required: ["xiaohongshu", "twitter", "linkedin"],
          propertyOrdering: ["xiaohongshu", "twitter", "linkedin"],
        },
      },
    });

    const text = response.text;
    if (!text) {
      return NextResponse.json({ error: "No content generated" }, { status: 502 });
    }
    return NextResponse.json({ posts: JSON.parse(text) });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Generation failed";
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
