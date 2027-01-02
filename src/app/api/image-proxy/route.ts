import { NextRequest, NextResponse } from "next/server";

const DEFAULT_ALLOWED = [
  "uploads.mangadex.org",
  "cmdxd98sb0x3yprd.mangadex.network",
  "mangadex.network",
  "voratoon.co",
  "cvr.voratoon.me",
  "voratoon.com",
  "s2.shinigami.mx",
  "shinigami.mx",
  "storage.shngm.id",
  "assets.shngm.id",
  "komiku.to",
  "image.komiku.to",
  "komiku.id",
  "cdn.komiku.co.id",
  "metoya.blogspot.com",
  "blogspot.com",
  "bp.blogspot.com",
  "blogger.googleusercontent.com",
  "googleusercontent.com",
  "themanga.site",
  "cdn.themanga.site",
  "img.themanga.web.id",
  "ikiru.ws",
  "v1.ikiru.ws",
  "cdn.ikiru.app",
  "play.google.com",
  "firecross.jp",
];

function getAllowedHosts(): string[] {
  const envList = process.env.IMAGE_PROXY_ALLOWED_HOSTS;
  if (!envList) return DEFAULT_ALLOWED;
  const extras = envList
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return Array.from(new Set([...DEFAULT_ALLOWED, ...extras]));
}

function isAllowedHost(hostname: string, allowList: string[]): boolean {
  const lower = hostname.toLowerCase();
  return allowList.some((allowed) => lower === allowed || lower.endsWith(`.${allowed}`));
}

/**
 * Image Proxy ketat untuk cover & halaman komik:
 * - Allowlist domain ketat (MangaDex, Shinigami, Komiku, Voratoon)
 * - TIDAK meneruskan header Referer browser (menghindari hotlink block & kebocoran origin)
 * - Cache-Control agresif agar Vercel Edge CDN tidak mengunduh ulang gambar yang sama
 */
export async function GET(request: NextRequest) {
  const rawUrl = request.nextUrl.searchParams.get("url");

  if (!rawUrl) {
    return NextResponse.json({ error: "Parameter url wajib diisi." }, { status: 400 });
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return NextResponse.json({ error: "URL tidak valid." }, { status: 400 });
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return NextResponse.json({ error: "Protokol tidak didukung." }, { status: 400 });
  }

  const allowedHosts = getAllowedHosts();
  if (!isAllowedHost(parsed.hostname, allowedHosts)) {
    return NextResponse.json(
      { error: "Domain gambar tidak berada dalam allowlist." },
      { status: 403 }
    );
  }

  try {
    // Sengaja tidak menyertakan header Referer dari browser
    const upstream = await fetch(parsed.toString(), {
      headers: {
        "User-Agent": "MetoyaTL-ImageProxy/1.0 (+https://github.com/metoyaofc-ctrl/MetoyaTL)",
        Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
      },
      referrerPolicy: "no-referrer",
      next: { revalidate: 604800 },
    });

    if (!upstream.ok) {
      return NextResponse.json(
        { error: `Gagal mengambil gambar (${upstream.status}).` },
        { status: upstream.status }
      );
    }

    const contentType = upstream.headers.get("content-type") || "image/jpeg";
    const buffer = await upstream.arrayBuffer();

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control":
          "public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json(
      { error: "Terjadi kesalahan saat meneruskan gambar." },
      { status: 502 }
    );
  }
}
