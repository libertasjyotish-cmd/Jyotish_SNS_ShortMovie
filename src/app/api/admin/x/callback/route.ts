import { NextRequest, NextResponse } from 'next/server';
import { X_STATE_COOKIE, xRedirectUri } from '@/lib/x-oauth';
import { GoogleSheetsService } from '@/services/sheets';
import { exchangeXCode, fetchXMe, XLanguage } from '@/services/x';

export const dynamic = 'force-dynamic';

/** X redirects here after OAuth 2.0 consent; saves tokens + username in X_Accounts. */
export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const admin = new URL('/admin/x', req.nextUrl.origin);

  const error = params.get('error');
  if (error) {
    admin.searchParams.set('error', params.get('error_description') || error);
    return NextResponse.redirect(admin);
  }

  const code = params.get('code');
  const state = params.get('state');
  const cookieState = req.cookies.get(X_STATE_COOKIE)?.value;
  if (!code || !state) {
    admin.searchParams.set('error', 'Invalid OAuth callback parameters');
    return NextResponse.redirect(admin);
  }

  const rawLang = state.split('.')[0];
  if (rawLang !== 'ja' && rawLang !== 'en') {
    admin.searchParams.set('error', 'Invalid OAuth state language');
    return NextResponse.redirect(admin);
  }
  const lang: XLanguage = rawLang;

  try {
    const sheets = new GoogleSheetsService();
    const record = await sheets.getXAccount(lang);
    const storedState = record?.oauth_state ?? '';
    const codeVerifier = record?.code_verifier ?? '';

    if (!codeVerifier || (state !== cookieState && (!storedState || state !== storedState))) {
      admin.searchParams.set('error', 'Invalid or expired OAuth state');
      return NextResponse.redirect(admin);
    }

    const tokens = await exchangeXCode(code, xRedirectUri(), codeVerifier);
    const me = await fetchXMe(tokens.accessToken);

    const otherLang: XLanguage = lang === 'ja' ? 'en' : 'ja';
    const other = await sheets.getXAccount(otherLang);
    if (other?.x_user_id && other.x_user_id === me.id) {
      throw new Error(
        `@${me.username} is already linked to "${otherLang}"; sign in to the "${lang}" X account and retry.`,
      );
    }

    await sheets.upsertXAccount(lang, {
      x_user_id: me.id,
      username: me.username,
      access_token: tokens.accessToken,
      refresh_token: tokens.refreshToken,
      expires_at: tokens.expiresAt,
      oauth_state: '',
      code_verifier: '',
    });

    admin.searchParams.set('connected', `${lang} (@${me.username})`);
    const response = NextResponse.redirect(admin);
    response.cookies.delete(X_STATE_COOKIE);
    return response;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[x-oauth] callback failed:', message);
    admin.searchParams.set('error', message);
    return NextResponse.redirect(admin);
  }
}
