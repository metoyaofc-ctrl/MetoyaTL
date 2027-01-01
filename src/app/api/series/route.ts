import { NextRequest, NextResponse } from "next/server";
import { getAdminFirestore } from "@/lib/firebase-admin";
import { fetchAllSeries } from "@/lib/catalog";
import { getSortedLatestUpdates } from "@/lib/mock-data";
import { generateCoverSvg } from "@/lib/covers";
import type { ChapterSummary, Series, SeriesType } from "@/types";

export const revalidate = 300;

const DEFAULT_PAGE_SIZE = 200;
const MAX_PAGE_SIZE = 500;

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
 * Cached paginated catalog endpoint (default 200 item per halaman, maks 500):
 * - Query param `limit` (default 200)
 * - Query param `after` (doc ID terakhir dari halaman sebelumnya)
 * - Mengembalikan `{ items, source, nextCursor, hasMore }`
 */
export async function GET(request: NextRequest) {
  const rawLimit = Number(request.nextUrl.searchParams.get("limit") || DEFAULT_PAGE_SIZE);
  const pageSize = Number.isFinite(rawLimit)
    ? Math.min(Math.max(rawLimit, 1), MAX_PAGE_SIZE)
    : DEFAULT_PAGE_SIZE;
  const afterId = request.nextUrl.searchParams.get("after")?.trim() || "";

  const cacheHeaders = {
    "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600",
  };

  const adminDb = getAdminFirestore();
  if (adminDb) {
    try {
      let q = adminDb
        .collection("series")
        .orderBy("updatedAt", "desc")
        .limit(pageSize + 1);

      if (afterId) {
        const afterSnap = await adminDb.collection("series").doc(afterId).get();
        if (afterSnap.exists) {
          q = q.startAfter(afterSnap);
        }
      }

      const snap = await q.get();

      if (snap.empty && !afterId) {
        return NextResponse.json(
          { items: getSortedLatestUpdates(), source: "mock", nextCursor: null, hasMore: false },
          { headers: cacheHeaders }
        );
      }

      const hasMore = snap.docs.length > pageSize;
      const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
      const items = pageDocs.map((d) =>
        normalizeAdminSeriesDoc(d.id, d.data() as Record<string, unknown>)
      );
      const nextCursor = hasMore ? pageDocs[pageDocs.length - 1]?.id || null : null;

      return NextResponse.json(
        { items, source: "firestore", nextCursor, hasMore },
        { headers: cacheHeaders }
      );
    } catch (err) {
      console.warn("Admin query /api/series gagal, fallback ke client SDK:", err);
    }
  }

  const res = await fetchAllSeries(pageSize, { skipApiCache: true, after: afterId || undefined });
  return NextResponse.json(res, { headers: cacheHeaders });
}
