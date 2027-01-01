import { NextRequest, NextResponse } from "next/server";

const DEFAULT_ALLOWED = [
  "uploads.mangadex.org",
  "mangadex.network",
  "komiku.id",
  "komiku.org",
  "cdn.komiku.co.id",
  "img.komiku.org",
  "voratoon.com",
  "voratoon.id",
  "shinigami.ae",
];

function getAllowedHosts(): string[] {
  const envList = process.env.IMAGE_PROXY_ALLOWED_HOSTS;
  if (!envList) return DEFAULT_ALLOWED;
  return envList.split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
}

function isAllowedHost(hostname: string, allowList: string[]): boolean {
  const lower = hostname.toLowerCase();
  return allowList.some((allowed) => lower === allowed || lower.endsWith(`.${allowed}`));
}

export async function GET(request: NextRequest) {
  const rawUrl = request.nextUrl.searchParams.get("url");
  const customReferer = request.nextUrl.searchParams.get("referer");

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
      { error: "Domain gambar belum ada di daftar IMAGE_PROXY_ALLOWED_HOSTS." },
      { status: 403 }
    );
  }

  try {
    const upstream = await fetch(parsed.toString(), {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
        Referer: customReferer || `${parsed.protocol}//${parsed.hostname}/`,
        Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
      },
      next: { revalidate: 86400 },
    });

    if (!upstream.ok) {
      return NextResponse.json({ error: `Gagal mengambil gambar (${upstream.status}).` }, { status: upstream.status });
    }

    const contentType = upstream.headers.get("content-type") || "image/jpeg";
    const buffer = await upstream.arrayBuffer();

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800",
      },
    });
  } catch {
    return NextResponse.json({ error: "Terjadi kesalahan saat meneruskan gambar." }, { status: 502 });
  }
}
