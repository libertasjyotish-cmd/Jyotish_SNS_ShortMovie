import { NextResponse } from 'next/server';
import { sendAlert } from '@/lib/alert';
import { isCronAuthorized } from '@/lib/auth';
import { optionalEnv } from '@/lib/env';
import { GoogleSheetsService } from '@/services/sheets';
import { X_LANGUAGES, xCredentialsFor, XLanguage, XService } from '@/services/x';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const DEFAULT_FEED_URL = 'https://www.libertas-jyotish.com/api/newsletter?feed=1';
const MAX_ATTEMPTS = 3;
const RUN_BUDGET_MS = 220_000;
const FEED_TIMEOUT_MS = 15_000;

interface FeedXItem {
  imageUrl: string;
  posts: string[];
}

interface FeedLangItem {
  sendAfter: string;
  due: boolean;
  x?: FeedXItem | null;
}

interface FeedIssue {
  id: string;
  kind: 'tuesday' | 'weekly';
  langs: Partial<Record<XLanguage, FeedLangItem>>;
}

interface FeedResponse {
  generatedAt: string;
  issues: FeedIssue[];
}

export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Separate opt-in gate so new X accounts can be warmed up manually before automated posting begins.
  if (optionalEnv('X_DISPATCH_ENABLED') !== 'true') {
    return NextResponse.json({ status: 'Skipped', reason: 'x_dispatch_disabled' });
  }

  const configuredLangs = X_LANGUAGES.filter((lang) => xCredentialsFor(lang) !== null);
  if (configuredLangs.length === 0) {
    return NextResponse.json({ status: 'Skipped', reason: 'x_credentials_not_configured' });
  }

  const startedAt = Date.now();
  const feedUrl = optionalEnv('NEWSLETTER_FEED_URL') ?? DEFAULT_FEED_URL;

  let feed: FeedResponse;
  try {
    const res = await fetch(feedUrl, {
      cache: 'no-store',
      signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Newsletter feed returned HTTP ${res.status}`);
    feed = (await res.json()) as FeedResponse;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error('[x-newsletter] feed fetch failed:', message);
    return NextResponse.json({ error: 'feed_fetch_failed', detail: message }, { status: 502 });
  }

  const issues = Array.isArray(feed.issues) ? feed.issues : [];
  if (issues.length === 0) {
    return NextResponse.json({ status: 'No due newsletter issues', posted: 0, failed: 0 });
  }

  const sheets = new GoogleSheetsService();
  const xService = new XService();
  const logs = await sheets.getXNewsletterLogs();
  const logMap = new Map(logs.map((entry) => [`${entry.issue_id}|${entry.lang_code}`, entry]));

  let posted = 0;
  let failed = 0;
  let skipped = 0;
  const gaveUp: string[] = [];

  for (const issue of issues) {
    for (const lang of configuredLangs) {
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
      if (!item || !item.due || !item.x?.imageUrl || !item.x.posts?.length) continue;

      const key = `${issue.id}|${lang}`;
      const existing = logMap.get(key);
      const prevAttempts = existing?.attempts ?? 0;
      if (existing?.status === 'Posted' || prevAttempts >= MAX_ATTEMPTS) {
        skipped += 1;
        continue;
      }

      const creds = xCredentialsFor(lang);
      if (!creds) {
        skipped += 1;
        continue;
      }

      const nextAttempts = prevAttempts + 1;
      try {
        const result = await xService.publishThread(creds, {
          imageUrl: item.x.imageUrl,
          posts: item.x.posts,
        });
        await sheets.recordXNewsletterLog({
          issue_id: issue.id,
          lang_code: lang,
          status: 'Posted',
          attempts: nextAttempts,
          post_id: result.tweetIds[0],
          reply_id: result.tweetIds.slice(1).join(','),
          error: result.replyError ? `reply: ${result.replyError}` : '',
        });
        posted += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        await sheets.recordXNewsletterLog({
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
      `X newsletter posting gave up after ${MAX_ATTEMPTS} attempts (${gaveUp.length} item(s)):`,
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
  });
}
