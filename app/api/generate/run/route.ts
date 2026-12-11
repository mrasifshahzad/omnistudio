import { requireClient } from "@/lib/auth";
import { json, sameOrigin, safe } from "@/lib/http";

const MODEL_MAP: Record<string, string> = {
  "OmniFlash Fast": "veo-2.0-generate-001",
  "Veo 3.1": "veo-3.0-generate-preview",
  "Veo 3.1 Fast": "veo-3.0-fast-generate-preview",
  "Veo 3": "veo-3.0-generate-preview",
  "Imagen 4": "imagen-3.0-generate-002",
  "Nano Banana 2": "imagen-3.0-fast-generate-001",
  "GPT Image": "imagen-3.0-generate-002",
};

async function POST_(req: Request) {
  const bad = sameOrigin(req);
  if (bad) return bad;

  const u = await requireClient();
  if (!u) return json({ error: "Please sign in again", code: "AUTH" }, 401);

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return json({ error: "GEMINI_API_KEY is missing in Vercel environment variables." }, 500);
  }

  const b = await req.json().catch(() => ({}));
  const prompt = typeof b.prompt === "string" ? b.prompt.trim() : "";
  if (!prompt) return json({ error: "Prompt is required" }, 400);

  const uiModel = typeof b.model === "string" ? b.model : "OmniFlash Fast";
  const apiModel = MODEL_MAP[uiModel] || "veo-2.0-generate-001";
  const aspectRatio = typeof b.aspect === "string" ? b.aspect : "16:9";
  const isImage = apiModel.startsWith("imagen-");

  // 1) Image Generation (Imagen)
  if (isImage) {
    const imgRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${apiModel}:predict?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instances: [{ prompt }],
          parameters: { sampleCount: 1, aspectRatio },
        }),
      }
    );
    const imgData = await imgRes.json().catch(() => ({}));
    if (!imgRes.ok) {
      return json({ error: imgData?.error?.message || "Image generation failed" }, 502);
    }
    const b64 = imgData?.predictions?.[0]?.bytesBase64Encoded;
    const mime = imgData?.predictions?.[0]?.mimeType || "image/png";
    if (!b64) return json({ error: "No image returned by API" }, 502);

    return json({ ok: true, url: `data:${mime};base64,${b64}` });
  }

  // 2) Video Generation (Veo via Gemini API)
  const startRes = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${apiModel}:predictLongRunning?key=${apiKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        instances: [{ prompt }],
        parameters: { aspectRatio },
      }),
    }
  );

  const op = await startRes.json().catch(() => ({}));
  if (!startRes.ok || !op.name) {
    return json({ error: op?.error?.message || "Failed to start video generation" }, 502);
  }

  // Poll operation until video is ready (up to ~4.5 minutes)
  for (let i = 0; i < 55; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    const pollRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/${op.name}?key=${apiKey}`
    );
    const pollData = await pollRes.json().catch(() => ({}));

    if (pollData.error) {
      return json({ error: pollData.error.message || "Video generation error" }, 502);
    }

    if (pollData.done) {
      const rawUri =
        pollData?.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri ||
        pollData?.response?.generatedVideos?.[0]?.video?.uri;

      if (!rawUri) {
        return json({ error: "Video finished but no file URI was returned." }, 502);
      }

      // Attach API key so browser can stream and download the MP4 directly
      const sep = rawUri.includes("?") ? "&" : "?";
      const downloadUrl = `${rawUri}${sep}key=${apiKey}`;

      return json({ ok: true, url: downloadUrl });
    }
  }

  return json({ error: "Video generation timed out. Please try again." }, 504);
}

export const POST = safe(POST_);
export const dynamic = "force-dynamic";
export const maxDuration = 300;
