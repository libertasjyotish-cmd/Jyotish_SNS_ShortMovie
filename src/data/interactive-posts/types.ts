import { Language } from '@/lib/languages';

export const INTERACTIVE_POST_IDS = [
  'M01', 'M02', 'M03', 'M04', 'M05', 'M06',
  'M07', 'M08', 'M09', 'M10', 'M11', 'M12',
  'M13', 'M14', 'M15', 'M16', 'M17', 'M18',
  'M19', 'M20', 'M21', 'M22', 'M23', 'M24',
] as const;

export type InteractivePostId = (typeof INTERACTIVE_POST_IDS)[number];

export type InteractivePillar =
  | 'anti_passive'
  | 'sidereal_diff'
  | 'career_50s'
  | 'karma_wave_pair';

export type InteractiveHookType =
  | 'contrarian'
  | 'binary_choice'
  | 'observation'
  | 'structure';

export type InteractivePatternType = 'A_DISCOVERY' | 'B_LEAD' | 'C_DEEP';

export type InteractiveLinkPath =
  | ''
  | 'tools/moon-sign.html'
  | 'tools/dasha.html'
  | 'tools/nakshatra.html'
  | 'compat.html';

export interface InteractivePostMeta {
  id: InteractivePostId;
  pillar: InteractivePillar;
  hookType: InteractiveHookType;
  patternType: InteractivePatternType;
  /** Relative path under `/{lang}/`; present only on `B_LEAD` posts. */
  linkPath?: InteractiveLinkPath;
}

export interface InteractivePostCopy {
  /** Complete Threads post body (for B_LEAD, `{{url}}` is appended automatically). */
  threadsText: string;
  /** Shortened X root tweet (<= 280 weighted chars). Required for X-enabled languages (`ja`, `en`). */
  xText?: string;
  /** Optional X 2nd post (self-reply). For B_LEAD, may contain `{{url}}` placeholder. */
  xReplyText?: string;
}

export type LanguagePostPool = Record<InteractivePostId, InteractivePostCopy>;

export const INTERACTIVE_POST_META: readonly InteractivePostMeta[] = [
  // 1. anti_passive
  { id: 'M01', pillar: 'anti_passive', hookType: 'contrarian', patternType: 'A_DISCOVERY' },
  { id: 'M02', pillar: 'anti_passive', hookType: 'binary_choice', patternType: 'A_DISCOVERY' },
  { id: 'M03', pillar: 'anti_passive', hookType: 'observation', patternType: 'A_DISCOVERY' },
  { id: 'M04', pillar: 'anti_passive', hookType: 'structure', patternType: 'A_DISCOVERY' },
  { id: 'M05', pillar: 'anti_passive', hookType: 'contrarian', patternType: 'B_LEAD', linkPath: '' },
  { id: 'M06', pillar: 'anti_passive', hookType: 'structure', patternType: 'C_DEEP' },
  // 2. sidereal_diff
  { id: 'M07', pillar: 'sidereal_diff', hookType: 'contrarian', patternType: 'A_DISCOVERY' },
  { id: 'M08', pillar: 'sidereal_diff', hookType: 'binary_choice', patternType: 'A_DISCOVERY' },
  { id: 'M09', pillar: 'sidereal_diff', hookType: 'observation', patternType: 'A_DISCOVERY' },
  { id: 'M10', pillar: 'sidereal_diff', hookType: 'structure', patternType: 'A_DISCOVERY' },
  { id: 'M11', pillar: 'sidereal_diff', hookType: 'contrarian', patternType: 'B_LEAD', linkPath: 'tools/moon-sign.html' },
  { id: 'M12', pillar: 'sidereal_diff', hookType: 'structure', patternType: 'C_DEEP' },
  // 3. career_50s
  { id: 'M13', pillar: 'career_50s', hookType: 'observation', patternType: 'A_DISCOVERY' },
  { id: 'M14', pillar: 'career_50s', hookType: 'contrarian', patternType: 'A_DISCOVERY' },
  { id: 'M15', pillar: 'career_50s', hookType: 'binary_choice', patternType: 'A_DISCOVERY' },
  { id: 'M16', pillar: 'career_50s', hookType: 'structure', patternType: 'A_DISCOVERY' },
  { id: 'M17', pillar: 'career_50s', hookType: 'observation', patternType: 'B_LEAD', linkPath: 'tools/dasha.html' },
  { id: 'M18', pillar: 'career_50s', hookType: 'structure', patternType: 'C_DEEP' },
  // 4. karma_wave_pair
  { id: 'M19', pillar: 'karma_wave_pair', hookType: 'structure', patternType: 'A_DISCOVERY' },
  { id: 'M20', pillar: 'karma_wave_pair', hookType: 'contrarian', patternType: 'A_DISCOVERY' },
  { id: 'M21', pillar: 'karma_wave_pair', hookType: 'observation', patternType: 'A_DISCOVERY' },
  { id: 'M22', pillar: 'karma_wave_pair', hookType: 'structure', patternType: 'B_LEAD', linkPath: 'tools/nakshatra.html' },
  { id: 'M23', pillar: 'karma_wave_pair', hookType: 'observation', patternType: 'B_LEAD', linkPath: 'compat.html' },
  { id: 'M24', pillar: 'karma_wave_pair', hookType: 'structure', patternType: 'C_DEEP' },
];

export const TOPIC_TAGS: Record<Language, Record<InteractivePillar, string>> = {
  ja: {
    anti_passive: 'インド占星術',
    sidereal_diff: '月星座',
    career_50s: 'ダシャー',
    karma_wave_pair: 'ナクシャトラ',
  },
  en: {
    anti_passive: 'Vedic Astrology',
    sidereal_diff: 'Sidereal Astrology',
    career_50s: 'Vedic Dasha',
    karma_wave_pair: 'Jyotish',
  },
  es: {
    anti_passive: 'Astrología Védica',
    sidereal_diff: 'Signo Lunar',
    career_50s: 'Jyotish',
    karma_wave_pair: 'Nakshatra',
  },
  pt: {
    anti_passive: 'Astrologia Védica',
    sidereal_diff: 'Signo Lunar',
    career_50s: 'Jyotish',
    karma_wave_pair: 'Nakshatra',
  },
  id: {
    anti_passive: 'Astrologi Veda',
    sidereal_diff: 'Zodiak Bulan',
    career_50s: 'Jyotish',
    karma_wave_pair: 'Nakshatra',
  },
  ar: {
    anti_passive: 'التنجيم الفيدي',
    sidereal_diff: 'البرج القمري',
    career_50s: 'جيوتش',
    karma_wave_pair: 'ناكشاترا',
  },
  fr: {
    anti_passive: 'Astrologie Védique',
    sidereal_diff: 'Signe Lunaire',
    career_50s: 'Jyotish',
    karma_wave_pair: 'Nakshatra',
  },
  de: {
    anti_passive: 'Vedische Astrologie',
    sidereal_diff: 'Mondzeichen',
    career_50s: 'Jyotish',
    karma_wave_pair: 'Nakshatra',
  },
};
