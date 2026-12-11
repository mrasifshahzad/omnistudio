import { requireClient } from "@/lib/auth";
import { json, sameOrigin, safe } from "@/lib/http";

const MODEL_MAP: Record<string, string> = {
  "Imagen 4": "google/gemini-2.5-flash-image-preview",
  "Nano Banana 2": "google/gemini-2.5-flash-image-preview",
  "GPT Image": "openai/gpt-5-image-mini",
};

async function POST_(req: Request) {
  const bad = sameOrigin(req);
  if (bad) return bad;

  const u = await requireClient();
  if (!u) return json({ error: "Please sign in again", code: "AUTH" }, 401);

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return json({ error: "GEMINI_API_KEY (OpenRouter Key) is missing in Vercel environment variables." }, 500);
  }

  const b = await req.json().catch(() => ({}));
  const prompt = typeof b.prompt === "string" ? b.prompt.trim() : "";
  if (!prompt) return json({ error: "Prompt is required" }, 400);

  const uiModel = typeof b.model === "string" ? b.model : "Imagen 4";
  const apiModel = MODEL_MAP[uiModel];

  if (!apiModel) {
    return json(
      {
        error: `Model "${uiModel}" is not supported via OpenRouter (OpenRouter does not support Veo video generation). Please select an image model or use a Google AI Studio key.`,
      },
      400
    );
  }

  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": req.headers.get("origin") || "https://omnistudio.vercel.app",
      "X-Title": "OmniStudio",
    },
    body: JSON.stringify({
      model: apiModel,
      modalities: ["image", "text"],
      messages: [
        {
          role: "user",
          content: prompt,
        },
      ],
    }),
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    return json(
      { error: data?.error?.message || "OpenRouter generation failed" },
      502
    );
  }

  const message = data?.choices?.[0]?.message;
  const imageUrl =
    message?.images?.[0]?.image_url?.url ||
    message?.images?.[0]?.url;

  if (!imageUrl) {
    return json({ error: "No image was returned by OpenRouter." }, 502);
  }

  return json({ ok: true, url: imageUrl });
}

export const POST = safe(POST_);
export const dynamic = "force-dynamic";
export const maxDuration = 300;
