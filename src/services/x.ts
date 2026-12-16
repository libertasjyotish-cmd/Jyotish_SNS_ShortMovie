import crypto from 'crypto';
import { optionalEnv } from '@/lib/env';

const MEDIA_UPLOAD_URL = 'https://upload.twitter.com/1.1/media/upload.json';
const TWEETS_URL = 'https://api.x.com/2/tweets';
const FETCH_TIMEOUT_MS = 20_000;

export type XLanguage = 'ja' | 'en';
export const X_LANGUAGES: readonly XLanguage[] = ['ja', 'en'];

export interface XCredentials {
  apiKey: string;
  apiSecret: string;
  accessToken: string;
  accessSecret: string;
}

export function xCredentialsFor(lang: XLanguage): XCredentials | null {
  const prefix = `X_${lang.toUpperCase()}`;
  const apiKey = optionalEnv(`${prefix}_API_KEY`);
  const apiSecret = optionalEnv(`${prefix}_API_SECRET`);
  const accessToken = optionalEnv(`${prefix}_ACCESS_TOKEN`);
  const accessSecret = optionalEnv(`${prefix}_ACCESS_SECRET`);
  if (!apiKey || !apiSecret || !accessToken || !accessSecret) return null;
  return { apiKey, apiSecret, accessToken, accessSecret };
}

function percentEncode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function oauthHeader(
  method: string,
  url: string,
  creds: XCredentials,
  bodyParams?: Record<string, string>,
): string {
  const oauthParams: Record<string, string> = {
    oauth_consumer_key: creds.apiKey,
    oauth_nonce: crypto.randomBytes(16).toString('hex'),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: String(Math.floor(Date.now() / 1000)),
    oauth_token: creds.accessToken,
    oauth_version: '1.0',
  };

  const allParams: [string, string][] = Object.entries({
    ...oauthParams,
    ...(bodyParams ?? {}),
  }).map(([k, v]) => [percentEncode(k), percentEncode(v)]);
  allParams.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));

  const paramString = allParams.map(([k, v]) => `${k}=${v}`).join('&');
  const baseString = [method.toUpperCase(), percentEncode(url), percentEncode(paramString)].join(
    '&',
  );
  const signingKey = `${percentEncode(creds.apiSecret)}&${percentEncode(creds.accessSecret)}`;
  const signature = crypto.createHmac('sha1', signingKey).update(baseString).digest('base64');

  const headerEntries = Object.entries({ ...oauthParams, oauth_signature: signature })
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${percentEncode(k)}="${percentEncode(v)}"`)
    .join(', ');
  return `OAuth ${headerEntries}`;
}

export class XService {
  async uploadMedia(creds: XCredentials, imageUrl: string): Promise<string> {
    const imgRes = await fetch(imageUrl, {
      cache: 'no-store',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!imgRes.ok) {
      throw new Error(`Failed to fetch image (${imgRes.status}): ${imageUrl}`);
    }
    const base64 = Buffer.from(await imgRes.arrayBuffer()).toString('base64');
    const bodyParams = { media_data: base64 };
    const auth = oauthHeader('POST', MEDIA_UPLOAD_URL, creds, bodyParams);

    const res = await fetch(MEDIA_UPLOAD_URL, {
      method: 'POST',
      headers: {
        Authorization: auth,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(bodyParams).toString(),
      cache: 'no-store',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const payload = (await res.json()) as {
      media_id_string?: string;
      errors?: { message?: string }[];
      error?: string;
    };
    if (!res.ok || !payload.media_id_string) {
      const msg = payload.errors?.[0]?.message || payload.error || `HTTP ${res.status}`;
      throw new Error(`X media upload error (${res.status}): ${msg}`);
    }
    return payload.media_id_string;
  }

  async postTweet(
    creds: XCredentials,
    params: { text: string; mediaId?: string; replyToId?: string },
  ): Promise<string> {
    const body: Record<string, unknown> = { text: params.text };
    if (params.mediaId) body.media = { media_ids: [params.mediaId] };
    if (params.replyToId) body.reply = { in_reply_to_tweet_id: params.replyToId };

    const auth = oauthHeader('POST', TWEETS_URL, creds);
    const res = await fetch(TWEETS_URL, {
      method: 'POST',
      headers: {
        Authorization: auth,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const payload = (await res.json()) as {
      data?: { id?: string };
      detail?: string;
      title?: string;
      errors?: { message?: string }[];
    };
    if (!res.ok || !payload.data?.id) {
      const msg =
        payload.detail || payload.errors?.[0]?.message || payload.title || `HTTP ${res.status}`;
      throw new Error(`X post error (${res.status}): ${msg}`);
    }
    return payload.data.id;
  }

  /** Publishes an image tweet followed by self-reply thread posts. */
  async publishThread(
    creds: XCredentials,
    params: { imageUrl: string; posts: string[] },
  ): Promise<{ tweetIds: string[]; replyError?: string }> {
    if (params.posts.length === 0) throw new Error('X thread has no posts');
    const mediaId = await this.uploadMedia(creds, params.imageUrl);
    const firstId = await this.postTweet(creds, { text: params.posts[0], mediaId });
    const tweetIds = [firstId];
    let prevId = firstId;
    for (let i = 1; i < params.posts.length; i += 1) {
      try {
        const nextId = await this.postTweet(creds, { text: params.posts[i], replyToId: prevId });
        tweetIds.push(nextId);
        prevId = nextId;
      } catch (error) {
        return {
          tweetIds,
          replyError: error instanceof Error ? error.message : 'Unknown reply error',
        };
      }
    }
    return { tweetIds };
  }
}
