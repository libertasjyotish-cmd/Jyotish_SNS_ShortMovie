import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { adminTokenMatches, isAdminAuthorized } from '@/lib/admin-auth';
import { isCronAuthorized } from '@/lib/auth';
import { generatePkcePair, X_STATE_COOKIE, xRedirectUri } from '@/lib/x-oauth';
import { GoogleSheetsService } from '@/services/sheets';
import { xAuthorizeUrl, XLanguage } from '@/services/x';

export const dynamic = 'force-dynamic';

/** Starts the X OAuth 2.0 PKCE consent flow for ja or en. */
export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('token') ?? '';
  if (!isAdminAuthorized(req) && !adminTokenMatches(token) && !isCronAuthorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const rawLang = req.nextUrl.searchParams.get('lang') ?? 'ja';
  if (rawLang !== 'ja' && rawLang !== 'en') {
    return NextResponse.json({ error: 'Unsupported lang (expected ja or en)' }, { status: 400 });
  }
  const lang: XLanguage = rawLang;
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
