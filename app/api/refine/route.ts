import { GoogleGenAI } from "@google/genai";
import { NextResponse } from "next/server";
import {
  PLATFORM_LABELS,
  PLATFORM_SPECS,
  STYLE_RULES,
  type Platform,
} from "@/lib/prompts";

// Single-post operations:
//  - text + instruction  -> apply the requested change
//  - text, no instruction -> lightly re-polish the user's edits
//  - no text, transcript  -> (re)generate this one post in the chosen language
export async function POST(request: Request) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "Missing GEMINI_API_KEY" }, { status: 500 });
  }

  const body = (await request.json()) as {
    platform?: Platform;
    language?: string;
    text?: string;
    instruction?: string;
    transcript?: string;
  };

  const platform = body.platform;
  if (!platform || !PLATFORM_LABELS[platform]) {
    return NextResponse.json({ error: "Unknown platform" }, { status: 400 });
  }
  const language = body.language || "中文";
  const spec = PLATFORM_SPECS[platform];
  const label = PLATFORM_LABELS[platform];

  let task: string;
  if (body.text && body.instruction) {
    task = `Here is the current ${label} post:
"""
${body.text}
"""
The user wants this change: ${body.instruction}
Apply it and return the full updated post.`;
  } else if (body.text) {
    task = `The user lightly edited this ${label} post. Re-polish it for flow and clarity while preserving their wording, meaning, and intent — do NOT rewrite it wholesale:
"""
${body.text}
"""`;
  } else if (body.transcript && body.transcript.trim()) {
    task = `Write a single ${label} post based on this interview transcript (the person's ideas are in lines starting with "Me:"):
${body.transcript}`;
  } else {
    return NextResponse.json({ error: "Nothing to refine" }, { status: 400 });
  }

  const prompt = `You are writing/refining ONE ${label} post. Write it in: ${language}.
${spec}

${STYLE_RULES}

${task}

Return ONLY the post text — no preamble, no quotes, no explanation.`;

  const ai = new GoogleGenAI({ apiKey });

  try {
    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: prompt,
    });
    const text = response.text?.trim();
    if (!text) {
      return NextResponse.json({ error: "No content generated" }, { status: 502 });
    }
    return NextResponse.json({ text });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Refine failed";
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
