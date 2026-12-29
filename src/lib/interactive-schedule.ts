import { InteractivePostId } from '@/data/interactive-posts/types';
import { Language } from '@/lib/languages';
import { AUDIENCE_MARKETS } from '@/lib/schedule';

/**
 * 24-day deterministic rotation order.
 * Groups A_DISCOVERY -> B_LEAD -> C_DEEP chains across all 4 pillars first (days 0..11),
 * followed by the remaining A_DISCOVERY + B_LEAD entries interleaved so no pillar repeats
 * back-to-back outside an intentional 3-day chain.
 */
export const INTERACTIVE_ROTATION_ORDER: readonly InteractivePostId[] = [
  // Days 0..2: anti_passive 3-post chain (A -> B -> C)
  'M01', 'M05', 'M06',
  // Days 3..5: sidereal_diff 3-post chain (A -> B -> C)
  'M07', 'M11', 'M12',
  // Days 6..8: career_50s 3-post chain (A -> B -> C)
  'M13', 'M17', 'M18',
  // Days 9..11: karma_wave_pair 3-post chain (A -> B -> C)
  'M19', 'M22', 'M24',
  // Days 12..23: interleaved discovery + M23 compatibility lead
  'M02', 'M08', 'M23',
  'M14', 'M20', 'M03',
  'M09', 'M15', 'M21',
  'M04', 'M10', 'M16',
];

/** Local posting hour (20:00 wall-clock in each language's primary market). */
export const INTERACTIVE_POST_LOCAL_HOUR = 20;

/** Epoch UTC day (2026-12-30) so day 0 starts cleanly on M01. */
const EPOCH_DAY_NUMBER = Math.floor(Date.UTC(2026, 11, 30) / 86_400_000);

export interface LocalWallClock {
  dateStr: string; // YYYY-MM-DD
  hour: number;    // 0..23
  dayNumber: number;
}

export function getLocalWallClock(lang: Language, now: Date): LocalWallClock {
  const timeZone = AUDIENCE_MARKETS[lang][0];
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);

  const get = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((p) => p.type === type)?.value ?? '0');

  const year = get('year');
  const month = get('month');
  const day = get('day');
  const hour = get('hour') % 24;
  const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const dayNumber = Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
  return { dateStr, hour, dayNumber };
}

export interface DueInteractiveSlot {
  postId: InteractivePostId;
  localDate: string;
  issueId: string;
}

/**
 * Returns today's interactive post slot once the market reaches `INTERACTIVE_POST_LOCAL_HOUR` (20:00),
 * or `null` earlier in the local day.
 */
export function getDueInteractiveSlot(lang: Language, now: Date): DueInteractiveSlot | null {
  const { dateStr, hour, dayNumber } = getLocalWallClock(lang, now);
  if (hour < INTERACTIVE_POST_LOCAL_HOUR) return null;
  const len = INTERACTIVE_ROTATION_ORDER.length;
  const idx = (((dayNumber - EPOCH_DAY_NUMBER) % len) + len) % len;
  const postId = INTERACTIVE_ROTATION_ORDER[idx];
  return {
    postId,
    localDate: dateStr,
    issueId: `${dateStr}:${postId}`,
  };
}
