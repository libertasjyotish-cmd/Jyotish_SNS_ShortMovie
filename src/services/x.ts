import { requireXClientCredentials } from '@/lib/x-oauth';

const AUTHORIZE_URL = 'https://x.com/i/oauth2/authorize';
const TOKEN_URL = 'https://api.x.com/2/oauth2/token';
const USERS_ME_URL = 'https://api.x.com/2/users/me';
const MEDIA_UPLOAD_URL = 'https://api.x.com/2/media/upload';
const TWEETS_URL = 'https://api.x.com/2/tweets';
const FETCH_TIMEOUT_MS = 20_000;

export const X_SCOPES = 'tweet.read tweet.write users.read media.write offline.access';

export type XLanguage = 'ja' | 'en';
export const X_LANGUAGES: readonly XLanguage[] = ['ja', 'en'];

export interface XTokenBundle {
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
}

export interface XUserProfile {
  id: string;
  username: string;
  name: string;
}

export function xAuthorizeUrl(redirectUri: string, state: string, codeChallenge: string): string {
  const { clientId } = requireXClientCredentials();
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: X_SCOPES,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });
  return `${AUTHORIZE_URL}?${params.toString()}`;
}

function basicAuthHeader(): string {
  const { clientId, clientSecret } = requireXClientCredentials();
  return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
}

async function requestToken(params: Record<string, string>): Promise<XTokenBundle> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: basicAuthHeader(),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams(params).toString(),
    cache: 'no-store',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const payload = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !payload.access_token || !payload.refresh_token) {
    const msg = payload.error_description || payload.error || `HTTP ${res.status}`;
    throw new Error(`X OAuth token error (${res.status}): ${msg}`);
  }
  const expiresInSec = typeof payload.expires_in === 'number' ? payload.expires_in : 7200;
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token,
    expiresAt: new Date(Date.now() + expiresInSec * 1000).toISOString(),
  };
}

export async function exchangeXCode(
  code: string,
  redirectUri: string,
  codeVerifier: string,
): Promise<XTokenBundle> {
  return requestToken({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    code_verifier: codeVerifier,
  });
}

export async function refreshXToken(refreshToken: string): Promise<XTokenBundle> {
  return requestToken({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });
}

export async function fetchXMe(accessToken: string): Promise<XUserProfile> {
  const res = await fetch(USERS_ME_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const payload = (await res.json()) as {
    data?: { id?: string; username?: string; name?: string };
    detail?: string;
    title?: string;
  };
  if (!res.ok || !payload.data?.id || !payload.data?.username) {
    const msg = payload.detail || payload.title || `HTTP ${res.status}`;
    throw new Error(`X users/me error (${res.status}): ${msg}`);
  }
  return {
    id: payload.data.id,
    username: payload.data.username,
    name: payload.data.name ?? payload.data.username,
  };
}

function guessMediaType(imageUrl: string, headerType: string | null): string {
  const clean = (headerType ?? '').split(';')[0].trim().toLowerCase();
  if (clean === 'image/png' || clean === 'image/jpeg' || clean === 'image/webp' || clean === 'image/gif') {
    return clean;
  }
  if (/\.png(\?|$)/i.test(imageUrl)) return 'image/png';
  if (/\.webp(\?|$)/i.test(imageUrl)) return 'image/webp';
  return 'image/jpeg';
}

export class XService {
  async uploadMedia(accessToken: string, imageUrl: string): Promise<string> {
    const imgRes = await fetch(imageUrl, {
      cache: 'no-store',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!imgRes.ok) {
      throw new Error(`Failed to fetch image (${imgRes.status}): ${imageUrl}`);
    }
    const base64 = Buffer.from(await imgRes.arrayBuffer()).toString('base64');
    const mediaType = guessMediaType(imageUrl, imgRes.headers.get('content-type'));

    const res = await fetch(MEDIA_UPLOAD_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        media: base64,
        media_category: 'tweet_image',
        media_type: mediaType,
      }),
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
      throw new Error(`X v2 media upload error (${res.status}): ${msg}`);
    }
    return payload.data.id;
  }

  async postTweet(
    accessToken: string,
    params: { text: string; mediaId?: string; replyToId?: string },
  ): Promise<string> {
    const body: Record<string, unknown> = { text: params.text };
    if (params.mediaId) body.media = { media_ids: [params.mediaId] };
    if (params.replyToId) body.reply = { in_reply_to_tweet_id: params.replyToId };

    const res = await fetch(TWEETS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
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

  /** Publishes a text-only tweet or self-reply thread (no media upload). */
  async publishTextThread(
    accessToken: string,
    posts: string[],
  ): Promise<{ tweetIds: string[]; replyError?: string }> {
    if (posts.length === 0) throw new Error('X text thread has no posts');
    const firstId = await this.postTweet(accessToken, { text: posts[0] });
    const tweetIds = [firstId];
    let prevId = firstId;
    for (let i = 1; i < posts.length; i += 1) {
      try {
        const nextId = await this.postTweet(accessToken, {
          text: posts[i],
          replyToId: prevId,
        });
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

  /** Publishes an image tweet followed by self-reply thread posts. */
  async publishThread(
    accessToken: string,
    params: { imageUrl: string; posts: string[] },
  ): Promise<{ tweetIds: string[]; replyError?: string }> {
    if (params.posts.length === 0) throw new Error('X thread has no posts');
    const mediaId = await this.uploadMedia(accessToken, params.imageUrl);
    const firstId = await this.postTweet(accessToken, { text: params.posts[0], mediaId });
    const tweetIds = [firstId];
    let prevId = firstId;
    for (let i = 1; i < params.posts.length; i += 1) {
      try {
        const nextId = await this.postTweet(accessToken, {
          text: params.posts[i],
          replyToId: prevId,
        });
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
