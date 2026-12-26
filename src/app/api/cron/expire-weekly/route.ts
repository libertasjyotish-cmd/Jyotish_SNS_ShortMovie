import { NextResponse } from 'next/server';
import { sendAlert } from '@/lib/alert';
import { isAlreadyTakenDown, isRetirable } from '@/lib/archive';
import { isCronAuthorized } from '@/lib/auth';
import { weekStartFromId } from '@/lib/schedule';
import { FacebookService } from '@/services/facebook';
import { InstagramService } from '@/services/instagram';
import { ExpirablePost, GoogleSheetsService, PostedRef } from '@/services/sheets';
import { ThreadsService } from '@/services/threads';
import { YouTubeService } from '@/services/youtube';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const MS_PER_DAY = 86_400_000;
/** Threads allows 100 deletions per profile per 24h; one run stays far below it. */
const MAX_TASKS_PER_RUN = 40;
/** Flush retirements in small batches so a full run uses ~4 Sheets writes instead of 40. */
const SAVE_BATCH_SIZE = 10;

/**
 * Posts that failed before go behind untried ones, oldest failure first. Otherwise the same rows
 * that keep failing would fill every run's cap and nothing after them would ever be taken down.
 */
function lastFailure(post: ExpirablePost): string {
  const failures = post.refs
    .filter((ref) => !ref.retired && ref.retire_failed_at)
    .map((ref) => ref.retire_failed_at as string);
  return failures.length > 0 ? failures.sort()[failures.length - 1] : '';
}

function retryOrder(posts: ExpirablePost[]): ExpirablePost[] {
  return [...posts].sort((a, b) => lastFailure(a).localeCompare(lastFailure(b)));
}

/**
 * A reading is posted in the week before the one it covers, so it has had a full run by the
 * Monday the covered week ends on and is retired on the first run after it.
 */
function weekEndedBefore(now: Date): (weekId: string) => boolean {
  return (weekId: string) => {
    const start = weekStartFromId(weekId);
    if (!start) return false;
    return start.getTime() + 7 * MS_PER_DAY <= now.getTime();
  };
}

export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const sheetsService = new GoogleSheetsService();
  const youtubeService = new YouTubeService();
  const threadsService = new ThreadsService(sheetsService);
  const facebookService = new FacebookService();
  const instagramService = new InstagramService();

  async function retire(post: ExpirablePost, ref: PostedRef): Promise<void> {
    const channel = await sheetsService.getChannelConfig(post.task.lang_code, ref.platform);
    if (!channel) throw new Error(`no ${ref.platform} channel for ${post.task.lang_code}`);
    switch (ref.platform) {
      case 'YouTube':
        return youtubeService.unlistVideo(channel, ref.post_id);
      case 'Threads':
        return threadsService.deletePost(channel, ref.post_id);
      case 'Facebook':
        return facebookService.deleteVideo(channel, ref.post_id);
      case 'Instagram':
        return instagramService.deleteMedia(channel, ref.post_id);
      case 'TikTok':
        throw new Error(`${ref.platform} has no delete API`);
    }
  }

  try {
    const expirable = await sheetsService.getExpirablePosts(weekEndedBefore(new Date()));
    const due = retryOrder(expirable).slice(0, MAX_TASKS_PER_RUN);
    const failures: string[] = [];
    let failed = 0;
    let retired = 0;
    let pendingInstagram = 0;

    const pendingSaves: { taskId: string; refs: PostedRef[]; note: string }[] = [];
    const flushSaves = async () => {
      if (pendingSaves.length === 0) return;
      await sheetsService.saveRetirements(pendingSaves.splice(0));
    };

    try {
      for (const post of due) {
        const notes: string[] = [];
        for (const ref of post.refs) {
          if (ref.retired) continue;
          if (!isRetirable(ref.platform)) {
            notes.push(`${ref.platform}:pending(${ref.post_id})`);
            pendingInstagram += 1;
            continue;
          }
          const failedBefore = Boolean(ref.retire_failed_at);
          try {
            await retire(post, ref);
            ref.retired = true;
            delete ref.retire_failed_at;
            notes.push(`${ref.platform}:done`);
            retired += 1;
          } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            if (isAlreadyTakenDown(ref.platform, message)) {
              ref.retired = true;
              delete ref.retire_failed_at;
              notes.push(`${ref.platform}:gone`);
              retired += 1;
              continue;
            }
            ref.retire_failed_at = new Date().toISOString();
            notes.push(`${ref.platform}:failed`);
            failed += 1;
            // A post that keeps failing (e.g. a token without the delete permission) is retried
            // every day; alerting on each retry would repeat the same mail daily.
            if (!failedBefore) failures.push(`${post.task.task_id} ${ref.platform}: ${message}`);
          }
        }
        // Platforms already taken down are remembered, so the next run only tries what is left.
        pendingSaves.push({ taskId: post.task.task_id, refs: post.refs, note: notes.join(' ') });
        if (pendingSaves.length >= SAVE_BATCH_SIZE) {
          await flushSaves();
        }
      }
    } finally {
      await flushSaves();
    }

    if (failures.length > 0) {
      await sendAlert([
        `Jyotish SNS could not retire ${failures.length} expired post(s)`,
        ...failures.slice(0, 10),
      ]);
    }

    return NextResponse.json({
      status: 'Expiry completed',
      expirable: expirable.length,
      processed: due.length,
      retired,
      pending_instagram: pendingInstagram,
      failed,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error('Expiry failed:', message);
    await sendAlert([`Jyotish SNS expiry failed: ${message}`]);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
