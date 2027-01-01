import { NextRequest, NextResponse } from "next/server";
import { getAdminFirestore } from "@/lib/firebase-admin";

const CACHE_TTL_MS = 12 * 60 * 1000; // 12 menit (baseUrl MangaDex@Home bersifat sementara)
const MANGADEX_API = process.env.MANGADEX_API_BASE || "https://api.mangadex.org";
const MANGADEX_UA =
  "MetoyaTL-Reader/1.0 (+https://github.com/metoyaofc-ctrl/MetoyaTL)";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const slug = request.nextUrl.searchParams.get("slug")?.trim() || "";
  const chapterParam = request.nextUrl.searchParams.get("chapter")?.trim() || "";
  const chapterDocId = chapterParam ? chapterParam.replace(/\./g, "_") : "";

  const adminDb = getAdminFirestore();
  let chapterRef = null;
  let mangadexChapterId = id;

  // 1. Cek cache & data chapter di Firestore (bila Admin SDK tersedia dan slug/chapter diberikan)
  if (adminDb && slug && chapterDocId) {
    chapterRef = adminDb
      .collection("series")
      .doc(slug)
      .collection("chapters")
      .doc(chapterDocId);

    try {
      const snap = await chapterRef.get();
      if (snap.exists) {
        const data = snap.data() || {};
        const storedImages = Array.isArray(data.images)
          ? data.images.filter((u: unknown): u is string => typeof u === "string" && u.length > 0)
          : [];
        const storedMdId =
          typeof data.mangadexChapterId === "string" && data.mangadexChapterId.trim()
            ? data.mangadexChapterId.trim()
            : "";

        // Chapter non-MangaDex dengan daftar URL gambar statis di Firestore
        if (!storedMdId && storedImages.length > 0) {
          return NextResponse.json({
            images: storedImages,
            cached: true,
            static: true,
            pagesFetchedAt: data.pagesFetchedAt || null,
          });
        }

        if (storedMdId) {
          mangadexChapterId = storedMdId;
        }

        // Cek cache MangaDex@Home (valid < 12 menit)
        if (storedImages.length > 0 && typeof data.pagesFetchedAt === "string") {
          const ageMs = Date.now() - Date.parse(data.pagesFetchedAt);
          if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < CACHE_TTL_MS) {
            return NextResponse.json({
              images: storedImages,
              cached: true,
              pagesFetchedAt: data.pagesFetchedAt,
            });
          }
        }
      }
    } catch (err) {
      console.warn("Gagal membaca cache chapter Firestore:", err);
    }
  }

  // Validasi ID MangaDex (UUID sederhana) sebelum memanggil endpoint eksternal
  const isUuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      mangadexChapterId
    );
  if (!isUuid) {
    return NextResponse.json(
      { error: "ID chapter MangaDex tidak valid atau gambar statis tidak tersedia.", images: [] },
      { status: 404 }
    );
  }

  // 2. Fetch fresh dari MangaDex@Home
  try {
    const upstream = await fetch(`${MANGADEX_API}/at-home/server/${mangadexChapterId}`, {
      headers: {
        "User-Agent": MANGADEX_UA,
        Accept: "application/json",
      },
      cache: "no-store",
    });

    if (!upstream.ok) {
      const detail = await upstream.text().catch(() => "");
      return NextResponse.json(
        {
          error: `MangaDex@Home mengembalikan HTTP ${upstream.status}`,
          detail: detail.slice(0, 200),
          images: [],
        },
        { status: upstream.status }
      );
    }

    const json = (await upstream.json()) as {
      baseUrl?: string;
      chapter?: {
        hash?: string;
        data?: string[];
        dataSaver?: string[];
      };
    };

    const baseUrl = json.baseUrl;
    const hash = json.chapter?.hash;
    const dataFiles = json.chapter?.data ?? [];
    const dataSaverFiles = json.chapter?.dataSaver ?? [];

    let images: string[] = [];
    let quality: "data" | "data-saver" = "data";

    if (baseUrl && hash && dataFiles.length > 0) {
      images = dataFiles.map((file) => `${baseUrl}/data/${hash}/${file}`);
      quality = "data";
    } else if (baseUrl && hash && dataSaverFiles.length > 0) {
      images = dataSaverFiles.map((file) => `${baseUrl}/data-saver/${hash}/${file}`);
      quality = "data-saver";
    }

    if (images.length === 0) {
      return NextResponse.json(
        { error: "Daftar halaman chapter kosong dari MangaDex@Home.", images: [] },
        { status: 404 }
      );
    }

    const pagesFetchedAt = new Date().toISOString();

    // 3. Simpan cache ke Firestore jika Firebase Admin SDK tersedia
    if (chapterRef) {
      try {
        await chapterRef.set(
          { images, pagesFetchedAt, pagesQuality: quality },
          { merge: true }
        );
      } catch (err) {
        console.warn("Gagal menyimpan cache pagesFetchedAt ke Firestore:", err);
      }
    }

    return NextResponse.json({
      images,
      quality,
      cached: false,
      persisted: Boolean(chapterRef),
      pagesFetchedAt,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Gagal menghubungi MangaDex@Home.",
        images: [],
      },
      { status: 502 }
    );
  }
}
