/**
 * Validates the 24-post interactive master pool across all 8 languages,
 * rotation schedule coverage, Threads/X length limits, topic tags, and URLs.
 */
import {
  INTERACTIVE_POST_IDS,
  INTERACTIVE_POST_META,
  INTERACTIVE_POSTS,
  renderThreadsInteractivePost,
  renderXInteractivePosts,
  TOPIC_TAGS,
} from '../src/data/interactive-posts';
import {
  getDueInteractiveSlot,
  INTERACTIVE_ROTATION_ORDER,
} from '../src/lib/interactive-schedule';
import { LANGUAGES } from '../src/lib/languages';
import { X_LANGUAGES } from '../src/services/x';

const THREADS_LIMIT = 500;
const X_WEIGHTED_LIMIT = 280;

function hasEmoji(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.codePointAt(i) ?? 0;
    if ((code >= 0x1f300 && code <= 0x1faff) || (code >= 0x2600 && code <= 0x27bf)) {
      return true;
    }
    if (code > 0xffff) i += 1;
  }
  return false;
}

function xWeightedLength(text: string): number {
  const withShortUrls = text.replace(/https?:\/\/\S+/g, 'x'.repeat(23));
  let total = 0;
  for (const ch of withShortUrls) {
    const code = ch.codePointAt(0) ?? 0;
    // Standard X weighted character rules: CJK / full-width count as 2, Latin/Arabic/ASCII as 1.
    total += code > 0x10ff ? 2 : 1;
  }
  return total;
}

const errors: string[] = [];

// 1. Check rotation order covers all 24 IDs uniquely
const rotSet = new Set(INTERACTIVE_ROTATION_ORDER);
if (INTERACTIVE_ROTATION_ORDER.length !== INTERACTIVE_POST_IDS.length || rotSet.size !== INTERACTIVE_POST_IDS.length) {
  errors.push(`INTERACTIVE_ROTATION_ORDER must contain all ${INTERACTIVE_POST_IDS.length} unique IDs`);
}

// 2. Check every language x every post
for (const lang of LANGUAGES) {
  for (const meta of INTERACTIVE_POST_META) {
    const { text, topicTag } = renderThreadsInteractivePost(lang, meta.id);
    if (!text) errors.push(`${lang}/${meta.id}: empty Threads text`);
    if (text.length > THREADS_LIMIT) {
      errors.push(`${lang}/${meta.id}: Threads text too long (${text.length} > ${THREADS_LIMIT})`);
    }
    if (hasEmoji(text)) {
      errors.push(`${lang}/${meta.id}: Threads text contains emoji`);
    }
    if (meta.patternType === 'B_LEAD' && !text.includes('https://www.libertas-jyotish.com/')) {
      errors.push(`${lang}/${meta.id}: B_LEAD missing site URL`);
    }
    if (meta.patternType !== 'B_LEAD' && /https?:\/\//.test(text)) {
      errors.push(`${lang}/${meta.id}: non-B_LEAD should not contain URL`);
    }
    if (!topicTag || topicTag.length > 50 || /[.&]/.test(topicTag)) {
      errors.push(`${lang}/${meta.id}: invalid topicTag "${topicTag}"`);
    }
  }

  for (const [pillar, tag] of Object.entries(TOPIC_TAGS[lang])) {
    if (!tag || tag.length > 50 || /[.&]/.test(tag)) {
      errors.push(`${lang}/${pillar}: invalid TOPIC_TAGS entry "${tag}"`);
    }
  }
}

// 3. Check X posts for X-enabled languages (ja, en)
for (const lang of X_LANGUAGES) {
  for (const meta of INTERACTIVE_POST_META) {
    const copy = INTERACTIVE_POSTS[lang][meta.id];
    if (!copy.xText) {
      errors.push(`X ${lang}/${meta.id}: missing xText`);
      continue;
    }
    const posts = renderXInteractivePosts(lang, meta.id);
    if (meta.patternType === 'B_LEAD' && posts.length !== 2) {
      errors.push(`X ${lang}/${meta.id}: B_LEAD must have 2 posts (root + link reply)`);
    }
    if (meta.patternType === 'C_DEEP' && posts.length !== 2) {
      errors.push(`X ${lang}/${meta.id}: C_DEEP must have 2 posts (thread)`);
    }
    if (meta.patternType === 'A_DISCOVERY' && posts.length !== 1) {
      errors.push(`X ${lang}/${meta.id}: A_DISCOVERY must have 1 post`);
    }
    if (/https?:\/\//.test(posts[0])) {
      errors.push(`X ${lang}/${meta.id}: root tweet must not contain URL`);
    }
    if (meta.patternType === 'B_LEAD' && posts[1] && !posts[1].includes('https://www.libertas-jyotish.com/')) {
      errors.push(`X ${lang}/${meta.id}: B_LEAD reply missing URL`);
    }
    posts.forEach((p, idx) => {
      const len = xWeightedLength(p);
      if (len > X_WEIGHTED_LIMIT) {
        errors.push(`X ${lang}/${meta.id} post[${idx}]: exceeds ${X_WEIGHTED_LIMIT} weighted chars (${len})`);
      }
      if (p.includes('{{url}}')) {
        errors.push(`X ${lang}/${meta.id} post[${idx}]: unreplaced {{url}} placeholder`);
      }
    });
  }
}

// 4. Sanity check schedule resolution at local 19:59 (null) vs 20:00 (due)
const jaBefore = getDueInteractiveSlot('ja', new Date('2026-12-30T10:59:00Z')); // 19:59 JST
const jaAt = getDueInteractiveSlot('ja', new Date('2026-12-30T11:00:00Z'));     // 20:00 JST
if (jaBefore !== null) errors.push('Schedule check failed: ja 19:59 JST should not be due');
if (!jaAt || jaAt.postId !== 'M01' || jaAt.issueId !== '2026-12-30:M01') {
  errors.push(`Schedule check failed: expected 2026-12-30:M01 at 20:00 JST, got ${JSON.stringify(jaAt)}`);
}

if (errors.length > 0) {
  console.error('Interactive posts check FAILED:');
  for (const err of errors) console.error(`  - ${err}`);
  process.exit(1);
}

console.log(
  `OK: validated ${INTERACTIVE_POST_META.length} posts x ${LANGUAGES.length} languages (Threads) and ${X_LANGUAGES.length} languages (X).`,
);
