import { NextResponse } from 'next/server';
import { sendAlert } from '@/lib/alert';
import { isCronAuthorized } from '@/lib/auth';
import { isDispatchEnabled, isDispatchEnabledFor, isPlatformPaused } from '@/lib/dispatch-gate';
import { optionalEnv } from '@/lib/env';
import { LANGUAGES, Language } from '@/lib/languages';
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

function isChannelPaused(pausedUntil?: string): boolean {
  if (!pausedUntil) return false;
  const ts = Date.parse(pausedUntil);
  return Number.isFinite(ts) && ts > Date.now();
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
        const result = await threads.publishImagePost({
          channel,
          text: item.postText,
          imageUrl: item.imageUrl,
          replyText: item.replyText,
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
