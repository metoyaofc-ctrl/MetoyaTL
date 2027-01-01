import {
  MANGADEX_UA,
  createHttpClient,
  formatHttpError,
  parseChapterNumber,
  slugify,
  withRetry,
} from "../utils.js";
import { logger } from "../logger.js";

const BASE_URL = process.env.MANGADEX_API_BASE || "https://api.mangadex.org";

function inferSeriesType(originalLanguage) {
  if (originalLanguage === "ko") return "Manhwa";
  if (originalLanguage === "zh" || originalLanguage === "zh-hk") return "Manhua";
  return "Manga";
}

function mapStatus(status) {
  if (status === "completed") return "Completed";
  if (status === "hiatus") return "Hiatus";
  return "Ongoing";
}

function pickLocalizedText(obj = {}) {
  return obj.id || obj.en || obj.ja || Object.values(obj)[0] || "";
}

async function fetchMangaMetadata(client, mangaId, cache) {
  if (cache.has(mangaId)) return cache.get(mangaId);

  try {
    const sp = new URLSearchParams();
    sp.append("includes[]", "cover_art");
    sp.append("includes[]", "author");
    sp.append("includes[]", "artist");

    const res = await withRetry(() => client.get(`/manga/${mangaId}?${sp.toString()}`));
    const data = res.data?.data;
    if (!data) return null;

    const attrs = data.attributes || {};
    const rels = data.relationships || [];

    const coverRel = rels.find((r) => r.type === "cover_art");
    const coverFile = coverRel?.attributes?.fileName;
    const coverUrl = coverFile
      ? `https://uploads.mangadex.org/covers/${mangaId}/${coverFile}.512.jpg`
      : "";

    const authorRel = rels.find((r) => r.type === "author");
    const artistRel = rels.find((r) => r.type === "artist");

    const title = pickLocalizedText(attrs.title) || "Tanpa Judul";
    const altTitles = (attrs.altTitles || [])
      .map((entry) => Object.values(entry || {})[0])
      .filter((t) => typeof t === "string" && t !== title)
      .slice(0, 4);

    const genres = (attrs.tags || [])
      .map((tag) => pickLocalizedText(tag?.attributes?.name))
      .filter(Boolean)
      .slice(0, 6);

    const synopsis =
      pickLocalizedText(attrs.description) ||
      "Sinopsis belum tersedia dari sumber.";

    const meta = {
      title,
      altTitles,
      type: inferSeriesType(attrs.originalLanguage),
      status: mapStatus(attrs.status),
      author: authorRel?.attributes?.name || "Unknown",
      artist: artistRel?.attributes?.name || "",
      genres,
      synopsis,
      coverUrl,
    };

    cache.set(mangaId, meta);
    return meta;
  } catch (err) {
    logger.warn("MangaDex API", `Gagal ambil metadata manga ${mangaId}: ${formatHttpError(err)}`);
    cache.set(mangaId, null);
    return null;
  }
}

export async function fetchMangaDexLatest(limit = 10) {
  const client = createHttpClient({
    baseURL: BASE_URL,
    userAgent: MANGADEX_UA,
    accept: "application/json",
  });
  const mangaCache = new Map();

  // Gunakan URLSearchParams eksplisit agar format array key[] konsisten
  // includeExternalUrl=0 & includeFuturePublishAt=0 memastikan hanya chapter
  // yang benar-benar bisa dibaca langsung di MangaDex (punya gambar) yang diambil.
  const sp = new URLSearchParams();
  sp.set("limit", String(Math.max(limit * 3, 30)));
  sp.set("order[publishAt]", "desc");
  sp.set("includeExternalUrl", "0");
  sp.set("includeFuturePublishAt", "0");
  sp.append("translatedLanguage[]", "id");
  sp.append("translatedLanguage[]", "en");
  sp.append("includes[]", "manga");
  sp.append("contentRating[]", "safe");
  sp.append("contentRating[]", "suggestive");

  const chapterRes = await withRetry(() => client.get(`/chapter?${sp.toString()}`));
  const rawChapters = chapterRes.data?.data ?? [];

  if (!Array.isArray(rawChapters) || rawChapters.length === 0) {
    logger.warn("MangaDex API", "Respons HTTP OK tetapi data chapter kosong.", {
      status: chapterRes.status,
      result: chapterRes.data?.result,
      total: chapterRes.data?.total,
      errors: chapterRes.data?.errors || null,
    });
    return [];
  }

  logger.info("MangaDex API", `HTTP ${chapterRes.status} — diterima ${rawChapters.length} chapter mentah.`, {
    totalAvailable: chapterRes.data?.total,
  });

  const results = [];
  let skippedNoManga = 0;
  let skippedNoChapterNum = 0;
  let skippedExternal = 0;

  for (const ch of rawChapters) {
    if (results.length >= limit) break;

    const attrs = ch.attributes || {};
    if (attrs.externalUrl || attrs.pages === 0) {
      skippedExternal++;
      continue;
    }

    const mangaRel = (ch.relationships || []).find((r) => r.type === "manga");
    if (!mangaRel) {
      skippedNoManga++;
      continue;
    }

    const chapterNumber = parseChapterNumber(attrs.chapter);
    if (chapterNumber === null) {
      skippedNoChapterNum++;
      continue;
    }

    const meta = await fetchMangaMetadata(client, mangaRel.id, mangaCache);
    const fallbackTitle = pickLocalizedText(mangaRel.attributes?.title) || "Tanpa Judul";
    const title = meta?.title || fallbackTitle;

    let images = [];
    try {
      const atHomeRes = await withRetry(() => client.get(`/at-home/server/${ch.id}`), 1, 1000);
      const host = atHomeRes.data?.baseUrl;
      const hash = atHomeRes.data?.chapter?.hash;
      const files = atHomeRes.data?.chapter?.dataSaver || atHomeRes.data?.chapter?.data || [];
      if (host && hash && files.length > 0) {
        images = files.slice(0, 60).map((f) => `${host}/data-saver/${hash}/${f}`);
      }
    } catch (err) {
      logger.warn("MangaDex API", `Lewati gambar chapter ${ch.id}: ${formatHttpError(err)}`);
    }

    results.push({
      sourceName: "MangaDex API",
      slug: slugify(title),
      title,
      altTitles: meta?.altTitles || [],
      type: meta?.type || "Manga",
      status: meta?.status || "Ongoing",
      author: meta?.author || "Unknown",
      artist: meta?.artist || "",
      genres: meta?.genres || [],
      synopsis: meta?.synopsis || "",
      coverUrl: meta?.coverUrl || "",
      chapterNumber,
      chapterTitle: attrs.title || `Chapter ${chapterNumber}`,
      releasedAt: attrs.publishAt || new Date().toISOString(),
      sourceUrl: `https://mangadex.org/chapter/${ch.id}`,
      images,
    });
  }

  if (results.length === 0) {
    logger.warn("MangaDex API", "Semua chapter terfilter habis.", {
      rawCount: rawChapters.length,
      skippedNoManga,
      skippedNoChapterNum,
      skippedExternal,
    });
  }

  return results;
}
