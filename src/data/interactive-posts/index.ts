import { SITE_URL } from '@/lib/cta';
import { Language } from '@/lib/languages';
import { AR_INTERACTIVE_POSTS } from './ar';
import { DE_INTERACTIVE_POSTS } from './de';
import { EN_INTERACTIVE_POSTS } from './en';
import { ES_INTERACTIVE_POSTS } from './es';
import { FR_INTERACTIVE_POSTS } from './fr';
import { ID_INTERACTIVE_POSTS } from './id';
import { JA_INTERACTIVE_POSTS } from './ja';
import { PT_INTERACTIVE_POSTS } from './pt';
import {
  INTERACTIVE_POST_META,
  InteractivePostId,
  InteractivePostMeta,
  LanguagePostPool,
  TOPIC_TAGS,
} from './types';

export * from './types';

export const INTERACTIVE_POSTS: Record<Language, LanguagePostPool> = {
  ja: JA_INTERACTIVE_POSTS,
  en: EN_INTERACTIVE_POSTS,
  es: ES_INTERACTIVE_POSTS,
  pt: PT_INTERACTIVE_POSTS,
  id: ID_INTERACTIVE_POSTS,
  ar: AR_INTERACTIVE_POSTS,
  fr: FR_INTERACTIVE_POSTS,
  de: DE_INTERACTIVE_POSTS,
};

const META_BY_ID = new Map<InteractivePostId, InteractivePostMeta>(
  INTERACTIVE_POST_META.map((meta) => [meta.id, meta]),
);

export function getInteractivePostMeta(postId: InteractivePostId): InteractivePostMeta {
  const meta = META_BY_ID.get(postId);
  if (!meta) throw new Error(`Unknown interactive post ID: ${postId}`);
  return meta;
}

export function buildInteractiveUrl(
  lang: Language,
  postId: InteractivePostId,
  platform: 'threads' | 'x',
): string | undefined {
  const meta = getInteractivePostMeta(postId);
  if (meta.linkPath === undefined) return undefined;
  const path = meta.linkPath ? `/${lang}/${meta.linkPath}` : `/${lang}/`;
  return `${SITE_URL}${path}?utm_source=${platform}&utm_medium=social&utm_campaign=interactive&utm_content=${postId}`;
}

export function renderThreadsInteractivePost(
  lang: Language,
  postId: InteractivePostId,
): { text: string; topicTag: string } {
  const meta = getInteractivePostMeta(postId);
  const copy = INTERACTIVE_POSTS[lang][postId];
  const url = buildInteractiveUrl(lang, postId, 'threads');
  const text = url ? `${copy.threadsText.trim()}\n\n${url}` : copy.threadsText.trim();
  const topicTag = TOPIC_TAGS[lang][meta.pillar];
  return { text, topicTag };
}

export function renderXInteractivePosts(
  lang: 'ja' | 'en',
  postId: InteractivePostId,
): string[] {
  const copy = INTERACTIVE_POSTS[lang][postId];
  const root = (copy.xText ?? copy.threadsText).trim();
  const url = buildInteractiveUrl(lang, postId, 'x');
  if (!copy.xReplyText) {
    return [root];
  }
  const reply = url
    ? copy.xReplyText.replace(/\{\{url\}\}/g, url).trim()
    : copy.xReplyText.trim();
  return [root, reply];
}
