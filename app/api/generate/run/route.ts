import { requireClient } from "@/lib/auth";
import { json, sameOrigin, safe } from "@/lib/http";

const IMAGE_MODELS = new Set(["Imagen 4", "Nano Banana 2", "GPT Image"]);

const IMAGE_MODEL_MAP: Record<string, string> = {
  "Imagen 4": "imagen-3.0-generate-002",
  "Nano Banana 2": "imagen-3.0-fast-generate-001",
  "GPT Image": "imagen-3.0-generate-002",
};

async function POST_(req: Request) {
  const bad = sameOrigin(req);
  if (bad) return bad;

  const u = await requireClient();
  if (!u) return json({ error: "Please sign in again", code: "AUTH" }, 401);

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return json(
      { error: "GEMINI_API_KEY is missing in Vercel environment variables." },
      500
    );
  }

  const b = await req.json().catch(() => ({}));
  const prompt = typeof b.prompt === "string" ? b.prompt.trim() : "";
  if (!prompt) return json({ error: "Prompt is required" }, 400);

  const uiModel = typeof b.model === "string" ? b.model : "OmniFlash Fast";
  const aspectRatio = b.aspect === "9:16" ? "9:16" : "16:9";

  try {
    // 1) Image Generation (Imagen 3 via :predict)
    if (IMAGE_MODELS.has(uiModel)) {
      const imageModel = IMAGE_MODEL_MAP[uiModel] || "imagen-3.0-generate-002";
      const imgRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${imageModel}:predict`,
        {
          method: "POST",
          headers: {
            "x-goog-api-key": apiKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            instances: [{ prompt }],
            parameters: {
              sampleCount: 1,
              aspectRatio,
            },
          }),
        }
      );

      const imgData = await imgRes.json().catch(() => ({}));
      if (!imgRes.ok) {
        return json(
          {
            error:
              imgData?.error?.message ||
              `Gemini image API error (${imgRes.status})`,
          },
          imgRes.status >= 400 && imgRes.status < 600 ? imgRes.status : 502
        );
      }

      const b64 = imgData?.predictions?.[0]?.bytesBase64Encoded;
      const mimeType = imgData?.predictions?.[0]?.mimeType || "image/png";
      if (!b64) {
        return json({ error: "Image completed but data was not found." }, 502);
      }

      return json({ ok: true, url: `data:${mimeType};base64,${b64}` });
    }

    // 2) Video Generation (Gemini Omni 1.2 Flash via Interactions API)
    const videoRes = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/interactions",
      {
        method: "POST",
        headers: {
          "x-goog-api-key": apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "gemini-omni-1.2-flash",
          input: prompt,
          response_format: {
            type: "video",
            aspect_ratio: aspectRatio,
          },
        }),
      }
    );

    const videoData = await videoRes.json().catch(() => ({}));
    if (!videoRes.ok) {
      return json(
        {
          error:
            videoData?.error?.message ||
            `Gemini video API error (${videoRes.status})`,
        },
        videoRes.status >= 400 && videoRes.status < 600 ? videoRes.status : 502
      );
    }

    // Extract video data or URI from the Interactions API response
    const modelStep = Array.isArray(videoData?.steps)
      ? videoData.steps.find((s: any) => s?.type === "model_output")
      : null;

    const videoItem = Array.isArray(modelStep?.content)
      ? modelStep.content.find((c: any) => c?.type === "video")
      : Array.isArray(videoData?.outputs)
        ? videoData.outputs.find((o: any) => o?.type === "video")
        : null;

    if (videoItem?.data) {
      const mime = videoItem?.mime_type || "video/mp4";
      return json({ ok: true, url: `data:${mime};base64,${videoItem.data}` });
    }

    if (videoItem?.uri) {
      return json({ ok: true, url: videoItem.uri });
    }

    return json({ error: "Video completed but output was not found." }, 502);
  } catch (err: any) {
    return json(
      { error: err?.message || "Unexpected server error while calling Gemini API." },
      500
    );
  }
}

export const POST = safe(POST_);
export const dynamic = "force-dynamic";
export const maxDuration = 300;
