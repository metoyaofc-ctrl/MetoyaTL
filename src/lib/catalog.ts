import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where,
} from "firebase/firestore";
import { db, isFirebaseConfigured } from "@/lib/firebase";
import { MOCK_SERIES, getSeriesBySlug, getSortedLatestUpdates } from "@/lib/mock-data";
import { generateCoverSvg } from "@/lib/covers";
import type { ChapterSummary, Series, SeriesType } from "@/types";

export const DEFAULT_CATALOG_PAGE_SIZE = 200;

export function normalizeSearchText(text = ""): string {
  return String(text ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Normalisasi `type` secara case-insensitive agar dokumen lama/baru bertipe
 * `Novel`, `novel`, `LN`, `WN`, `light novel`, `web novel` tidak jatuh ke `Manga`.
 */
export function normalizeSeriesType(rawType: unknown): SeriesType {
  const val = String(rawType ?? "").trim().toLowerCase();
  if (
    val === "novel" ||
    val === "ln" ||
    val === "wn" ||
    val.includes("novel") ||
    val.includes("ln/wn")
  ) {
    return "Novel";
  }
  if (val === "manhwa") return "Manhwa";
  if (val === "manhua") return "Manhua";
  return "Manga";
}

export function isBloggerSource(source?: string, sourceName?: string): boolean {
  const s = `${source || ""} ${sourceName || ""}`.toLowerCase();
  return s.includes("blogger") || s.includes("metoya blog") || s.includes("metoya.blogspot.com");
}

export function formatSourceLabel(source?: string, sourceName?: string): string {
  if (isBloggerSource(source, sourceName)) return "Metoya Blog";
  if (sourceName && sourceName.trim()) {
    if (sourceName.trim().toLowerCase() === "blogspot.com" || sourceName.trim().toLowerCase() === "blogger.com") {
      return "Metoya Blog";
    }
    return sourceName.trim();
  }
  return source || "";
}

export function isNovelSeries(series: Pick<Series, "type" | "source" | "sourceName">): boolean {
  return normalizeSeriesType(series.type) === "Novel";
}

function parseChapterArray(seriesId: string, rawList: unknown): ChapterSummary[] {
  if (!Array.isArray(rawList)) return [];
  return rawList.map((ch) => {
    const obj = (ch || {}) as Record<string, unknown>;
    const rawSource = typeof obj.source === "string" ? obj.source : undefined;
    const rawSourceName = typeof obj.sourceName === "string" ? obj.sourceName : undefined;
    return {
      id: typeof obj.id === "string" ? obj.id : `${seriesId}-ch-${obj.number}`,
      number: Number(obj.number ?? 0),
      title: typeof obj.title === "string" ? obj.title : `Chapter ${obj.number ?? ""}`,
      releasedAt: typeof obj.releasedAt === "string" ? obj.releasedAt : new Date().toISOString(),
      images: Array.isArray(obj.images)
        ? obj.images.filter((u): u is string => typeof u === "string")
        : undefined,
      content: Array.isArray(obj.content)
        ? obj.content.filter((p): p is string => typeof p === "string")
        : undefined,
      contentHtml: typeof obj.contentHtml === "string" ? obj.contentHtml : undefined,
      source: rawSource,
      sourceName: formatSourceLabel(rawSource, rawSourceName) || undefined,
      language: obj.language === "ENG" ? "ENG" : obj.language === "INA" ? "INA" : undefined,
      mangadexChapterId:
        typeof obj.mangadexChapterId === "string" ? obj.mangadexChapterId : undefined,
      pagesFetchedAt:
        typeof obj.pagesFetchedAt === "string" ? obj.pagesFetchedAt : undefined,
    };
  });
}

/**
 * Normalisasi kompatibel untuk dokumen komik/novel LAMA maupun BARU di Firestore.
 */
export function normalizeSeriesDocument(id: string, raw: Record<string, unknown>): Series {
  const title = typeof raw.title === "string" && raw.title.trim() ? raw.title : id;
  const rawSource = typeof raw.source === "string" ? raw.source : undefined;
  const rawSourceName = typeof raw.sourceName === "string" ? raw.sourceName : undefined;
  const type = normalizeSeriesType(raw.type);

  const bundledChapters = parseChapterArray(id, raw.chapters);
  const latestChapters = parseChapterArray(id, raw.latestChapters);
  const chapters = latestChapters.length > 0 ? latestChapters : bundledChapters.slice(-3);

  const coverUrl =
    typeof raw.cover === "string" && raw.cover.trim()
      ? raw.cover
      : typeof raw.coverUrl === "string" && raw.coverUrl.trim()
      ? raw.coverUrl
      : generateCoverSvg(title, type, "#0f172a", "#312e81", "#818cf8", type);

  const language: "INA" | "ENG" =
    String(raw.language ?? "").trim().toUpperCase() === "ENG" ? "ENG" : "INA";

  return {
    id,
    slug: typeof raw.slug === "string" && raw.slug.trim() ? raw.slug : id,
    title,
    normalizedTitle:
      typeof raw.normalizedTitle === "string" && raw.normalizedTitle.trim()
        ? raw.normalizedTitle
        : normalizeSearchText(title),
    altTitles: Array.isArray(raw.altTitles)
      ? raw.altTitles.filter((a): a is string => typeof a === "string")
      : [],
    type,
    language,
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
    source: rawSource || (isBloggerSource(rawSource, rawSourceName) ? "blogger" : undefined),
    sourceName: formatSourceLabel(rawSource, rawSourceName) || undefined,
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

export async function fetchAllSeries(
  maxItems = DEFAULT_CATALOG_PAGE_SIZE,
  options: { skipApiCache?: boolean; after?: string; type?: "all" | "comic" | "novel" } = {}
): Promise<CatalogPageResult> {
  if (typeof window !== "undefined" && !options.skipApiCache) {
    try {
      const qs = new URLSearchParams({ limit: String(maxItems) });
      if (options.after) qs.set("after", options.after);
      if (options.type && options.type !== "all") qs.set("type", options.type);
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
    const allMock = getSortedLatestUpdates();
    const filteredMock =
      options.type === "novel"
        ? allMock.filter((s) => isNovelSeries(s))
        : options.type === "comic"
        ? allMock.filter((s) => !isNovelSeries(s))
        : allMock;
    return {
      items: filteredMock,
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

    let snap = await getDocs(q);
    if (snap.empty && !options.after) {
      snap = await getDocs(query(collection(db, "series"), limit(maxItems + 1)));
    }

    const extraDocs: Array<{ id: string; data: Record<string, unknown> }> = [];
    // Pastikan dokumen Novel / Blogger tidak terpotong oleh urutan updatedAt MangaDex
    if (!options.after && (options.type === "novel" || options.type === "all" || !options.type)) {
      const [novelSnap, bloggerSnap] = await Promise.allSettled([
        getDocs(query(collection(db, "series"), where("type", "in", ["Novel", "novel", "LN", "WN"]), limit(200))),
        getDocs(query(collection(db, "series"), where("sourceName", "==", "Metoya Blog"), limit(200))),
      ]);
      if (novelSnap.status === "fulfilled") {
        for (const d of novelSnap.value.docs) {
          extraDocs.push({ id: d.id, data: d.data() as Record<string, unknown> });
        }
      }
      if (bloggerSnap.status === "fulfilled") {
        for (const d of bloggerSnap.value.docs) {
          extraDocs.push({ id: d.id, data: d.data() as Record<string, unknown> });
        }
      }
    }

    if (snap.empty && extraDocs.length === 0 && !options.after) {
      return {
        items: getSortedLatestUpdates(),
        source: "mock",
        nextCursor: null,
        hasMore: false,
      };
    }

    const hasMore = snap.docs.length > maxItems;
    const pageDocs = hasMore ? snap.docs.slice(0, maxItems) : snap.docs;
    const seen = new Set<string>();
    const items: Series[] = [];

    for (const d of pageDocs) {
      const normalized = normalizeSeriesDocument(d.id, d.data() as Record<string, unknown>);
      if (seen.has(normalized.slug)) continue;
      seen.add(normalized.slug);
      items.push(normalized);
    }

    for (const extra of extraDocs) {
      const normalized = normalizeSeriesDocument(extra.id, extra.data);
      if (seen.has(normalized.slug)) continue;
      seen.add(normalized.slug);
      items.push(normalized);
    }

    const filtered =
      options.type === "novel"
        ? items.filter((s) => isNovelSeries(s))
        : options.type === "comic"
        ? items.filter((s) => !isNovelSeries(s))
        : items;

    filtered.sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );

    const nextCursor = hasMore ? pageDocs[pageDocs.length - 1]?.id || null : null;

    return { items: filtered, source: "firestore", nextCursor, hasMore };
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
        const raw = seriesSnap.data() as Record<string, unknown>;
        const base = normalizeSeriesDocument(seriesSnap.id, raw);

        // Gabungkan array bundel `chapters` (jika ada) dengan subkoleksi `series/{slug}/chapters`
        const bundled = parseChapterArray(seriesSnap.id, raw.chapters);
        const chapSnap = await getDocs(collection(db, "series", slug, "chapters"));
        const subChapters = chapSnap.docs.map((d) =>
          parseChapterArray(seriesSnap.id, [{ id: d.id, ...d.data() }])[0]
        );

        const mergedMap = new Map<string, ChapterSummary>();
        for (const ch of [...bundled, ...subChapters]) {
          if (!ch) continue;
          const key = `${ch.source || "default"}::${ch.number}`;
          mergedMap.set(key, ch);
        }

        const chapters = Array.from(mergedMap.values()).sort((a, b) => a.number - b.number);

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
