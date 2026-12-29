import { NextResponse } from 'next/server';
import { sendAlert } from '@/lib/alert';
import { isCronAuthorized } from '@/lib/auth';
import { buildDescription, followUpLink, playlistDescription, youtubeComment } from '@/lib/cta';
import {
  dispatchLanguages,
  isDispatchEnabled,
  isDispatchEnabledFor,
  isPlatformPaused,
} from '@/lib/dispatch-gate';
import { optionalEnv } from '@/lib/env';
import { ContainerFailedError, PendingTranscodeError } from '@/lib/media-container';
import { weekPeriodLabel, weekPeriodTitleLabel } from '@/lib/period';
import {
  hasGivenUp,
  MAX_PLATFORM_FAILURES,
  readingWeekOver,
  retryAllowed,
  withFailures,
  TRANSCODE_CHECKS,
  MAX_LIMIT_WAITS,
} from '@/lib/post-retry';
import { parseSignThemeId, SignThemeSeries } from '@/lib/sign-themes';
import { zodiacName } from '@/lib/zodiac-names';
import { runWatchdog } from '@/lib/watchdog-run';
import { queueReelStory, runStorySweep, StoryPlatform, StorySweepResult } from '@/lib/stories';
import { ensureCover } from '@/lib/cover';
import {
  buildCaptionLead,
  buildCoverText,
  buildYouTubeTitle,
  signPlaylistTitle,
} from '@/lib/youtube-seo';
import { FacebookService } from '@/services/facebook';
import { GeneratedScript } from '@/services/gemini';
import { InstagramService } from '@/services/instagram';
import { CoverResult, isRendererConfigured, RendererService } from '@/services/renderer';
import {
  Channel,
  ContainerPlatform,
  ContentQueue,
  GoogleSheetsService,
  Platform,
  PostedRef,
} from '@/services/sheets';
import { ThreadsService } from '@/services/threads';
import { YouTubeService } from '@/services/youtube';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** How long new tasks may still be started, leaving the rest of `maxDuration` to finish one. */
const DISPATCH_BUDGET_MS = 200_000;
/** Longer than a whole run (`maxDuration`), so a claim never expires while its run still posts. */
const POST_CLAIM_TTL_MS = 6 * 60 * 1000;
/** A quota or rate refusal from a platform, which clears by itself and is not the task's fault. */
function isPlatformLimit(message: string): boolean {
  return /quota|rate.?limit|too many|429|spam|limit reached|action is blocked/i.test(message);
}

/** Minutes between two cron runs of this route (vercel.json). */
const DISPATCH_INTERVAL_MINUTES = 15;
/** Videos one channel publishes in any 24 hours; a backlog beyond it waits for the window. */
const DAILY_POST_CAP = 6;
/** Minutes between two late videos of the same channel. */
const BACKLOG_GAP_MINUTES = 30;

/** Tasks posted at once. A slot holds one task per language, so a run has to clear all of them. */
const DISPATCH_CONCURRENCY = 3;
/** A posting window that has been over for this long is never going to be published. */
const STALE_POST_DAYS = 3;

function isDue(scheduledPostTime: string, now: Date): boolean {
  const scheduled = new Date(scheduledPostTime);
  if (Number.isNaN(scheduled.getTime())) {
    throw new Error(`Invalid scheduled_post_time: "${scheduledPostTime}"`);
  }
  return scheduled.getTime() <= now.getTime();
}

/**
 * Platforms are onboarded one at a time, so a channel row without credentials is skipped, and a
 * row held back by `posting_paused_until` keeps its credentials but publishes nothing until then,
 * and a platform listed in `PAUSED_PLATFORMS` is skipped in every language.
 *
 * TikTok is never dispatched: the Content Posting API app was rejected because TikTok does not
 * grant production access to apps that only publish to their own account, so its videos are
 * uploaded through the TikTok Studio UI instead.
 */
function isConnected(channel: Channel | null): channel is Channel {
  if (!channel) return false;
  if (isPlatformPaused(channel.platform)) return false;
  if (channel.posting_paused_until && Date.now() < Date.parse(channel.posting_paused_until)) {
    return false;
  }
  switch (channel.platform) {
    case 'YouTube':
      return Boolean(channel.youtube_refresh_token);
    case 'Instagram':
      return Boolean(channel.ig_access_token && channel.ig_user_id);
    case 'Threads':
      return Boolean(channel.threads_access_token && channel.threads_user_id);
    case 'Facebook':
      return Boolean(channel.fb_page_id && channel.fb_page_access_token);
    case 'TikTok':
      return false;
  }
}

/** The week a sign reading covers; a theme is evergreen and carries no dates. */
function postPeriod(task: ContentQueue): string | undefined {
  return task.target_type === 'Zodiac_Sign'
    ? weekPeriodLabel(task.week_id, task.lang_code)
    : undefined;
}

/** The same week inside the 100 characters of a YouTube title, where the hook competes for room. */
function titlePeriod(task: ContentQueue): string | undefined {
  return task.target_type === 'Zodiac_Sign'
    ? weekPeriodTitleLabel(task.week_id, task.lang_code)
    : undefined;
}

/**
 * Playlists the upload joins: the one for its slot, and — when it reads a sign — the playlist of
 * that sign, which is searched for by name and lands the viewer on every video of their sign.
 */
async function playlistIds(args: {
  youtubeService: YouTubeService;
  channel: Channel;
  task: ContentQueue;
  signName?: string;
}): Promise<string[]> {
  const { youtubeService, channel, task, signName } = args;
  const slot =
    task.target_type === 'Zodiac_Sign'
      ? channel.youtube_playlist_weekly
      : channel.youtube_playlist_theme;
  const ids = slot ? [slot] : [];
  if (!signName) return ids;

  const title = signPlaylistTitle({ lang: task.lang_code, zodiacSign: signName });
  ids.push(
    await youtubeService.ensurePlaylist(channel, title, playlistDescription(task.lang_code)),
  );
  return ids;
}

/**
 * In-channel follow-ups that must never cost the post itself: the upload joins the playlists it
 * belongs to so viewers can walk the rest of the channel, gets the cover it is listed with
 * outside the Shorts feed, and the site link is repeated as a comment because Shorts hide the
 * description, together with the subscribe link that is the only tappable one a Short can carry.
 * Any of them failing leaves the video published.
 */
async function addChannelSurfaces(args: {
  youtubeService: YouTubeService;
  channel: Channel;
  task: ContentQueue;
  videoId: string;
  coverUrl?: string;
  signName?: string;
}): Promise<void> {
  const { youtubeService, channel, task, videoId, coverUrl, signName } = args;
  try {
    for (const playlistId of await playlistIds({ youtubeService, channel, task, signName })) {
      await youtubeService.addToPlaylist(channel, playlistId, videoId);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error(`${task.task_id} playlist failed:`, message);
  }
  if (coverUrl) {
    try {
      await youtubeService.setThumbnail(channel, videoId, coverUrl);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      console.error(`${task.task_id} thumbnail failed:`, message);
    }
  }
  try {
    const subscribeChannelId = await youtubeService.channelId(channel);
    await youtubeService.postComment(
      channel,
      videoId,
      youtubeComment(task.lang_code, subscribeChannelId, Boolean(signName)),
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error(`${task.task_id} comment failed:`, message);
  }
}

/**
 * Every published Reel also goes out as an Instagram and Facebook story. It is only queued here;
 * the follow-up passes publish it once transcoded, and a failed story never costs the Reel.
 */
async function addStoryShare(args: {
  sheetsService: GoogleSheetsService;
  task: ContentQueue;
  videoUrl: string;
  platform: StoryPlatform;
}): Promise<void> {
  const { sheetsService, task, videoUrl, platform } = args;
  try {
    await queueReelStory(sheetsService, task.task_id, task.lang_code, videoUrl, platform);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error(`${task.task_id} story queue failed:`, message);
  }
}

/** The two-step upload Instagram and Threads share: hand over the video, then publish it. */
interface ContainerUploader {
  createContainer(): Promise<string>;
  waitUntilFinished(containerId: string): Promise<boolean>;
  publishContainer(containerId: string): Promise<string>;
  /** Runs once the post is live; a failure here leaves the post itself successful. */
  afterPublish?(postId: string): Promise<unknown>;
}

/**
 * Instagram and Threads download and transcode the video on their own servers, which regularly
 * outlasts a posting run. The container id is stored before waiting, so a run that gives up costs
 * nothing: the next one publishes that same container instead of handing the video over again.
 */
async function postViaContainer(args: {
  sheetsService: GoogleSheetsService;
  task: ContentQueue;
  platform: ContainerPlatform;
  uploader: ContainerUploader;
}): Promise<string> {
  const { sheetsService, task, platform, uploader } = args;
  let containerId = task.container_ids?.[platform];

  if (!containerId) {
    containerId = await uploader.createContainer();
    await sheetsService.setPlatformContainer(task.task_id, platform, containerId);
  }

  let ready: boolean;
  try {
    ready = await uploader.waitUntilFinished(containerId);
  } catch (error) {
    if (error instanceof ContainerFailedError) {
      await sheetsService.setPlatformContainer(task.task_id, platform, '');
    }
    throw error;
  }

  if (!ready) {
    throw new PendingTranscodeError(
      `${platform} is still transcoding container ${containerId}; a later run publishes it`,
    );
  }

  const postId = await uploader.publishContainer(containerId);
  await sheetsService.setPlatformContainer(task.task_id, platform, '');

  if (uploader.afterPublish) {
    try {
      await uploader.afterPublish(postId);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      console.error(`${task.task_id} ${platform} follow-up failed:`, message);
    }
  }

  return postId;
}

const handedOver = (post: ContentQueue): boolean =>
  Object.values(post.container_ids ?? {}).some(Boolean);

export async function GET(request: Request) {
  // Scenario 3: Multi-platform post scheduler
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const sheetsService = new GoogleSheetsService();
    const youtubeService = new YouTubeService();
    const instagramService = new InstagramService();
    const threadsService = new ThreadsService(sheetsService);
    const facebookService = new FacebookService();
    const now = new Date();
    // Recovery rides along with the dispatch that needs the videos, so a stuck render gets
    // one more chance before each posting window.
    // The follow-up runs between the posting windows only publish videos already handed to
    // Instagram/Threads; they never upload anything new.
    const followUp = new URL(request.url).searchParams.get('containers') === '1';
    const watchdog = followUp ? null : await runWatchdog(sheetsService, now, { notify: false });
    // Nothing else lets go of a task that was never posted, so its window closing is what ends it;
    // left Pending it makes every later run read it again.
    const held = await sheetsService.holdStalePosts(
      new Date(now.getTime() - STALE_POST_DAYS * 24 * 60 * 60 * 1000),
    );
    const pendingPosts = await sheetsService.getPendingPosts();
    // A language that is not dispatched keeps accumulating due tasks forever, and reading their
    // scripts, renders and channels costs the run its whole time budget before it reaches the
    // languages that do publish, so they are dropped before any per-task lookup.
    const dueAll = pendingPosts.filter(
      (post) =>
        isDue(post.scheduled_post_time, now) &&
        isDispatchEnabledFor(post.lang_code) &&
        // A row waiting on a transcode belongs to the follow-up runs, so it never takes its
        // channel's slot from the next video in a posting window.
        handedOver(post) === followUp,
    );
    // A weekly reading whose week is over is not posted late; what is still missing is dropped.
    let givenUp = 0;
    // Each slot is given up on exactly once, so this mail arrives once per slot, not every run.
    const givenUpNotes: string[] = [];
    for (const post of dueAll.filter((task) => readingWeekOver(task, now))) {
      await sheetsService
        .givePostUp(post.task_id, post.posted_refs ?? [], 'gave up: the reading\'s week is over', post.post_retry, now)
        .then(() => {
          givenUp += 1;
          givenUpNotes.push(`${post.task_id}: the reading's week is over`);
        })
        .catch(() => undefined);
    }
    // A row that just failed waits out its retry gap, so it neither hammers the platform nor takes
    // its channel's one post of this run from the rows behind it.
    const dueNow = dueAll.filter(
      (post) => !readingWeekOver(post, now) && retryAllowed(post.post_retry, now),
    );
    // A backlog posts in the order its windows opened, one video per channel per run: handing a
    // channel several videos in the same run publishes them seconds apart, which the platforms
    // read as a bulk upload and which makes the videos of one channel compete with each other.
    const dueByLanguage = new Map<string, ContentQueue>();
    // A row whose last attempt failed goes behind the rows that have not been tried yet, so
    // one post that keeps failing never holds back the rest of its channel.
    const failedBefore = (post: ContentQueue) => (post.post_status === 'Error' ? 1 : 0);
    for (const post of [...dueNow].sort(
      (a, b) =>
        failedBefore(a) - failedBefore(b) ||
        a.scheduled_post_time.localeCompare(b.scheduled_post_time),
    )) {
      if (!dueByLanguage.has(post.lang_code)) dueByLanguage.set(post.lang_code, post);
    }
    // A late slot is caught up every other run only, so a channel's backlog goes out 30 minutes
    // apart instead of one video every 15 minutes.
    const catchUpRun = now.getUTCMinutes() % BACKLOG_GAP_MINUTES < DISPATCH_INTERVAL_MINUTES;
    for (const [lang, post] of Array.from(dueByLanguage.entries())) {
      const lateBy = now.getTime() - Date.parse(post.scheduled_post_time);
      // A video already handed to Instagram/Threads is only waiting on their transcode, so it is
      // published on the very next run instead of holding its channel for another 30 minutes.
      if (lateBy >= DISPATCH_INTERVAL_MINUTES * 60_000 && !catchUpRun && !followUp) {
        dueByLanguage.delete(lang);
      }
    }
    // However late a channel is, it never publishes more than DAILY_POST_CAP videos in 24 hours:
    // catching a backlog up in one day reads as a bulk upload to the platforms.
    const dayAgo = now.getTime() - 24 * 60 * 60 * 1000;
    const postedToday = new Map<string, number>();
    for (const task of await sheetsService.getAllQueueTasks()) {
      if (task.post_status !== 'Posted' || !task.posted_at) continue;
      if (Date.parse(task.posted_at) < dayAgo) continue;
      postedToday.set(task.lang_code, (postedToday.get(task.lang_code) ?? 0) + 1);
    }
    for (const lang of Array.from(dueByLanguage.keys())) {
      if ((postedToday.get(lang) ?? 0) >= DAILY_POST_CAP && !followUp) dueByLanguage.delete(lang);
    }
    const duePosts = Array.from(dueByLanguage.values());
    const deferred = dueNow.length - duePosts.length;
    let posted = 0;
    let failed = 0;
    let skipped = 0;

    // A run killed by the platform timeout loses the status of whatever it was posting, so it
    // stops handing out new tasks while there is still time to finish the one in flight; the
    // tasks it did not reach stay Pending for the next window.
    const deadline = now.getTime() + DISPATCH_BUDGET_MS;
    const limitedPlatforms = new Set<string>();
    const queue = [...duePosts];

    /**
     * Posting is almost entirely waiting on the platforms, so the tasks of a window are handed to
     * a few workers at once: serially, one task can spend minutes on transcodes and a window's
     * languages never fit in a single run, which pushes them into the next one indefinitely.
     */
    const worker = async (): Promise<void> => {
      for (let due = queue.shift(); due; due = queue.shift()) {
        if (Date.now() > deadline) {
          skipped += queue.length + 1;
          queue.length = 0;
          return;
        }
        const post = await sheetsService.claimPost(due.task_id, POST_CLAIM_TTL_MS).catch(() => null);
        if (!post) {
          // Another run holds it (or already finished it); posting it here would upload it twice.
          skipped += 1;
          continue;
        }
        try {
          const [scriptOutput, renderOutput] = await Promise.all([
            sheetsService.getScriptOutput(post.task_id),
            sheetsService.getRenderOutput(post.task_id),
          ]);
          if (!scriptOutput) throw new Error(`No script output for ${post.task_id}`);

          const script30s: GeneratedScript = JSON.parse(scriptOutput.script_30s_json);
          const period = postPeriod(post);
          const signName = zodiacName(post.zodiac_sign, post.lang_code);
          // Names the video in utm_content, so each post reports its own traffic.
          const linkTag = [post.zodiac_sign || post.target_type, post.week_id]
            .filter(Boolean)
            .join('-')
            .toLowerCase();
          const series = post.theme_id ? parseSignThemeId(post.theme_id)?.series : undefined;
          const captionLead = buildCaptionLead({
            lang: post.lang_code,
            zodiacSign: signName,
            period,
            series,
          });
          const [youtubeChannel, instagramChannel, threadsChannel, facebookChannel] =
            await Promise.all(
              (['YouTube', 'Instagram', 'Threads', 'Facebook'] as Platform[]).map((platform) =>
                sheetsService.getChannelConfig(post.lang_code, platform),
              ),
            );

          // Normally already drawn when the video was rendered; building it here is the
          // fallback for a row whose render predates that.
          const cover = await ensureCover({
            sheets: sheetsService,
            task: post,
            hook: script30s.hook_text,
            renderOutput,
          });

          const youtubeTitle = buildYouTubeTitle({
            lang: post.lang_code,
            zodiacSign: signName,
            hook: script30s.hook_text,
            period: titlePeriod(post),
            series,
          });

          const done: PostedRef[] = post.posted_refs ?? [];
          const uploads: { platform: Platform; run: () => Promise<string> }[] = [];
          if (isConnected(youtubeChannel) && renderOutput?.video_url_30s) {
            const videoUrl = renderOutput.video_url_30s;
            uploads.push({
              platform: 'YouTube',
              run: async () => {
                // An upload can succeed on YouTube while the call still fails (a retried request
                // answers "Requested entity already exists"), leaving no ref; the retry would
                // publish it a second time, so a same-titled recent upload is adopted instead.
                const existing = await youtubeService
                  .listRecentUploads(youtubeChannel)
                  .then((videos) => videos.find((video) => video.title === youtubeTitle))
                  .catch(() => undefined);
                if (existing) return existing.id;
                const subscribeChannelId = await youtubeService
                  .channelId(youtubeChannel)
                  .catch(() => undefined);
                const videoId = await youtubeService.uploadVideo({
                  channel: youtubeChannel,
                  lang: post.lang_code,
                  title: youtubeTitle,
                  description: buildDescription({
                    lang: post.lang_code,
                    body: script30s.body_script,
                    hashtags: scriptOutput.hashtags,
                    period: captionLead,
                    subscribeChannelId,
                    moonSign: Boolean(signName),
                    daily: Boolean(signName),
                    keywordLine: youtubeTitle,
                    zodiacSign: signName,
                    linkTag,
                    variantSeed: post.task_id,
                  }),
                  videoUrl,
                  zodiacSign: signName,
                  series,
                });
                await addChannelSurfaces({
                  youtubeService,
                  channel: youtubeChannel,
                  task: post,
                  videoId,
                  coverUrl: cover?.wide_url,
                  signName,
                });
                return videoId;
              },
            });
          }
          if (isConnected(instagramChannel) && renderOutput?.video_url_30s) {
            const videoUrl = renderOutput.video_url_30s;
            uploads.push({
              platform: 'Instagram',
              run: async () => {
                const mediaId = await postViaContainer({
                  sheetsService,
                  task: post,
                  platform: 'Instagram',
                  uploader: {
                    createContainer: () =>
                      instagramService.createContainer({
                        channel: instagramChannel,
                        caption: buildDescription({
                          lang: post.lang_code,
                          body: script30s.hook_text,
                          hashtags: scriptOutput.hashtags,
                          period: captionLead,
                          platform: 'instagram',
                          moonSign: Boolean(signName),
                          daily: Boolean(signName),
                          zodiacSign: signName,
                          linkTag,
                          variantSeed: post.task_id,
                        }),
                        videoUrl,
                        coverUrl: cover?.url,
                      }),
                    waitUntilFinished: (containerId) =>
                      instagramService.waitUntilFinished(instagramChannel, containerId),
                    publishContainer: (containerId) =>
                      instagramService.publishContainer(instagramChannel, containerId),
                  },
                });
                await addStoryShare({
                  sheetsService,
                  task: post,
                  videoUrl,
                  platform: 'Instagram',
                });
                return mediaId;
              },
            });
          }

          // Threads only carries Promo videos from the video pipeline; non-Promo slots are
          // replaced by the dedicated interactive text pool (/api/cron/threads-interactive).
          // Keep any pre-existing in-flight Threads container eligible so followUp runs finish it
          // instead of prematurely marking the task Posted while other platforms are still pending.
          if (
            (post.target_type === 'Promo' || Boolean(post.container_ids?.Threads)) &&
            isConnected(threadsChannel) &&
            renderOutput?.video_url_30s
          ) {
            const videoUrl = renderOutput.video_url_30s;
            uploads.push({
              platform: 'Threads',
              run: () =>
                postViaContainer({
                  sheetsService,
                  task: post,
                  platform: 'Threads',
                  uploader: {
                    createContainer: () =>
                      threadsService.createContainer({
                        channel: threadsChannel,
                        text: buildDescription({
                          lang: post.lang_code,
                          body: script30s.hook_text,
                          hashtags: scriptOutput.hashtags,
                          period: captionLead,
                          platform: 'threads',
                          moonSign: Boolean(signName),
                          daily: Boolean(signName),
                          zodiacSign: signName,
                          linkTag,
                          variantSeed: post.task_id,
                        }),
                        videoUrl,
                      }),
                    waitUntilFinished: (containerId) =>
                      threadsService.waitUntilFinished(threadsChannel, containerId),
                    publishContainer: (containerId) =>
                      threadsService.publishContainer(threadsChannel, containerId),
                    afterPublish: (postId) =>
                      threadsService.replyWithText(
                        threadsChannel,
                        postId,
                        followUpLink(post.lang_code, 'threads', Boolean(signName), linkTag),
                      ),
                  },
                }),
            });
          }

          if (isConnected(facebookChannel) && renderOutput?.video_url_30s) {
            const videoUrl = renderOutput.video_url_30s;
            const description = buildDescription({
              lang: post.lang_code,
              body: script30s.hook_text,
              hashtags: scriptOutput.hashtags,
              period: captionLead,
              platform: 'facebook',
              moonSign: Boolean(signName),
              daily: Boolean(signName),
              zodiacSign: signName,
              linkTag,
              variantSeed: post.task_id,
            });
            uploads.push({
              platform: 'Facebook',
              run: () =>
                postViaContainer({
                  sheetsService,
                  task: post,
                  platform: 'Facebook',
                  uploader: {
                    createContainer: () =>
                      facebookService.createUploadSession({
                        channel: facebookChannel,
                        description,
                        videoUrl,
                      }),
                    waitUntilFinished: (videoId) =>
                      facebookService.waitUntilUploaded(facebookChannel, videoId),
                    publishContainer: (videoId) =>
                      facebookService.publishVideo(facebookChannel, videoId, description),
                    afterPublish: async (videoId) => {
                      await addStoryShare({
                        sheetsService,
                        task: post,
                        videoUrl,
                        platform: 'Facebook',
                      });
                      if (cover) {
                        await facebookService.setThumbnail(facebookChannel, videoId, cover.url);
                      }
                      await facebookService.commentOnVideo(
                        facebookChannel,
                        videoId,
                        followUpLink(post.lang_code, 'facebook', Boolean(signName), linkTag),
                      );
                    },
                  },
                }),
            });
          }

          const abandoned = uploads.filter((upload) => hasGivenUp(post.post_retry, upload.platform));
          const remaining = uploads.filter(
            (upload) =>
              !done.some((ref) => ref.platform === upload.platform) &&
              !hasGivenUp(post.post_retry, upload.platform) &&
              (!followUp || Boolean(post.container_ids?.[upload.platform as ContainerPlatform])),
          );

          if (uploads.length === 0) {
            throw new Error(`No connected platform with a rendered video for ${post.task_id}`);
          }

          if (remaining.length === 0 && abandoned.length > 0) {
            await sheetsService.givePostUp(
              post.task_id,
              done,
              `gave up on ${abandoned.map((u) => u.platform).join(', ')} after ${MAX_PLATFORM_FAILURES} failures: ${post.post_error ?? ''}`,
              post.post_retry,
              now,
            );
            givenUp += 1;
            givenUpNotes.push(
              `${post.task_id}: ${abandoned.map((u) => u.platform).join(', ')} skipped after ${MAX_PLATFORM_FAILURES} failures (${post.post_error ?? 'no reason recorded'})`,
            );
            continue;
          }

          if (remaining.length === 0) {
            await sheetsService.markPosted(post.task_id, done);
            posted += 1;
            continue;
          }

          // Each post id is written as soon as it exists, so a platform failing halfway through -
          // or the function running out of time - still leaves the earlier ones on the row and the
          // retry posts only what is missing, instead of publishing the same video twice. One
          // platform rejecting the video says nothing about the others, so all of them are attempted.
          const refs: PostedRef[] = [...done];
          let errored = false;
          let waiting = false;
          const errorNotes: string[] = [];
          const failedPlatforms: Platform[] = [];
          const transcoding: Platform[] = [];
          const limitedHere: Platform[] = [];
          for (const upload of remaining) {
            if (limitedPlatforms.has(upload.platform)) {
              limitedHere.push(upload.platform);
              // The platform already refused this run for quota or rate; the row waits for a later
              // run instead of hammering it again and counting a failure.
              waiting = true;
              continue;
            }
            try {
              refs.push({ platform: upload.platform, post_id: await upload.run() });
            } catch (uploadError) {
              const message = uploadError instanceof Error ? uploadError.message : 'Unknown error';
              if (uploadError instanceof PendingTranscodeError) {
                waiting = true;
                transcoding.push(upload.platform);
                console.log(`${post.task_id} ${upload.platform}: ${message}`);
              } else if (isPlatformLimit(message)) {
                limitedPlatforms.add(upload.platform);
                limitedHere.push(upload.platform);
                waiting = true;
                console.warn(`${post.task_id} ${upload.platform} limited, retrying later: ${message}`);
              } else {
                errored = true;
                failedPlatforms.push(upload.platform);
                errorNotes.push(`${upload.platform}: ${message}`);
                console.error(`${post.task_id} ${upload.platform} failed:`, message);
              }
              continue;
            }
            const complete = refs.length + abandoned.length === uploads.length;
            await sheetsService.markPosted(post.task_id, refs, complete ? 'Posted' : 'Error');
          }

          // Waiting on a transcode is not a failure: the row stays Pending so the next run, minutes
          // later, publishes the container it already handed over.
          let retryState = post.post_retry;
          if (followUp && transcoding.length > 0) {
            const checks = { ...(retryState?.transcode_checks ?? {}) };
            const failures = { ...(retryState?.failures ?? {}) };
            for (const platform of transcoding) {
              checks[platform] = (checks[platform] ?? 0) + 1;
              errorNotes.push(`${platform}: still transcoding (check ${checks[platform]}/${TRANSCODE_CHECKS})`);
              if (checks[platform]! < TRANSCODE_CHECKS) continue;
              // Two checks ten minutes apart are all a transcode gets: the slot loses this platform
              // rather than holding the channel into its next video.
              await sheetsService.setPlatformContainer(post.task_id, platform as ContainerPlatform, '');
              failures[platform] = { count: MAX_PLATFORM_FAILURES, at: now.toISOString() };
              errored = true;
            }
            retryState = { ...retryState, failures, transcode_checks: checks };
          }
          if (limitedHere.length > 0) {
            const waits = { ...(retryState?.limit_waits ?? {}) };
            const failures = { ...(retryState?.failures ?? {}) };
            for (const platform of limitedHere) {
              waits[platform] = (waits[platform] ?? 0) + 1;
              if (waits[platform]! < MAX_LIMIT_WAITS) continue;
              errorNotes.push(`${platform}: refused for quota/rate ${waits[platform]} times`);
              failures[platform] = { count: MAX_PLATFORM_FAILURES, at: now.toISOString() };
              errored = true;
            }
            retryState = { ...retryState, failures, limit_waits: waits };
          }
          if (errored || waiting) {
            const retry = withFailures(retryState, failedPlatforms, now);
            const settled = uploads.every(
              (upload) =>
                refs.some((ref) => ref.platform === upload.platform) || hasGivenUp(retry, upload.platform),
            );
            if (errored && settled) {
              // The platforms still failing have used up their tries; the slot ends with what went live.
              await sheetsService.givePostUp(
                post.task_id,
                refs,
                `gave up after ${MAX_PLATFORM_FAILURES} failures: ${errorNotes.join(' | ')}`,
                retry,
                now,
              );
              givenUp += 1;
              givenUpNotes.push(
                `${post.task_id}: skipped after ${MAX_PLATFORM_FAILURES} failures (${errorNotes.join(' | ')})`,
              );
              continue;
            }
            await sheetsService.markPosted(post.task_id, refs, errored ? 'Error' : 'Pending');
            if (errored || retryState !== post.post_retry) {
              await sheetsService.recordPostError(post.task_id, errorNotes.join(' | '), retry);
            }
            if (errored) failed += 1;
            else skipped += 1;
            continue;
          }
          posted += 1;
        } catch (taskError) {
          failed += 1;
          const message = taskError instanceof Error ? taskError.message : 'Unknown error';
          console.error(`Failed to post task ${post.task_id}:`, message);
          await sheetsService.updatePostStatus(post.task_id, 'Error');
          await sheetsService.recordPostError(post.task_id, message).catch(() => undefined);
        }
      }
    };

    await Promise.all(Array.from({ length: DISPATCH_CONCURRENCY }, () => worker()));
    if (givenUpNotes.length > 0) {
      await sendAlert(['Jyotish SNS skipped these posts (no further retries):', ...givenUpNotes]).catch(
        () => false,
      );
    }

    let stories: StorySweepResult | { error: string } | undefined;
    if (followUp) {
      stories = await runStorySweep(sheetsService, instagramService, facebookService, now).catch(
        (error: unknown) => ({ error: error instanceof Error ? error.message : 'Unknown error' }),
      );
    }

    return NextResponse.json({
      status: 'Dispatch completed',
      dispatch_enabled: isDispatchEnabled(),
      dispatch_languages: dispatchLanguages(),
      due: duePosts.length,
      posted,
      failed,
      skipped,
      deferred,
      given_up: givenUp,
      held: held.length,
      watchdog,
      stories,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error('Dispatch failed:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
