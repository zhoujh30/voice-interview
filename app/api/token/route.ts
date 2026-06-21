import { GoogleGenAI } from "@google/genai";
import { NextResponse } from "next/server";

// Mints a short-lived ephemeral token so the browser can connect to the Gemini
// Live API directly over WebSocket WITHOUT ever seeing the real API key.
// The real key lives only here, server-side, in process.env.GEMINI_API_KEY.
export async function POST() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "Missing GEMINI_API_KEY. Put it in .env.local" },
      { status: 500 },
    );
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { apiVersion: "v1alpha" },
  });

  const now = Date.now();
  const token = await ai.authTokens.create({
    config: {
      uses: 1, // one Live session per token
      expireTime: new Date(now + 30 * 60 * 1000).toISOString(), // 30 min to use
      newSessionExpireTime: new Date(now + 60 * 1000).toISOString(), // 1 min to start
      httpOptions: { apiVersion: "v1alpha" },
    },
  });

  return NextResponse.json({ token: token.name });
}
