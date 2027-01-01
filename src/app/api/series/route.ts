import { NextRequest, NextResponse } from "next/server";
import { getAdminFirestore } from "@/lib/firebase-admin";
import { fetchAllSeries } from "@/lib/catalog";
import { getSortedLatestUpdates } from "@/lib/mock-data";
import { generateCoverSvg } from "@/lib/covers";
import type { ChapterSummary, Series, SeriesType } from "@/types";

export const revalidate = 300;

function normalizeAdminSeriesDoc(id: string, raw: Record<string, unknown>): Series {
  const title = typeof raw.title === "string" && raw.title.trim() ? raw.title : id;
  const type = (
    raw.type === "Manga" ||
    raw.type === "Manhwa" ||
    raw.type === "Manhua" ||
    raw.type === "Novel"
      ? raw.type
      : "Manga"
  ) as SeriesType;

  const latestRaw = Array.isArray(raw.latestChapters) ? raw.latestChapters : [];
  const chapters: ChapterSummary[] = latestRaw.map((ch) => {
    const obj = (ch || {}) as Record<string, unknown>;
    return {
      id: typeof obj.id === "string" ? obj.id : `${id}-ch-${obj.number}`,
      number: Number(obj.number ?? 0),
      title: typeof obj.title === "string" ? obj.title : `Chapter ${obj.number ?? ""}`,
      releasedAt: typeof obj.releasedAt === "string" ? obj.releasedAt : new Date().toISOString(),
      source: typeof obj.source === "string" ? obj.source : undefined,
      sourceName: typeof obj.sourceName === "string" ? obj.sourceName : undefined,
      mangadexChapterId:
        typeof obj.mangadexChapterId === "string" ? obj.mangadexChapterId : undefined,
    };
  });

  const coverUrl =
    typeof raw.cover === "string" && raw.cover.trim()
      ? raw.cover
      : typeof raw.coverUrl === "string" && raw.coverUrl.trim()
      ? raw.coverUrl
      : generateCoverSvg(title, type, "#0f172a", "#312e81", "#818cf8", type);

  return {
    id,
    slug: typeof raw.slug === "string" && raw.slug.trim() ? raw.slug : id,
    title,
    normalizedTitle:
      typeof raw.normalizedTitle === "string" ? raw.normalizedTitle : undefined,
    altTitles: Array.isArray(raw.altTitles)
      ? raw.altTitles.filter((a): a is string => typeof a === "string")
      : [],
    type,
    status: raw.status === "Completed" || raw.status === "Hiatus" ? raw.status : "Ongoing",
    author: typeof raw.author === "string" && raw.author.trim() ? raw.author : "Unknown",
    artist: typeof raw.artist === "string" && raw.artist.trim() ? raw.artist : undefined,
    rating: typeof raw.rating === "number" ? raw.rating : 4.7,
    genres: Array.isArray(raw.genres)
      ? raw.genres.filter((g): g is string => typeof g === "string")
      : [],
    synopsis:
      typeof raw.synopsis === "string" && raw.synopsis.trim()
        ? raw.synopsis
        : "Sinopsis belum tersedia.",
    cover: coverUrl,
    coverUrl,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
    chapters,
  };
}

/**
 * Cached catalog endpoint:
 * Menggunakan header `Cache-Control: public, s-maxage=300, stale-while-revalidate=600`
 * agar tidak memicu query koleksi penuh ke Firestore di setiap request pengunjung.
 */
export async function GET(request: NextRequest) {
  const rawLimit = Number(request.nextUrl.searchParams.get("limit") || 60);
  const maxItems = Number.isFinite(rawLimit)
    ? Math.min(Math.max(rawLimit, 1), 150)
    : 60;

  const cacheHeaders = {
    "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600",
  };

  const adminDb = getAdminFirestore();
  if (adminDb) {
    try {
      const snap = await adminDb
        .collection("series")
        .orderBy("updatedAt", "desc")
        .limit(maxItems)
        .get();

      if (!snap.empty) {
        const items = snap.docs.map((d) =>
          normalizeAdminSeriesDoc(d.id, d.data() as Record<string, unknown>)
        );
        return NextResponse.json({ items, source: "firestore" }, { headers: cacheHeaders });
      }
      return NextResponse.json(
        { items: getSortedLatestUpdates(), source: "mock" },
        { headers: cacheHeaders }
      );
    } catch (err) {
      console.warn("Admin query /api/series gagal, fallback ke client SDK:", err);
    }
  }

  const res = await fetchAllSeries(maxItems, { skipApiCache: true });
  return NextResponse.json(res, { headers: cacheHeaders });
}
