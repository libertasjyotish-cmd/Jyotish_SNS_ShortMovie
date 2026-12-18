import crypto from 'crypto';
import { optionalEnv, requireEnv } from './env';

export const X_STATE_COOKIE = 'x_oauth_state';
const DEFAULT_BASE_URL = 'https://jyotish-sns-short-movie.vercel.app';

export interface XClientCredentials {
  clientId: string;
  clientSecret: string;
}

export function xClientCredentials(): XClientCredentials | null {
  const clientId = optionalEnv('X_CLIENT_ID');
  const clientSecret = optionalEnv('X_CLIENT_SECRET');
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

export function requireXClientCredentials(): XClientCredentials {
  return {
    clientId: requireEnv('X_CLIENT_ID'),
    clientSecret: requireEnv('X_CLIENT_SECRET'),
  };
}

export function xRedirectUri(): string {
  const base = (optionalEnv('PUBLIC_BASE_URL') ?? DEFAULT_BASE_URL).replace(/\/$/, '');
  return `${base}/api/admin/x/callback`;
}

export function generatePkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}
