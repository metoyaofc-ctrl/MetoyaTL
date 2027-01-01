import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
} from "firebase/firestore";
import { db, isFirebaseConfigured } from "@/lib/firebase";
import { MOCK_SERIES, getSeriesBySlug, getSortedLatestUpdates } from "@/lib/mock-data";
import { generateCoverSvg } from "@/lib/covers";
import type { ChapterSummary, Series, SeriesType } from "@/types";

export const DEFAULT_CATALOG_PAGE_SIZE = 200;

function normalizeSeriesDoc(id: string, raw: Record<string, unknown>): Series {
  const title = typeof raw.title === "string" && raw.title.trim() ? raw.title : id;
  const type = (
    raw.type === "Manga" ||
    raw.type === "Manhwa" ||
    raw.type === "Manhua" ||
    raw.type === "Novel"
      ? raw.type
      : "Manga"
  ) as SeriesType;

  const latestChaptersRaw = Array.isArray(raw.latestChapters) ? raw.latestChapters : [];
  const chapters: ChapterSummary[] = latestChaptersRaw.map((ch) => {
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
    status:
      raw.status === "Completed" || raw.status === "Hiatus" ? raw.status : "Ongoing",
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
    updatedAt:
      typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
    chapters,
  };
}

export interface CatalogPageResult {
  items: Series[];
  source: "firestore" | "mock";
  nextCursor: string | null;
  hasMore: boolean;
}

/**
 * Mengambil katalog berpaginasi (default 200 item/halaman) melalui `/api/comics`
 * (cached s-maxage=300 di Edge CDN Vercel) dengan fallback ke Firestore client SDK / MOCK_SERIES.
 */
export async function fetchAllSeries(
  maxItems = DEFAULT_CATALOG_PAGE_SIZE,
  options: { skipApiCache?: boolean; after?: string } = {}
): Promise<CatalogPageResult> {
  if (typeof window !== "undefined" && !options.skipApiCache) {
    try {
      const qs = new URLSearchParams({ limit: String(maxItems) });
      if (options.after) qs.set("after", options.after);
      const res = await fetch(`/api/comics?${qs.toString()}`);
      if (res.ok) {
        const json = (await res.json()) as Partial<CatalogPageResult>;
        if (Array.isArray(json.items)) {
          return {
            items: json.items,
            source: json.source || "firestore",
            nextCursor: json.nextCursor ?? null,
            hasMore: Boolean(json.hasMore),
          };
        }
      }
    } catch {
      // Fallback ke client Firestore SDK di bawah
    }
  }

  if (!isFirebaseConfigured || !db) {
    return {
      items: getSortedLatestUpdates(),
      source: "mock",
      nextCursor: null,
      hasMore: false,
    };
  }

  try {
    let q = query(
      collection(db, "series"),
      orderBy("updatedAt", "desc"),
      limit(maxItems + 1)
    );

    if (options.after) {
      const afterSnap = await getDoc(doc(db, "series", options.after));
      if (afterSnap.exists()) {
        q = query(
          collection(db, "series"),
          orderBy("updatedAt", "desc"),
          startAfter(afterSnap),
          limit(maxItems + 1)
        );
      }
    }

    const snap = await getDocs(q);

    if (snap.empty && !options.after) {
      return {
        items: getSortedLatestUpdates(),
        source: "mock",
        nextCursor: null,
        hasMore: false,
      };
    }

    const hasMore = snap.docs.length > maxItems;
    const pageDocs = hasMore ? snap.docs.slice(0, maxItems) : snap.docs;
    const items = pageDocs.map((d) =>
      normalizeSeriesDoc(d.id, d.data() as Record<string, unknown>)
    );
    const nextCursor = hasMore ? pageDocs[pageDocs.length - 1]?.id || null : null;

    return { items, source: "firestore", nextCursor, hasMore };
  } catch (err) {
    console.warn("Fallback ke MOCK_SERIES karena gagal membaca Firestore:", err);
    return {
      items: getSortedLatestUpdates(),
      source: "mock",
      nextCursor: null,
      hasMore: false,
    };
  }
}

export async function fetchSeriesBySlug(slug: string): Promise<Series | null> {
  if (!slug) return null;

  if (isFirebaseConfigured && db) {
    try {
      const seriesSnap = await getDoc(doc(db, "series", slug));
      if (seriesSnap.exists()) {
        const base = normalizeSeriesDoc(
          seriesSnap.id,
          seriesSnap.data() as Record<string, unknown>
        );
        const chapSnap = await getDocs(collection(db, "series", slug, "chapters"));
        const chapters: ChapterSummary[] = chapSnap.docs
          .map((d) => {
            const c = d.data() as Record<string, unknown>;
            return {
              id: typeof c.id === "string" ? c.id : d.id,
              number: Number(c.number ?? 0),
              title: typeof c.title === "string" ? c.title : `Chapter ${c.number ?? ""}`,
              releasedAt:
                typeof c.releasedAt === "string"
                  ? c.releasedAt
                  : new Date().toISOString(),
              images: Array.isArray(c.images)
                ? c.images.filter((u): u is string => typeof u === "string")
                : undefined,
              content: Array.isArray(c.content)
                ? c.content.filter((p): p is string => typeof p === "string")
                : undefined,
              source: typeof c.source === "string" ? c.source : undefined,
              sourceName:
                typeof c.sourceName === "string" ? c.sourceName : undefined,
              mangadexChapterId:
                typeof c.mangadexChapterId === "string"
                  ? c.mangadexChapterId
                  : undefined,
              pagesFetchedAt:
                typeof c.pagesFetchedAt === "string"
                  ? c.pagesFetchedAt
                  : undefined,
            };
          })
          .sort((a, b) => a.number - b.number);

        return {
          ...base,
          chapters: chapters.length > 0 ? chapters : base.chapters,
        };
      }
    } catch (err) {
      console.warn(`Fallback ke mock untuk slug "${slug}":`, err);
    }
  }

  return getSeriesBySlug(slug) ?? null;
}

export function getGenresFromSeries(items: Series[]): string[] {
  return Array.from(new Set(items.flatMap((s) => s.genres))).sort();
}

export function getDefaultCatalog(): Series[] {
  return MOCK_SERIES;
}
