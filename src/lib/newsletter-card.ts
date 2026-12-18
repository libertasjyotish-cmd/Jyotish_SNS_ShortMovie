import { optionalEnv } from '@/lib/env';

const DEFAULT_BASE_URL = 'https://jyotish-sns-short-movie.vercel.app';

export interface NewsletterCardCopy {
  kicker: string;
  title: string;
  hook: string;
}

function cleanLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function firstSentence(text: string, maxLen: number): string {
  const clean = cleanLine(text);
  if (clean.length <= maxLen) return clean;
  const match = clean.match(/^.+?[。！？?!.](?=\s|$)/);
  if (match && match[0].length <= maxLen) return match[0].trim();
  const slice = clean.slice(0, maxLen - 1).trimEnd();
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace > maxLen * 0.65 ? slice.slice(0, lastSpace) : slice;
  return `${cut.trimEnd()}…`;
}

/**
 * Extracts a 3-part card headline from the newsletter's postText:
 *   line 1 -> kicker (e.g. "✦ 今週の空 ・ 12月19日〜12月25日")
 *   line 2 -> title  (e.g. "1月12日（火）｜火星が獅子座で逆行")
 *   line 3 -> hook   (e.g. "焦って動いて、空回りしていませんか？")
 */
export function parseNewsletterCardCopy(postText?: string): NewsletterCardCopy | null {
  if (!postText) return null;
  const lines = postText
    .split('\n')
    .map(cleanLine)
    .filter(Boolean);
  if (lines.length === 0) return null;
  if (lines.length === 1) {
    return { kicker: '✦ LIBERTAS JYOTISH', title: firstSentence(lines[0], 60), hook: '' };
  }
  const kicker = lines[0].slice(0, 80);
  const title = firstSentence(lines[1], 72);
  const hook = lines[2] ? firstSentence(lines[2], 96) : '';
  return { kicker, title, hook };
}

/** Builds a public PNG card URL rendered by /api/newsletter-card; falls back to raw imageUrl if copy is missing. */
export function buildNewsletterCardUrl(params: {
  bgImageUrl: string;
  postText?: string;
  lang: string;
}): string {
  const copy = parseNewsletterCardCopy(params.postText);
  if (!copy || !copy.title) return params.bgImageUrl;
  const base = (optionalEnv('PUBLIC_BASE_URL') ?? DEFAULT_BASE_URL).replace(/\/$/, '');
  const query = new URLSearchParams({
    bg: params.bgImageUrl,
    kicker: copy.kicker,
    title: copy.title,
    hook: copy.hook,
    lang: params.lang,
  });
  return `${base}/api/newsletter-card?${query.toString()}`;
}
