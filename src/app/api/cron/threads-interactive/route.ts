import { NextResponse } from 'next/server';
import { renderThreadsInteractivePost } from '@/data/interactive-posts';
import { sendAlert } from '@/lib/alert';
import { isCronAuthorized } from '@/lib/auth';
import { isDispatchEnabled, isDispatchEnabledFor, isPlatformPaused } from '@/lib/dispatch-gate';
import { getDueInteractiveSlot } from '@/lib/interactive-schedule';
import { LANGUAGES } from '@/lib/languages';
import { GoogleSheetsService } from '@/services/sheets';
import { ThreadsService } from '@/services/threads';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const MAX_ATTEMPTS = 3;
const RUN_BUDGET_MS = 220_000;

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
  const now = new Date();
  const dueLangs = LANGUAGES.flatMap((lang) => {
    const slot = getDueInteractiveSlot(lang, now);
    return slot ? [{ lang, slot }] : [];
  });

  if (dueLangs.length === 0) {
    return NextResponse.json({ status: 'No due interactive slots', posted: 0, failed: 0 });
  }

  const sheets = new GoogleSheetsService();
  const threads = new ThreadsService(sheets);
  const logs = await sheets.getThreadsInteractiveLogs();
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

    if (!isDispatchEnabledFor(lang)) {
      skipped += 1;
      continue;
    }

    const key = `${slot.issueId}|${lang}`;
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
      const { text, topicTag } = renderThreadsInteractivePost(lang, slot.postId);
      const postId = await threads.publishTextPost({ channel, text, topicTag });
      await sheets.recordThreadsInteractiveLog({
        issue_id: slot.issueId,
        lang_code: lang,
        status: 'Posted',
        attempts: nextAttempts,
        post_id: postId,
        error: '',
      });
      posted += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      await sheets.recordThreadsInteractiveLog({
        issue_id: slot.issueId,
        lang_code: lang,
        status: 'Failed',
        attempts: nextAttempts,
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
      `Threads interactive posting gave up after ${MAX_ATTEMPTS} attempts (${gaveUp.length} item(s)):`,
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
