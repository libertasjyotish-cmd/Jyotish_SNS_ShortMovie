import { NextResponse } from 'next/server';
import { sendAlert } from '@/lib/alert';
import { isCronAuthorized } from '@/lib/auth';
import { optionalEnv } from '@/lib/env';
import { buildNewsletterCardUrl } from '@/lib/newsletter-card';
import { xClientCredentials } from '@/lib/x-oauth';
import { GoogleSheetsService, XAccountRecord } from '@/services/sheets';
import { refreshXToken, X_LANGUAGES, XLanguage, XService } from '@/services/x';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const DEFAULT_FEED_URL = 'https://www.libertas-jyotish.com/api/newsletter?feed=1';
const MAX_ATTEMPTS = 3;
const RUN_BUDGET_MS = 220_000;
const FEED_TIMEOUT_MS = 15_000;
const TOKEN_REFRESH_BUFFER_MS = 5 * 60_000;

interface FeedXItem {
  imageUrl: string;
  posts: string[];
}

interface FeedLangItem {
  sendAfter: string;
  due: boolean;
  postText?: string;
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

async function resolveAccessToken(
  sheets: GoogleSheetsService,
  account: XAccountRecord,
): Promise<string> {
  const expiresMs = account.expires_at ? Date.parse(account.expires_at) : 0;
  if (account.access_token && Number.isFinite(expiresMs) && expiresMs - Date.now() > TOKEN_REFRESH_BUFFER_MS) {
    return account.access_token;
  }
  if (!account.refresh_token) {
    throw new Error(`X ${account.lang_code} account has no refresh_token; reconnect via /admin/x`);
  }
  const refreshed = await refreshXToken(account.refresh_token);
  await sheets.upsertXAccount(account.lang_code, {
    access_token: refreshed.accessToken,
    refresh_token: refreshed.refreshToken,
    expires_at: refreshed.expiresAt,
  });
  account.access_token = refreshed.accessToken;
  account.refresh_token = refreshed.refreshToken;
  account.expires_at = refreshed.expiresAt;
  return refreshed.accessToken;
}

export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Separate opt-in gate so new X accounts can be warmed up manually before automated posting begins.
  if (optionalEnv('X_DISPATCH_ENABLED') !== 'true') {
    return NextResponse.json({ status: 'Skipped', reason: 'x_dispatch_disabled' });
  }

  if (!xClientCredentials()) {
    return NextResponse.json({ status: 'Skipped', reason: 'x_client_not_configured' });
  }

  const startedAt = Date.now();
  const sheets = new GoogleSheetsService();
  const accounts = await sheets.getXAccounts();
  const accountMap = new Map(
    accounts
      .filter((acc) => acc.refresh_token && acc.x_user_id)
      .map((acc) => [acc.lang_code, acc]),
  );

  const connectedLangs = X_LANGUAGES.filter((lang) => accountMap.has(lang));
  if (connectedLangs.length === 0) {
    return NextResponse.json({ status: 'Skipped', reason: 'no_x_accounts_connected' });
  }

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

  const xService = new XService();
  const logs = await sheets.getXNewsletterLogs();
  const logMap = new Map(logs.map((entry) => [`${entry.issue_id}|${entry.lang_code}`, entry]));

  let posted = 0;
  let failed = 0;
  let skipped = 0;
  const gaveUp: string[] = [];

  for (const issue of issues) {
    for (const lang of connectedLangs) {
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

      const account = accountMap.get(lang);
      if (!account) {
        skipped += 1;
        continue;
      }

      const nextAttempts = prevAttempts + 1;
      try {
        const accessToken = await resolveAccessToken(sheets, account);
        const cardImageUrl = buildNewsletterCardUrl({
          bgImageUrl: item.x.imageUrl,
          postText: item.postText,
          lang,
        });
        const result = await xService.publishThread(accessToken, {
          imageUrl: cardImageUrl,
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
