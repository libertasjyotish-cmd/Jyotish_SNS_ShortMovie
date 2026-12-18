import { NextRequest, NextResponse } from 'next/server';
import { isAdminAuthorized } from '@/lib/admin-auth';
import { isCronAuthorized } from '@/lib/auth';
import { optionalEnv } from '@/lib/env';
import { xClientCredentials } from '@/lib/x-oauth';
import { GoogleSheetsService } from '@/services/sheets';
import { X_LANGUAGES } from '@/services/x';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  if (!isAdminAuthorized(req) && !isCronAuthorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const sheets = new GoogleSheetsService();
    const accounts = await sheets.getXAccounts();
    const byLang = new Map(accounts.map((acc) => [acc.lang_code, acc]));

    return NextResponse.json({
      clientConfigured: xClientCredentials() !== null,
      dispatchEnabled: optionalEnv('X_DISPATCH_ENABLED') === 'true',
      accounts: X_LANGUAGES.map((lang) => {
        const acc = byLang.get(lang);
        return {
          lang,
          connected: Boolean(acc?.refresh_token && acc?.x_user_id),
          username: acc?.username ?? null,
          userId: acc?.x_user_id ?? null,
          expiresAt: acc?.expires_at ?? null,
        };
      }),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
