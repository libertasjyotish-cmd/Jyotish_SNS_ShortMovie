/* eslint-disable @next/next/no-img-element */
import { ImageResponse } from 'next/og';
import { NextRequest, NextResponse } from 'next/server';
import { verifyNewsletterCardSignature } from '@/lib/newsletter-card';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED_BG_HOSTS = new Set(['www.libertas-jyotish.com', 'libertas-jyotish.com']);

const FONT_FAMILIES: Record<string, { family: string; cssName: string }> = {
  ja: { family: 'Noto Sans JP', cssName: 'Noto+Sans+JP:wght@700' },
  ar: { family: 'Noto Sans Arabic', cssName: 'Noto+Sans+Arabic:wght@700' },
  default: { family: 'Noto Sans', cssName: 'Noto+Sans:wght@700' },
};

function safeBgUrl(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' || !ALLOWED_BG_HOSTS.has(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

async function fetchSubsetFont(lang: string, text: string): Promise<{ name: string; data: ArrayBuffer } | null> {
  const spec = FONT_FAMILIES[lang] ?? FONT_FAMILIES.default;
  const uniqueChars = Array.from(new Set(text)).join('').slice(0, 400);
  if (!uniqueChars) return null;
  try {
    const cssUrl = `https://fonts.googleapis.com/css2?family=${spec.cssName}&text=${encodeURIComponent(uniqueChars)}`;
    const cssRes = await fetch(cssUrl, {
      headers: {
        // Older Safari/curl UA makes Google Fonts serve TTF/OTF that Satori supports cleanly.
        'User-Agent': 'Mozilla/5.0 (Macintosh; U; Intel Mac OS X 10_6_8; de-at) AppleWebKit/533.21.1 (KHTML, like Gecko) Version/5.0.5 Safari/533.21.1',
      },
      signal: AbortSignal.timeout(8_000),
    });
    if (!cssRes.ok) return null;
    const css = await cssRes.text();
    const match = css.match(/src:\s*url\((https:\/\/[^)]+)\)\s*format\(['"](?:truetype|opentype)['"]\)/);
    if (!match) return null;
    const fontRes = await fetch(match[1], { signal: AbortSignal.timeout(8_000) });
    if (!fontRes.ok) return null;
    return { name: spec.family, data: await fontRes.arrayBuffer() };
  } catch {
    return null;
  }
}

async function fetchBgDataUri(url: string | null): Promise<string | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') ?? 'image/jpeg').split(';')[0].trim();
    const buf = Buffer.from(await res.arrayBuffer());
    return `data:${contentType};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

function sanitizeCardText(text: string): string {
  return text
    .replace(/[✦✧★☆]/g, '')
    .replace(/｜/g, ' | ')
    .replace(/\s+/g, ' ')
    .trim();
}

function StarIcon({ size = 20, color = '#e8c66a' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
      <path d="M12 2L14.5 9.5L22 12L14.5 14.5L12 22L9.5 14.5L2 12L9.5 9.5L12 2Z" />
    </svg>
  );
}

export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const rawLang = params.get('lang') ?? 'ja';
  const rawBg = params.get('bg') ?? '';
  const rawKicker = params.get('kicker') ?? '';
  const rawTitle = params.get('title') ?? '';
  const rawHook = params.get('hook') ?? '';

  if (
    !verifyNewsletterCardSignature(
      { bg: rawBg, kicker: rawKicker, title: rawTitle, hook: rawHook, lang: rawLang },
      params.get('sig'),
    )
  ) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 403 });
  }

  const lang = rawLang.slice(0, 5).toLowerCase();
  const kicker = sanitizeCardText((rawKicker || 'LIBERTAS JYOTISH').slice(0, 80));
  const title = sanitizeCardText((rawTitle || 'Libertas Jyotish').slice(0, 90));
  const hook = sanitizeCardText(rawHook.slice(0, 120));
  const bgUrl = safeBgUrl(rawBg || null);
  const isRtl = lang === 'ar';

  const brandFooter = 'LIBERTAS JYOTISH';
  const siteFooter = 'libertas-jyotish.com';
  const allText = `${kicker}${title}${hook}${brandFooter}${siteFooter}`;

  const [font, bgDataUri] = await Promise.all([
    fetchSubsetFont(lang, allText),
    fetchBgDataUri(bgUrl),
  ]);

  const titleFontSize =
    title.length > 48 ? 46 : title.length > 34 ? 52 : title.length > 22 ? 58 : 64;
  const hookFontSize = hook.length > 70 ? 32 : hook.length > 48 ? 36 : 42;

  const response = new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          backgroundColor: '#f6efe0',
          color: '#1c2238',
          fontFamily: font ? `"${font.name}", sans-serif` : 'sans-serif',
        }}
      >
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            width: '1144px',
            height: '1144px',
            margin: '28px',
            padding: '44px 52px 38px 52px',
            border: '2px solid #c9a45c',
            backgroundColor: '#fbf7ee',
            direction: isRtl ? 'rtl' : 'ltr',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                padding: '12px 28px',
                borderRadius: '999px',
                backgroundColor: '#1f2b4d',
                color: '#f7e5b4',
                fontSize: '28px',
                fontWeight: 700,
                letterSpacing: '0.03em',
              }}
            >
              <StarIcon size={22} color="#f0c869" />
              <span>{kicker}</span>
            </div>
          </div>

          {bgDataUri ? (
            <div
              style={{
                display: 'flex',
                width: '100%',
                height: '380px',
                flexShrink: 0,
                marginTop: '20px',
                borderRadius: '20px',
                overflow: 'hidden',
                border: '1.5px solid #d7c39a',
              }}
            >
              <img
                src={bgDataUri}
                alt=""
                style={{
                  width: '100%',
                  height: '100%',
                  objectFit: 'cover',
                }}
              />
            </div>
          ) : null}

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '18px',
              marginTop: '28px',
              marginBottom: 'auto',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                fontSize: `${titleFontSize}px`,
                fontWeight: 700,
                lineHeight: 1.26,
                color: '#111827',
              }}
            >
              {title}
            </div>

            <div
              style={{
                width: '104px',
                height: '6px',
                borderRadius: '4px',
                backgroundColor: '#b8862b',
              }}
            />

            {hook ? (
              <div
                style={{
                  fontSize: `${hookFontSize}px`,
                  fontWeight: 700,
                  lineHeight: 1.42,
                  color: '#2d251b',
                }}
              >
                {hook}
              </div>
            ) : null}
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              borderTop: '1.5px solid #dfd0b0',
              paddingTop: '20px',
              marginTop: '20px',
              fontSize: '26px',
              fontWeight: 700,
              color: '#8f651d',
              letterSpacing: '0.08em',
            }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <StarIcon size={19} color="#b8862b" />
              <span>{brandFooter}</span>
            </span>
            <span style={{ color: '#6b5e4c', letterSpacing: '0.02em' }}>
              {siteFooter}
            </span>
          </div>
        </div>
      </div>
    ),
    {
      width: 1200,
      height: 1200,
      fonts: font
        ? [{ name: font.name, data: font.data, weight: 700, style: 'normal' }]
        : undefined,
    },
  );

  response.headers.set('Cache-Control', 'public, max-age=86400, s-maxage=86400');
  return response;
}
