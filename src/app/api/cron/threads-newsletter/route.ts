import { NextResponse } from 'next/server';
import { sendAlert } from '@/lib/alert';
import { isCronAuthorized } from '@/lib/auth';
import { isDispatchEnabled, isDispatchEnabledFor, isPlatformPaused } from '@/lib/dispatch-gate';
import { optionalEnv } from '@/lib/env';
import { LANGUAGES, Language } from '@/lib/languages';
import { buildNewsletterCardUrl } from '@/lib/newsletter-card';
import { GoogleSheetsService } from '@/services/sheets';
import { ThreadsService } from '@/services/threads';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const DEFAULT_FEED_URL = 'https://www.libertas-jyotish.com/api/newsletter?feed=1';
const MAX_ATTEMPTS = 3;
const RUN_BUDGET_MS = 220_000;
const FEED_TIMEOUT_MS = 15_000;

interface FeedLangItem {
  sendAfter: string;
  due: boolean;
  imageUrl: string;
  postText: string;
  replyText: string;
}

interface FeedIssue {
  id: string;
  kind: 'tuesday' | 'weekly';
  themeId?: string | null;
  themeKind?: string | null;
  langs: Partial<Record<Language, FeedLangItem>>;
}

interface FeedResponse {
  generatedAt: string;
  issues: FeedIssue[];
}

const THREADS_MAX_CHARS = 500;

function isChannelPaused(pausedUntil?: string): boolean {
  if (!pausedUntil) return false;
  const ts = Date.parse(pausedUntil);
  return Number.isFinite(ts) && ts > Date.now();
}

function extractLinkBlock(replyText: string, lang: Language, kind: 'tuesday' | 'weekly'): string {
  const trimmed = replyText.trim();
  const lines = trimmed ? trimmed.split('\n') : [];
  const startIdx = lines.findIndex((line) => line.startsWith('▸') || /^https?:\/\//.test(line.trim()));
  const cleaned = (startIdx >= 0 ? lines.slice(startIdx) : [])
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => (/^https?:\/\//.test(line) ? line.replace(/…+$/, '') : line));

  const urls = cleaned.filter((line) => /^https?:\/\//.test(line));
  const chartUrl = `https://www.libertas-jyotish.com/${lang}/?utm_source=threads&utm_medium=social&utm_campaign=newsletter_${kind}`;
  const hasChartUrl = urls.some((u) => u.includes(`/${lang}/?`));
  if (!hasChartUrl) {
    cleaned.push(chartUrl);
  }
  return cleaned.join('\n');
}

function trimBodyToLimit(body: string, maxLen: number): string {
  if (body.length <= maxLen) return body;
  if (maxLen <= 1) return body.slice(0, Math.max(0, maxLen));
  const slice = body.slice(0, maxLen - 1).trimEnd();
  const lastSpace = slice.lastIndexOf(' ');
  const lastNewline = slice.lastIndexOf('\n');
  const cut = Math.max(lastNewline, lastSpace > maxLen * 0.65 ? lastSpace : -1);
  return `${(cut > 0 ? slice.slice(0, cut) : slice).trimEnd()}…`;
}

/**
 * Threads tokens currently carry threads_content_publish (not threads_manage_replies),
 * so self-replies return 403. Fold the product + chart links directly into the 500-char
 * main post while preserving every URL intact.
 */
function buildSingleThreadsPost(
  postText: string,
  replyText: string | undefined,
  lang: Language,
  kind: 'tuesday' | 'weekly',
): string {
  const body = postText.trim();
  const linkBlock = extractLinkBlock(replyText ?? '', lang, kind);
  if (!linkBlock) return trimBodyToLimit(body, THREADS_MAX_CHARS);
  const combined = `${body}\n\n${linkBlock}`;
  if (combined.length <= THREADS_MAX_CHARS) return combined;
  const maxBody = THREADS_MAX_CHARS - linkBlock.length - 2;
  if (maxBody <= 20) return linkBlock.slice(0, THREADS_MAX_CHARS);
  return `${trimBodyToLimit(body, maxBody)}\n\n${linkBlock}`;
}

export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!isDispatchEnabled() || isPlatformPaused('Threads')) {
    return NextResponse.json({
      status: 'Skipped',
      reason: !isDispatchEnabled() ? 'dispatch_disabled' : 'threads_paused',
    });
  }

  const startedAt = Date.now();
  const feedUrl = optionalEnv('NEWSLETTER_FEED_URL') ?? DEFAULT_FEED_URL;

  let feed: FeedResponse;
  try {
    const res = await fetch(feedUrl, {
      cache: 'no-store',
      signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error(`Newsletter feed returned HTTP ${res.status}`);
    }
    feed = (await res.json()) as FeedResponse;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error('[threads-newsletter] feed fetch failed:', message);
    return NextResponse.json({ error: 'feed_fetch_failed', detail: message }, { status: 502 });
  }

  const issues = Array.isArray(feed.issues) ? feed.issues : [];
  if (issues.length === 0) {
    return NextResponse.json({ status: 'No due newsletter issues', posted: 0, failed: 0 });
  }

  const sheets = new GoogleSheetsService();
  const threads = new ThreadsService(sheets);
  const logs = await sheets.getThreadsNewsletterLogs();
  const logMap = new Map(logs.map((entry) => [`${entry.issue_id}|${entry.lang_code}`, entry]));

  let posted = 0;
  let failed = 0;
  let skipped = 0;
  const gaveUp: string[] = [];
  const replyWarnings: string[] = [];

  for (const issue of issues) {
    for (const lang of LANGUAGES) {
      if (Date.now() - startedAt > RUN_BUDGET_MS) {
        return NextResponse.json({
          status: 'Stopped at time budget',
          posted,
          failed,
          skipped,
          gaveUp: gaveUp.length,
        });
      }

      const item = issue.langs?.[lang];
      if (!item || !item.due || !item.imageUrl || !item.postText) continue;

      if (!isDispatchEnabledFor(lang)) {
        skipped += 1;
        continue;
      }

      const key = `${issue.id}|${lang}`;
      const existing = logMap.get(key);
      const prevAttempts = existing?.attempts ?? 0;
      if (existing?.status === 'Posted' || prevAttempts >= MAX_ATTEMPTS) {
        skipped += 1;
        continue;
      }

      const channel = await sheets.getChannelConfig(lang, 'Threads');
      if (
        !channel ||
        !channel.threads_access_token ||
        !channel.threads_user_id ||
        isChannelPaused(channel.posting_paused_until)
      ) {
        skipped += 1;
        continue;
      }

      const nextAttempts = prevAttempts + 1;
      try {
        const cardImageUrl = buildNewsletterCardUrl({
          bgImageUrl: item.imageUrl,
          postText: item.postText,
          lang,
        });
        const result = await threads.publishImagePost({
          channel,
          text: buildSingleThreadsPost(item.postText, item.replyText, lang, issue.kind),
          imageUrl: cardImageUrl,
        });
        await sheets.recordThreadsNewsletterLog({
          issue_id: issue.id,
          lang_code: lang,
          status: 'Posted',
          attempts: nextAttempts,
          post_id: result.postId,
          reply_id: result.replyId,
          error: result.replyError ? `reply: ${result.replyError}` : '',
        });
        if (result.replyError) {
          replyWarnings.push(`${issue.id}/${lang}: ${result.replyError}`);
        }
        posted += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        await sheets.recordThreadsNewsletterLog({
          issue_id: issue.id,
          lang_code: lang,
          status: 'Failed',
          attempts: nextAttempts,
          error: message,
        });
        failed += 1;
        if (nextAttempts >= MAX_ATTEMPTS) {
          gaveUp.push(`${issue.id}/${lang}: ${message}`);
        }
      }
    }
  }

  if (gaveUp.length > 0) {
    await sendAlert([
      `Threads newsletter posting gave up after ${MAX_ATTEMPTS} attempts (${gaveUp.length} item(s)):`,
      ...gaveUp.slice(0, 10),
    ]);
  }

  return NextResponse.json({
    status: 'Completed',
    issues: issues.map((i) => i.id),
    posted,
    failed,
    skipped,
    gaveUp: gaveUp.length,
    replyWarnings: replyWarnings.length,
  });
}
