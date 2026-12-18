import { createHash, randomUUID, timingSafeEqual } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { adminTokenMatches, isAdminAuthorized } from '@/lib/admin-auth';
import { isCronAuthorized } from '@/lib/auth';
import { generatePkcePair, X_STATE_COOKIE, xRedirectUri } from '@/lib/x-oauth';
import { GoogleSheetsService } from '@/services/sheets';
import { xAuthorizeUrl, XLanguage } from '@/services/x';

export const dynamic = 'force-dynamic';

const LAUNCH_TTL_MS = 15 * 60 * 1000;

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/** Starts the X OAuth 2.0 PKCE consent flow for ja or en. */
export async function GET(req: NextRequest) {
  const rawLang = req.nextUrl.searchParams.get('lang') ?? 'ja';
  if (rawLang !== 'ja' && rawLang !== 'en') {
    return NextResponse.json({ error: 'Unsupported lang (expected ja or en)' }, { status: 400 });
  }
  const lang: XLanguage = rawLang;

  const launch = req.nextUrl.searchParams.get('launch') ?? '';
  if (launch) {
    try {
      const sheets = new GoogleSheetsService();
      const record = await sheets.getXAccount(lang);
      const storedState = record?.oauth_state ?? '';
      const codeVerifier = record?.code_verifier ?? '';
      const updatedMs = record?.updated_at ? Date.parse(record.updated_at) : 0;
      const fresh = Number.isFinite(updatedMs) && Date.now() - updatedMs <= LAUNCH_TTL_MS;
      if (!storedState || !codeVerifier || !fresh || !safeEqual(launch, storedState)) {
        return NextResponse.json({ error: 'Invalid or expired launch link' }, { status: 401 });
      }
      const challenge = createHash('sha256').update(codeVerifier).digest('base64url');
      const authorizeUrl = xAuthorizeUrl(xRedirectUri(), storedState, challenge);
      const response = NextResponse.redirect(authorizeUrl);
      response.cookies.set(X_STATE_COOKIE, storedState, {
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        maxAge: 600,
        path: '/',
      });
      return response;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      return NextResponse.json({ error: message }, { status: 500 });
    }
  }

  const token = req.nextUrl.searchParams.get('token') ?? '';
  if (!isAdminAuthorized(req) && !adminTokenMatches(token) && !isCronAuthorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const state = `${lang}.${randomUUID()}`;
  const { verifier, challenge } = generatePkcePair();

  try {
    const sheets = new GoogleSheetsService();
    await sheets.upsertXAccount(lang, {
      oauth_state: state,
      code_verifier: verifier,
    });
    const authorizeUrl = xAuthorizeUrl(xRedirectUri(), state, challenge);
    const response = NextResponse.redirect(authorizeUrl);
    response.cookies.set(X_STATE_COOKIE, state, {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      maxAge: 600,
      path: '/',
    });
    return response;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
