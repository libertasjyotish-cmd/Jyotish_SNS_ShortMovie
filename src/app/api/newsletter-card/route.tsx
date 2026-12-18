/* eslint-disable @next/next/no-img-element */
import { ImageResponse } from 'next/og';
import { NextRequest } from 'next/server';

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
  const lang = (params.get('lang') ?? 'ja').slice(0, 5).toLowerCase();
  const kicker = sanitizeCardText((params.get('kicker') ?? 'LIBERTAS JYOTISH').slice(0, 80));
  const title = sanitizeCardText((params.get('title') ?? 'Libertas Jyotish').slice(0, 90));
  const hook = sanitizeCardText((params.get('hook') ?? '').slice(0, 120));
  const bgUrl = safeBgUrl(params.get('bg'));
  const isRtl = lang === 'ar';

  const brandFooter = 'LIBERTAS JYOTISH';
  const siteFooter = 'libertas-jyotish.com';
  const allText = `${kicker}${title}${hook}${brandFooter}${siteFooter}`;

  const [font, bgDataUri] = await Promise.all([
    fetchSubsetFont(lang, allText),
    fetchBgDataUri(bgUrl),
  ]);

  const titleFontSize = title.length > 42 ? 52 : title.length > 26 ? 60 : 68;
  const hookFontSize = hook.length > 64 ? 32 : 38;

  const response = new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          position: 'relative',
          backgroundColor: '#1b2b5e',
          color: '#ffffff',
          fontFamily: font ? `"${font.name}", sans-serif` : 'sans-serif',
          overflow: 'hidden',
        }}
      >
        {bgDataUri ? (
          <img
            src={bgDataUri}
            alt=""
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              opacity: 0.78,
            }}
          />
        ) : null}

        <div
          style={{
            position: 'absolute',
            inset: 0,
            background:
              'linear-gradient(180deg, rgba(28,50,115,0.28) 0%, rgba(28,50,115,0.22) 45%, rgba(24,42,98,0.68) 78%, rgba(22,38,88,0.86) 100%)',
          }}
        />

        <div
          style={{
            position: 'relative',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            width: '1144px',
            height: '1144px',
            padding: '56px',
            border: '2px solid rgba(250, 218, 128, 0.75)',
            margin: '28px',
            direction: isRtl ? 'rtl' : 'ltr',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                padding: '12px 28px',
                borderRadius: '999px',
                backgroundColor: 'rgba(250, 220, 130, 0.96)',
                color: '#172756',
                fontSize: '26px',
                fontWeight: 700,
                letterSpacing: '0.03em',
                boxShadow: '0 6px 20px rgba(18, 32, 74, 0.35)',
              }}
            >
              <StarIcon size={22} color="#172756" />
              <span>{kicker}</span>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '22px',
              marginTop: 'auto',
              marginBottom: '36px',
              padding: '32px 36px',
              borderRadius: '24px',
              backgroundColor: 'rgba(26, 46, 104, 0.78)',
              border: '1.5px solid rgba(250, 220, 130, 0.58)',
            }}
          >
            <div
              style={{
                fontSize: `${titleFontSize}px`,
                fontWeight: 700,
                lineHeight: 1.25,
                color: '#ffffff',
                textShadow: '0 2px 12px rgba(0, 0, 0, 0.5)',
              }}
            >
              {title}
            </div>

            <div
              style={{
                width: '96px',
                height: '5px',
                borderRadius: '4px',
                backgroundColor: '#f8d676',
              }}
            />

            {hook ? (
              <div
                style={{
                  fontSize: `${hookFontSize}px`,
                  fontWeight: 700,
                  lineHeight: 1.42,
                  color: '#fff6dc',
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
              borderTop: '1px solid rgba(248, 214, 118, 0.45)',
              paddingTop: '20px',
              fontSize: '24px',
              fontWeight: 700,
              color: '#f8d676',
              letterSpacing: '0.08em',
            }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <StarIcon size={20} color="#f8d676" />
              <span>{brandFooter}</span>
            </span>
            <span style={{ color: '#fff6dc', letterSpacing: '0.02em' }}>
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
