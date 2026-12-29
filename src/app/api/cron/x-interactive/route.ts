import { NextResponse } from 'next/server';
import { renderXInteractivePosts } from '@/data/interactive-posts';
import { sendAlert } from '@/lib/alert';
import { isCronAuthorized } from '@/lib/auth';
import { optionalEnv } from '@/lib/env';
import { getDueInteractiveSlot } from '@/lib/interactive-schedule';
import { xClientCredentials } from '@/lib/x-oauth';
import { GoogleSheetsService, XAccountRecord } from '@/services/sheets';
import { refreshXToken, X_LANGUAGES, XService } from '@/services/x';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const MAX_ATTEMPTS = 3;
const RUN_BUDGET_MS = 220_000;
const TOKEN_REFRESH_BUFFER_MS = 5 * 60_000;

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

  if (optionalEnv('X_DISPATCH_ENABLED') !== 'true') {
    return NextResponse.json({ status: 'Skipped', reason: 'x_dispatch_disabled' });
  }

  if (!xClientCredentials()) {
    return NextResponse.json({ status: 'Skipped', reason: 'x_client_not_configured' });
  }

  const startedAt = Date.now();
  const now = new Date();
  const dueLangs = X_LANGUAGES.flatMap((lang) => {
    const slot = getDueInteractiveSlot(lang, now);
    return slot ? [{ lang, slot }] : [];
  });

  if (dueLangs.length === 0) {
    return NextResponse.json({ status: 'No due X interactive slots', posted: 0, failed: 0 });
  }

  const sheets = new GoogleSheetsService();
  const xService = new XService();
  const [accounts, logs] = await Promise.all([
    sheets.getXAccounts(),
    sheets.getXInteractiveLogs(),
  ]);
  const accountMap = new Map(accounts.map((account) => [account.lang_code, account]));
  const logMap = new Map(logs.map((entry) => [`${entry.issue_id}|${entry.lang_code}`, entry]));

  let posted = 0;
  let failed = 0;
  let skipped = 0;
  const gaveUp: string[] = [];

  for (const { lang, slot } of dueLangs) {
    if (Date.now() - startedAt > RUN_BUDGET_MS) {
      return NextResponse.json({
        status: 'Stopped at time budget',
        posted,
        failed,
        skipped,
        gaveUp: gaveUp.length,
      });
    }

    const key = `${slot.issueId}|${lang}`;
    const existing = logMap.get(key);
    const prevAttempts = existing?.attempts ?? 0;
    if (existing?.status === 'Posted' || prevAttempts >= MAX_ATTEMPTS) {
      skipped += 1;
      continue;
    }

    const account = accountMap.get(lang);
    if (!account || (!account.access_token && !account.refresh_token)) {
      skipped += 1;
      continue;
    }

    const nextAttempts = prevAttempts + 1;
    try {
      const accessToken = await resolveAccessToken(sheets, account);
      const posts = renderXInteractivePosts(lang, slot.postId);

      // If a previous attempt already published the root tweet but failed on the self-reply,
      // retry only the missing reply instead of duplicating the root tweet.
      if (existing?.post_id && posts.length > 1) {
        const replyId = await xService.postTweet(accessToken, {
          text: posts[1],
          replyToId: existing.post_id,
        });
        await sheets.recordXInteractiveLog({
          issue_id: slot.issueId,
          lang_code: lang,
          status: 'Posted',
          attempts: nextAttempts,
          post_id: existing.post_id,
          reply_id: replyId,
          error: '',
        });
        posted += 1;
        continue;
      }

      const result = await xService.publishTextThread(accessToken, posts);
      const hasMissingReply = Boolean(result.replyError);
      await sheets.recordXInteractiveLog({
        issue_id: slot.issueId,
        lang_code: lang,
        status: hasMissingReply ? 'Failed' : 'Posted',
        attempts: nextAttempts,
        post_id: result.tweetIds[0] ?? '',
        reply_id: result.tweetIds.slice(1).join(','),
        error: result.replyError ? `reply: ${result.replyError}` : '',
      });
      if (hasMissingReply) {
        failed += 1;
        if (nextAttempts >= MAX_ATTEMPTS) {
          gaveUp.push(`${slot.issueId}/${lang}: reply: ${result.replyError}`);
        }
      } else {
        posted += 1;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      await sheets.recordXInteractiveLog({
        issue_id: slot.issueId,
        lang_code: lang,
        status: 'Failed',
        attempts: nextAttempts,
        post_id: existing?.post_id ?? '',
        error: message,
      });
      failed += 1;
      if (nextAttempts >= MAX_ATTEMPTS) {
        gaveUp.push(`${slot.issueId}/${lang}: ${message}`);
      }
    }
  }

  if (gaveUp.length > 0) {
    await sendAlert([
      `X interactive posting gave up after ${MAX_ATTEMPTS} attempts (${gaveUp.length} item(s)):`,
      ...gaveUp.slice(0, 10),
    ]);
  }

  return NextResponse.json({
    status: 'Completed',
    posted,
    failed,
    skipped,
    gaveUp: gaveUp.length,
  });
}
