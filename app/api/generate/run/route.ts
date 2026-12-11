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

  const flowCookie = process.env.GOOGLE_FLOW_COOKIE?.trim();
  if (!flowCookie) {
    return json(
      { error: "GOOGLE_FLOW_COOKIE is missing in Vercel environment variables." },
      500
    );
  }

  const b = await req.json().catch(() => ({}));
  const prompt = typeof b.prompt === "string" ? b.prompt.trim() : "";
  if (!prompt) return json({ error: "Prompt is required" }, 400);

  const uiModel = typeof b.model === "string" ? b.model : "OmniFlash Fast";
  const apiModel = MODEL_MAP[uiModel] || "veo-2.0-generate-001";
  const aspectRatio = typeof b.aspect === "string" ? b.aspect : "16:9";

  try {
    const sessionRes = await fetch("https://labs.google/fx/api/auth/session", {
      method: "GET",
      headers: {
        Cookie: flowCookie,
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      },
    });

    const sessionData = await sessionRes.json().catch(() => ({}));
    const accessToken = sessionData?.access_token;

    if (!sessionRes.ok || !accessToken) {
      return json(
        {
          error:
            "Google Flow cookie expired or invalid. Please update GOOGLE_FLOW_COOKIE in Vercel.",
        },
        401
      );
    }

    const flowEndpoint =
      "https://aisandbox-pa.googleapis.com/v1/video:batchAsyncGenerateVideoText";

    const genRes = await fetch(flowEndpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        Origin: "https://labs.google",
        Referer: "https://labs.google/",
      },
      body: JSON.stringify({
        clientContext: {
          tool: "PINHOLE",
        },
        requests: [
          {
            aspectRatio:
              aspectRatio === "9:16"
                ? "VIDEO_ASPECT_RATIO_PORTRAIT"
                : "VIDEO_ASPECT_RATIO_LANDSCAPE",
            textInput: {
              prompt,
            },
            videoModelKey: apiModel,
          },
        ],
      }),
    });

    const genData = await genRes.json().catch(() => ({}));
    if (!genRes.ok) {
      return json(
        {
          error:
            genData?.error?.message ||
            "Google Flow request failed. Check network payload structure.",
        },
        502
      );
    }

    const operationName = genData?.operations?.[0]?.operation?.name;
    const sceneId = genData?.operations?.[0]?.sceneId;

    if (!operationName) {
      return json({ error: "No operation ID returned from Google Flow." }, 502);
    }

    for (let i = 0; i < 55; i++) {
      await new Promise((r) => setTimeout(r, 5000));

      const statusRes = await fetch(
        "https://aisandbox-pa.googleapis.com/v1/video:batchCheckAsyncVideoGenerationStatus",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
            Origin: "https://labs.google",
            Referer: "https://labs.google/",
          },
          body: JSON.stringify({
            operations: [
              {
                operation: { name: operationName },
                sceneId,
              },
            ],
          }),
        }
      );

      const statusData = await statusRes.json().catch(() => ({}));
      const opResult = statusData?.operations?.[0];

      if (opResult?.status === "MEDIA_GENERATION_STATUS_FAILED") {
        return json({ error: "Google Flow video generation failed." }, 502);
      }

      if (opResult?.status === "MEDIA_GENERATION_STATUS_SUCCESSFUL") {
        const videoUrl =
          opResult?.operation?.metadata?.video?.fifeUrl ||
          opResult?.operation?.metadata?.video?.uri;

        if (!videoUrl) {
          return json({ error: "Video completed but URL not found." }, 502);
        }

        return json({ ok: true, url: videoUrl });
      }
    }

    return json({ error: "Video generation timed out. Please try again." }, 504);
  } catch (err: any) {
    return json(
      { error: err?.message || "Unexpected server error while using Google Flow cookie." },
      500
    );
  }
}

export const POST = safe(POST_);
export const dynamic = "force-dynamic";
export const maxDuration = 300;
