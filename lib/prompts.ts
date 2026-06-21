export type Platform = "xiaohongshu" | "twitter" | "linkedin";

export const PLATFORMS: Platform[] = ["xiaohongshu", "twitter", "linkedin"];

export const PLATFORM_LABELS: Record<Platform, string> = {
  xiaohongshu: "小红书",
  twitter: "X / Twitter",
  linkedin: "LinkedIn",
};

// Per-platform default output language: 小红书 in Chinese, the rest in English.
export const DEFAULT_LANGS: Record<Platform, string> = {
  xiaohongshu: "中文",
  twitter: "English",
  linkedin: "English",
};

export const LANGUAGES = ["中文", "English", "日本語", "Español", "Français"];

export const PLATFORM_SPECS: Record<Platform, string> = {
  xiaohongshu:
    "小红书 post: warm and personal, a hooky first line, short line-broken paragraphs, tasteful emoji ok, end with 2–4 relevant hashtags. Around 150–300 characters.",
  twitter:
    "X/Twitter post: ONE post, under 280 characters, a strong hook plus the single sharpest insight. No hashtag spam.",
  linkedin:
    "LinkedIn post: professional but human, 3–6 short paragraphs, lead with a hook, share the insight plus a brief reflection. Around 80–150 words.",
};

export const STYLE_RULES = `Style (this is the most important part):
- Clear, concise, logically structured — easy to follow, every line earns its place, no rambling.
- But do NOT sound polished or perfect like AI. Write like a sharp person typing quickly: natural rhythm, some short punchy lines, a little texture and rough edges. Avoid neat symmetry, exhaustive "on one hand / on the other hand" balance, and tidy bow-on-top endings.
- First person; a specific, real human voice.
- NO generic AI tells: "In today's fast-paced world", "Let's dive in", "game-changer", "unlock", "delve", "It's not just X, it's Y", over-using em-dashes, or ending every post with a rhetorical question.
- Concrete over abstract. Do not invent facts not implied by the transcript.`;
