import { NextRequest, NextResponse } from "next/server";
import { getAdminFirestore } from "@/lib/firebase-admin";

const CACHE_TTL_MS = 12 * 60 * 1000; // 12 menit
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
  const chapterDocParam = request.nextUrl.searchParams.get("chapterDocId")?.trim() || "";
  const chapterParam = request.nextUrl.searchParams.get("chapter")?.trim() || "";
  const chapterDocId =
    chapterDocParam || (chapterParam ? chapterParam.replace(/\./g, "_") : "");

  const adminDb = getAdminFirestore();
  let chapterRef = null;
  let mangadexChapterId = id;

  // 1. Cek cache & data chapter di Firestore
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
        const storedDataSaver = Array.isArray(data.dataSaverImages)
          ? data.dataSaverImages.filter(
              (u: unknown): u is string => typeof u === "string" && u.length > 0
            )
          : [];
        const storedMdId =
          typeof data.mangadexChapterId === "string" && data.mangadexChapterId.trim()
            ? data.mangadexChapterId.trim()
            : "";

        // Chapter non-MangaDex dengan URL gambar statis di Firestore
        if (!storedMdId && storedImages.length > 0) {
          return NextResponse.json({
            images: storedImages,
            data: storedImages,
            dataSaver: storedDataSaver.length > 0 ? storedDataSaver : storedImages,
            cached: true,
            static: true,
            pagesFetchedAt: data.pagesFetchedAt || null,
          });
        }

        if (storedMdId) {
          mangadexChapterId = storedMdId;
        }

        // Cache MangaDex@Home valid < 12 menit
        if (storedImages.length > 0 && typeof data.pagesFetchedAt === "string") {
          const ageMs = Date.now() - Date.parse(data.pagesFetchedAt);
          if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < CACHE_TTL_MS) {
            return NextResponse.json({
              images: storedImages,
              data: storedImages,
              dataSaver: storedDataSaver.length > 0 ? storedDataSaver : storedImages,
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

  // 2. Fetch fresh dari MangaDex@Home (kembalikan keduanya: `data` & `dataSaver`)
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
    const dataUrls =
      baseUrl && hash && Array.isArray(json.chapter?.data)
        ? json.chapter.data.map((f) => `${baseUrl}/data/${hash}/${f}`)
        : [];
    const dataSaverUrls =
      baseUrl && hash && Array.isArray(json.chapter?.dataSaver)
        ? json.chapter.dataSaver.map((f) => `${baseUrl}/data-saver/${hash}/${f}`)
        : [];

    const images = dataUrls.length > 0 ? dataUrls : dataSaverUrls;
    if (images.length === 0) {
      return NextResponse.json(
        { error: "Daftar halaman chapter kosong dari MangaDex@Home.", images: [] },
        { status: 404 }
      );
    }

    const pagesFetchedAt = new Date().toISOString();

    if (chapterRef) {
      try {
        await chapterRef.set(
          {
            images,
            dataSaverImages: dataSaverUrls,
            pagesFetchedAt,
            pagesQuality: dataUrls.length > 0 ? "data" : "data-saver",
          },
          { merge: true }
        );
      } catch (err) {
        console.warn("Gagal menyimpan cache pagesFetchedAt ke Firestore:", err);
      }
    }

    return NextResponse.json({
      images,
      data: dataUrls.length > 0 ? dataUrls : dataSaverUrls,
      dataSaver: dataSaverUrls.length > 0 ? dataSaverUrls : dataUrls,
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
