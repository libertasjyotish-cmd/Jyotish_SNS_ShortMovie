import { GoogleAuth } from "google-auth-library";
import { optionalEnv, requireEnv } from "@/lib/env";
import { getGoogleCredentials } from "@/lib/google-credentials";
import { NarrationVoice } from "@/lib/reuse-cycle";
import { GeneratedScript } from "./gemini";
import { Language, Pattern } from "./sheets";

export interface RendererRequest {
  taskId: string;
  language: Language;
  pattern: Pattern;
  script: GeneratedScript;
  backgroundUrl: string;
  note?: string;
  /** Dated week a sign reading covers, drawn above the hook; omitted for evergreen themes. */
  period?: string;
  /** Text palette: `dark` over footage, `light` over pale illustrated backgrounds. */
  theme?: "dark" | "light";
  /** Duration window the renderer fits the speaking rate to. */
  target: { min: number; max: number };
  /** Speaker a repeated script is read by; omitted while a script is on its first run. */
  voice?: NarrationVoice;
  /** When set, the renderer answers immediately and posts the result here when done. */
  callbackUrl?: string;
}

export interface RendererResult {
  url: string;
  duration: number;
  segments: string[];
}

export interface CoverRequest {
  taskId: string;
  language: Language;
  /** Background asset of the video, whose first frame becomes the backdrop. */
  backgroundUrl: string;
  sign: string;
  /** Zodiac the sign belongs to, drawn under it. */
  note: string;
  /** Week a sign reading covers, or the series name of an evergreen video. */
  period: string;
  theme?: "dark" | "light";
}

/** Both shapes of the same cover: 9:16 for Instagram and Facebook, 16:9 for YouTube. */
export interface CoverResult {
  url: string;
  wide_url: string;
}

/** Cloud Run keeps the whole render synchronous; a 30s clip takes ~2.5 minutes. */
const RENDER_TIMEOUT_MS = 280_000;
/**
 * The renderer runs the render inside the request so Cloud Run's `--concurrency 1` keeps one
 * render per instance, so handing a render over means opening the request and hanging up on it.
 */
const HANDOVER_MS = 10_000;
/**
 * A cover only downloads the background asset and draws one frame, but a cold instance that has
 * to pull the image first has taken minutes. Posting cannot wait that long, so it keeps this
 * limit and goes out coverless; the run that draws the cover after the render passes its own.
 */
const COVER_TIMEOUT_MS = 60_000;
/**
 * Covers are drawn on their own Cloud Run service (same image as the renderer): the Monday batch
 * fills every renderer instance and a cover queued behind it was refused with 429.
 */
const COVER_SERVICE_URL =
  "https://jyotish-cover-36815266278.asia-northeast1.run.app";
/** Budget of the cover drawn right after the render, which nothing is waiting on. */
export const COVER_AHEAD_TIMEOUT_MS = 240_000;

/**
 * Cloud Run answers 429 without running anything when every instance is busy rendering (the
 * Monday batch fills all of them), so such a cover was never tried and is not a failed attempt.
 */
export class RendererBusyError extends Error {}

export function isRendererConfigured(): boolean {
  return Boolean(optionalEnv("RENDERER_URL"));
}

/**
 * Renders through the self-hosted ffmpeg service on Cloud Run.
 *
 * Cloud Run's IAM check owns the `Authorization` header, so the application's own
 * shared secret travels in `X-Cron-Secret`.
 */
export class RendererService {
  private readonly baseUrl: string;
  private readonly coverUrl: string;
  private readonly auth: GoogleAuth;

  constructor() {
    this.baseUrl = requireEnv("RENDERER_URL").replace(/\/$/, "");
    this.coverUrl = (
      optionalEnv("COVER_RENDERER_URL") ?? COVER_SERVICE_URL
    ).replace(/\/$/, "");
    const { client_email, private_key } = getGoogleCredentials();
    this.auth = new GoogleAuth({ credentials: { client_email, private_key } });
  }

  private async identityToken(audience = this.baseUrl): Promise<string> {
    const client = await this.auth.getIdTokenClient(audience);
    const headers = await client.getRequestHeaders();
    const header = headers.get("authorization");
    if (!header) {
      throw new Error("Cloud Run identity token could not be issued");
    }
    return header.replace(/^Bearer /, "");
  }

  /** Hands the render over and hangs up; the result arrives at the callback URL. */
  async start(
    request: RendererRequest & { callbackUrl: string },
  ): Promise<void> {
    try {
      await this.post(request, HANDOVER_MS);
    } catch (error) {
      // Hanging up is the expected path: the render outlives this request by minutes.
      if (error instanceof Error && error.name === "AbortError") return;
      throw error;
    }
  }

  /** Builds the still every platform lists the video with and returns both of its shapes. */
  async cover(
    request: CoverRequest,
    timeoutMs = COVER_TIMEOUT_MS,
  ): Promise<CoverResult> {
    try {
      return await this.coverAt(this.coverUrl, request, timeoutMs);
    } catch (error) {
      if (
        this.coverUrl === this.baseUrl ||
        (error instanceof Error && error.name === "TimeoutError")
      ) {
        throw error;
      }
      console.error(
        `${request.taskId} cover service failed, trying the renderer:`,
        error,
      );
      return this.coverAt(this.baseUrl, request, timeoutMs);
    }
  }

  private async coverAt(
    baseUrl: string,
    request: CoverRequest,
    timeoutMs: number,
  ): Promise<CoverResult> {
    const token = await this.identityToken(baseUrl);
    const response = await fetch(`${baseUrl}/cover`, {
      method: "POST",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Authorization: `Bearer ${token}`,
        "X-Cron-Secret": requireEnv("CRON_SECRET"),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        task_id: request.taskId,
        language: request.language,
        background_url: request.backgroundUrl,
        sign: request.sign,
        note: request.note,
        period: request.period,
        theme: request.theme,
        output_path: `covers/${request.taskId}`,
      }),
    });
    const text = await response.text();
    if (response.status === 429) {
      throw new RendererBusyError(
        `Cover refused, renderer busy (429): ${text.slice(0, 300)}`,
      );
    }
    if (!response.ok) {
      throw new Error(
        `Cover failed (${response.status}): ${text.slice(0, 300)}`,
      );
    }
    return JSON.parse(text) as CoverResult;
  }

  async render(request: RendererRequest): Promise<RendererResult> {
    const text = await this.post(request, RENDER_TIMEOUT_MS);
    return JSON.parse(text) as RendererResult;
  }

  private async post(
    request: RendererRequest,
    timeoutMs: number,
  ): Promise<string> {
    const token = await this.identityToken();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(`${this.baseUrl}/render`, {
        method: "POST",
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${token}`,
          "X-Cron-Secret": requireEnv("CRON_SECRET"),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          task_id: `${request.taskId}-${request.pattern}`,
          language: request.language,
          background_url: request.backgroundUrl,
          hook: request.script.hook_text,
          body: request.script.body_script,
          cta: request.script.cta_text,
          note: request.note,
          period: request.period,
          theme: request.theme,
          output_path: `renders/${request.taskId}-${request.pattern}.mp4`,
          queue_task_id: request.taskId,
          pattern: request.pattern,
          callback_url: request.callbackUrl,
          target_min: request.target.min,
          target_max: request.target.max,
          voice_name: request.voice?.name,
          voice_language_code: request.voice?.languageCode,
        }),
      });

      const text = await response.text();
      if (!response.ok) {
        throw new Error(
          `Renderer failed (${response.status}): ${text.slice(0, 300)}`,
        );
      }
      return text;
    } finally {
      clearTimeout(timer);
    }
  }
}
