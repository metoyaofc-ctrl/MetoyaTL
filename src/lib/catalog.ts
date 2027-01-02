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
import type { ChapterSummary, Series, SeriesType, VolumeGroup } from "@/types";

export const DEFAULT_CATALOG_PAGE_SIZE = 60;
export const FULL_CATALOG_FETCH_LIMIT = 1000;

export function normalizeSearchText(text = ""): string {
  return String(text ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function stripNovelSuffixes(text = ""): string {
  let clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return "";

  const patterns = [
    /\s*[\(\[]?\s*(?:vol(?:ume)?\.?\s*\d+(?:\.\d+)?)\s*(?:part|bagian|ch(?:apter)?\.?)?\s*\d*\s*[\)\]]?\s*$/i,
    /\s*[\(\[]?\s*(?:chapter|ch\.?|bab|bagian|part|ep\.?)\s*\d+(?:\.\d+)?\s*[\)\]]?\s*$/i,
    /\s*[\(\[]?\s*v\d+\s*[\)\]]?\s*$/i,
    /\s*[\(\[]?\s*(?:prolog(?:ue)?|epilog(?:ue)?|side\s*story\s*\d*|extra\s*\d*)\s*[\)\]]?\s*$/i,
    /[\s\-–—:|.,;!?]+$/,
  ];

  for (let pass = 0; pass < 4; pass++) {
    const before = clean;
    for (const re of patterns) {
      clean = clean.replace(re, "").trim();
    }
    if (clean === before) break;
  }

  return clean || String(text ?? "").trim();
}

export function normalizeNovelBaseTitle(text = ""): string {
  return normalizeSearchText(stripNovelSuffixes(text));
}

export function extractVolumeInfo(text = ""): { volumeNumber: number; volumeTitle: string } {
  const raw = String(text ?? "").trim();
  if (!raw) return { volumeNumber: 0, volumeTitle: "Tanpa Volume" };

  const mLong = raw.match(/\bvol(?:ume)?\.?\s*0*(\d+(?:\.\d+)?)\b/i);
  if (mLong) {
    const num = Number(mLong[1]);
    if (Number.isFinite(num)) return { volumeNumber: num, volumeTitle: `Volume ${num}` };
  }

  const mShort = raw.match(
    /(?:^|[\s\-–—:(])v0*(\d+)(?=$|[\s\-–—:).,]|\s+(?:ch|chapter|bab|part|bagian))/i
  );
  if (mShort) {
    const num = Number(mShort[1]);
    if (Number.isFinite(num)) return { volumeNumber: num, volumeTitle: `Volume ${num}` };
  }

  return { volumeNumber: 0, volumeTitle: "Tanpa Volume" };
}

export function isPlaceholderCover(url?: string): boolean {
  const s = String(url ?? "").trim().toLowerCase();
  if (!s) return true;
  return (
    s.startsWith("data:image/svg") ||
    s.includes("placeholder.com") ||
    s.includes("via.placeholder") ||
    s.includes("no-image")
  );
}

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
    const low = sourceName.trim().toLowerCase();
    if (low === "blogspot.com" || low === "blogger.com") return "Metoya Blog";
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
    const num = Number(obj.number ?? 0);
    return {
      id: typeof obj.id === "string" ? obj.id : `${seriesId}-ch-${num}`,
      number: num,
      title: typeof obj.title === "string" ? obj.title : `Chapter ${num}`,
      slug: typeof obj.slug === "string" ? obj.slug : undefined,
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
      volumeNumber:
        obj.volumeNumber !== undefined && Number.isFinite(Number(obj.volumeNumber))
          ? Number(obj.volumeNumber)
          : undefined,
      volumeTitle: typeof obj.volumeTitle === "string" ? obj.volumeTitle : undefined,
      order: obj.order !== undefined && Number.isFinite(Number(obj.order)) ? Number(obj.order) : num,
    };
  });
}

function parseVolumesArray(seriesId: string, rawVolumes: unknown): VolumeGroup[] {
  if (!Array.isArray(rawVolumes)) return [];
  return rawVolumes
    .map((v) => {
      const obj = (v || {}) as Record<string, unknown>;
      const num = Number.isFinite(Number(obj.number)) ? Number(obj.number) : 0;
      const chapters = parseChapterArray(seriesId, obj.chapters).sort(
        (a, b) => (a.order ?? a.number) - (b.order ?? b.number)
      );
      return {
        number: num,
        title:
          typeof obj.title === "string" && obj.title.trim()
            ? obj.title
            : num > 0
            ? `Volume ${num}`
            : "Tanpa Volume",
        order: Number.isFinite(Number(obj.order)) ? Number(obj.order) : num,
        chapters,
      };
    })
    .sort((a, b) => a.order - b.order);
}

export function groupChaptersIntoVolumes(
  seriesTitle: string,
  chapters: ChapterSummary[]
): VolumeGroup[] {
  const volMap = new Map<number, VolumeGroup>();

  for (const ch of chapters) {
    const inferred =
      ch.volumeNumber !== undefined
        ? {
            volumeNumber: ch.volumeNumber,
            volumeTitle:
              ch.volumeTitle || (ch.volumeNumber > 0 ? `Volume ${ch.volumeNumber}` : "Tanpa Volume"),
          }
        : extractVolumeInfo(`${seriesTitle} ${ch.title}`);

    const vNum = inferred.volumeNumber;
    if (!volMap.has(vNum)) {
      volMap.set(vNum, {
        number: vNum,
        title: inferred.volumeTitle,
        order: vNum,
        chapters: [],
      });
    }
    volMap.get(vNum)!.chapters.push(ch);
  }

  return Array.from(volMap.values())
    .sort((a, b) => a.order - b.order)
    .map((v) => ({
      ...v,
      chapters: v.chapters.sort((a, b) => (a.order ?? a.number) - (b.order ?? b.number)),
    }));
}

/**
 * Gabungkan entri novel duplikat yang mungkin masih terpecah per volume/chapter
 * agar halaman List Novel selalu menampilkan 1 kartu per judul unik.
 */
export function mergeDuplicateNovels(items: Series[]): Series[] {
  const map = new Map<string, Series>();

  for (const item of items) {
    if (!isNovelSeries(item)) continue;
    const baseTitle = stripNovelSuffixes(
      item.title.replace(/\s*\(\s*(?:Indonesian|English)\s*Ver\.?\s*\)\s*/gi, " ")
    );
    const langKey = (item.language || "INA").toUpperCase();
    const key = `${normalizeNovelBaseTitle(baseTitle) || item.slug}::${langKey}`;
    const volInfo = extractVolumeInfo(item.title);

    if (!map.has(key)) {
      map.set(key, {
        ...item,
        normalizedTitle: normalizeNovelBaseTitle(baseTitle) || item.slug,
        chapters: [...item.chapters],
        altTitles: [...item.altTitles],
      });
      continue;
    }

    const existing = map.get(key)!;
    // Prioritaskan cover asli non-placeholder dari Volume 1 jika ada
    if (!isPlaceholderCover(item.coverUrl)) {
      if (volInfo.volumeNumber === 1 || isPlaceholderCover(existing.coverUrl)) {
        existing.cover = item.coverUrl;
        existing.coverUrl = item.coverUrl;
      }
    }

    if (new Date(item.updatedAt).getTime() > new Date(existing.updatedAt).getTime()) {
      existing.updatedAt = item.updatedAt;
    }

    const mergedChMap = new Map<string, ChapterSummary>();
    for (const ch of [...existing.chapters, ...item.chapters]) {
      mergedChMap.set(`${ch.source || "default"}::${ch.number}`, ch);
    }
    existing.chapters = Array.from(mergedChMap.values()).sort((a, b) => a.number - b.number);
    existing.genres = Array.from(new Set([...existing.genres, ...item.genres]));
    existing.altTitles = Array.from(
      new Set([...existing.altTitles, item.title, ...item.altTitles])
    ).filter((t) => t !== existing.title);
  }

  return Array.from(map.values()).sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
}

export function normalizeSeriesDocument(id: string, raw: Record<string, unknown>): Series {
  const title = typeof raw.title === "string" && raw.title.trim() ? raw.title : id;
  const rawSource = typeof raw.source === "string" ? raw.source : undefined;
  const rawSourceName = typeof raw.sourceName === "string" ? raw.sourceName : undefined;
  const type = normalizeSeriesType(raw.type);

  const bundledChapters = parseChapterArray(id, raw.chapters);
  const latestChapters = parseChapterArray(id, raw.latestChapters);
  const volumes = parseVolumesArray(id, raw.volumes);
  const volumeChapters = volumes.flatMap((v) => v.chapters);

  const chapters =
    latestChapters.length > 0
      ? latestChapters
      : bundledChapters.length > 0
      ? bundledChapters.slice(-3)
      : volumeChapters.slice(-3);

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
        : type === "Novel"
        ? normalizeNovelBaseTitle(title)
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
    volumes: volumes.length > 0 ? volumes : undefined,
  };
}

export interface CatalogPageResult {
  items: Series[];
  source: "firestore" | "mock";
  nextCursor: string | null;
  hasMore: boolean;
}

export async function fetchAllSeries(
  maxItems = FULL_CATALOG_FETCH_LIMIT,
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
        ? mergeDuplicateNovels(allMock)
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
    if (!options.after && (options.type === "novel" || options.type === "all" || !options.type)) {
      const [novelSnap, bloggerSnap] = await Promise.allSettled([
        getDocs(query(collection(db, "series"), where("type", "in", ["Novel", "novel", "LN", "WN"]), limit(500))),
        getDocs(query(collection(db, "series"), where("sourceName", "==", "Metoya Blog"), limit(500))),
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
        ? mergeDuplicateNovels(items)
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

        const bundled = parseChapterArray(seriesSnap.id, raw.chapters);
        const volChapters = (base.volumes || []).flatMap((v) => v.chapters);
        const chapSnap = await getDocs(collection(db, "series", slug, "chapters"));
        const subChapters = chapSnap.docs.map((d) =>
          parseChapterArray(seriesSnap.id, [{ id: d.id, ...d.data() }])[0]
        );

        const mergedMap = new Map<string, ChapterSummary>();
        for (const ch of [...bundled, ...volChapters, ...subChapters]) {
          if (!ch) continue;
          const key = `${ch.source || "default"}::${ch.number}`;
          mergedMap.set(key, ch);
        }

        const chapters = Array.from(mergedMap.values()).sort((a, b) => a.number - b.number);
        const volumes = isNovelSeries(base)
          ? base.volumes && base.volumes.length > 0
            ? base.volumes
            : groupChaptersIntoVolumes(base.title, chapters)
          : undefined;

        return {
          ...base,
          chapters: chapters.length > 0 ? chapters : base.chapters,
          volumes,
        };
      }
    } catch (err) {
      console.warn(`Fallback ke mock untuk slug "${slug}":`, err);
    }
  }

  const mock = getSeriesBySlug(slug);
  if (!mock) return null;
  return isNovelSeries(mock)
    ? { ...mock, volumes: groupChaptersIntoVolumes(mock.title, mock.chapters) }
    : mock;
}

export function getGenresFromSeries(items: Series[]): string[] {
  return Array.from(new Set(items.flatMap((s) => s.genres))).sort();
}

export function getDefaultCatalog(): Series[] {
  return MOCK_SERIES;
}
