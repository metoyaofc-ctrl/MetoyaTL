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
const MAX_SERIES_PER_RUN = Number(process.env.MANGADEX_MAX_SERIES || 3);
const MAX_CHAPTERS_PER_SERIES = Number(process.env.MANGADEX_MAX_CHAPTERS || 100);
const SLEEP_MS = 180;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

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

/**
 * Mengambil seluruh daftar chapter Bahasa Indonesia (`translatedLanguage[]=id`)
 * dari Chapter 1 (paling awal) hingga terbaru melalui endpoint `/manga/{id}/feed`.
 */
async function fetchFullIndonesianFeed(client, mangaId, maxChapters) {
  const chapters = [];
  const seenNumbers = new Set();
  const pageSize = 100;
  let offset = 0;

  while (chapters.length < maxChapters) {
    const sp = new URLSearchParams();
    sp.set("limit", String(pageSize));
    sp.set("offset", String(offset));
    sp.set("order[chapter]", "asc");
    sp.set("includeExternalUrl", "0");
    sp.set("includeFuturePublishAt", "0");
    sp.append("translatedLanguage[]", "id");

    const res = await withRetry(() => client.get(`/manga/${mangaId}/feed?${sp.toString()}`));
    const batch = res.data?.data ?? [];
    if (!Array.isArray(batch) || batch.length === 0) break;

    for (const ch of batch) {
      if (chapters.length >= maxChapters) break;
      const attrs = ch.attributes || {};
      if (attrs.externalUrl || attrs.pages === 0) continue;

      const chapterNumber = parseChapterNumber(attrs.chapter);
      if (chapterNumber === null) continue;
      // Jika ada beberapa grup scanlation di nomor chapter sama, ambil 1 saja
      if (seenNumbers.has(chapterNumber)) continue;

      seenNumbers.add(chapterNumber);
      chapters.push({ ch, chapterNumber });
    }

    const total = Number(res.data?.total ?? 0);
    offset += batch.length;
    if (offset >= total || batch.length < pageSize) break;
    await sleep(SLEEP_MS);
  }

  return chapters;
}

/**
 * MangaDex Scraper khusus Bahasa Indonesia (`id`):
 * 1. Cari komik yang baru saja mendapat update chapter Bahasa Indonesia.
 * 2. Ambil seluruh chapter Bahasa Indonesia dari paling awal (Chapter 1) s.d. terbaru.
 * 3. Ambil metadata lengkap (cover, sinopsis, genre, author, tipe Manga/Manhwa/Manhua).
 */
export async function fetchMangaDexLatest(limitSeries = MAX_SERIES_PER_RUN) {
  const client = createHttpClient({
    baseURL: BASE_URL,
    userAgent: MANGADEX_UA,
    accept: "application/json",
  });
  const mangaCache = new Map();

  const sp = new URLSearchParams();
  sp.set("limit", "40");
  sp.set("order[publishAt]", "desc");
  sp.set("includeExternalUrl", "0");
  sp.set("includeFuturePublishAt", "0");
  sp.append("translatedLanguage[]", "id");
  sp.append("includes[]", "manga");
  sp.append("contentRating[]", "safe");
  sp.append("contentRating[]", "suggestive");

  const latestRes = await withRetry(() => client.get(`/chapter?${sp.toString()}`));
  const rawLatest = latestRes.data?.data ?? [];

  if (!Array.isArray(rawLatest) || rawLatest.length === 0) {
    logger.warn("MangaDex API", "Tidak ada chapter Bahasa Indonesia yang ditemukan.", {
      status: latestRes.status,
      total: latestRes.data?.total,
      errors: latestRes.data?.errors || null,
    });
    return [];
  }

  // Kumpulkan mangaId unik yang baru update (maks `limitSeries` judul per siklus agar aman dari rate limit)
  const targetMangaIds = [];
  for (const ch of rawLatest) {
    if (targetMangaIds.length >= limitSeries) break;
    const mangaRel = (ch.relationships || []).find((r) => r.type === "manga");
    if (!mangaRel || targetMangaIds.includes(mangaRel.id)) continue;
    targetMangaIds.push(mangaRel.id);
  }

  logger.info(
    "MangaDex API",
    `HTTP ${latestRes.status} — ditemukan ${rawLatest.length} update ID terbaru; memproses ${targetMangaIds.length} judul lengkap dari Ch. 1.`
  );

  const results = [];

  for (const mangaId of targetMangaIds) {
    const meta = await fetchMangaMetadata(client, mangaId, mangaCache);
    if (!meta) continue;

    const fullChapters = await fetchFullIndonesianFeed(
      client,
      mangaId,
      MAX_CHAPTERS_PER_SERIES
    );

    logger.info(
      "MangaDex API",
      `Judul "${meta.title}" (${meta.type}) — ditemukan ${fullChapters.length} chapter Bahasa Indonesia.`
    );

    for (const { ch, chapterNumber } of fullChapters) {
      const attrs = ch.attributes || {};
      let images = [];
      try {
        const atHomeRes = await withRetry(
          () => client.get(`/at-home/server/${ch.id}`),
          1,
          1000
        );
        const host = atHomeRes.data?.baseUrl;
        const hash = atHomeRes.data?.chapter?.hash;
        const files =
          atHomeRes.data?.chapter?.dataSaver || atHomeRes.data?.chapter?.data || [];
        if (host && hash && files.length > 0) {
          images = files.slice(0, 60).map((f) => `${host}/data-saver/${hash}/${f}`);
        }
        await sleep(SLEEP_MS);
      } catch (err) {
        logger.warn(
          "MangaDex API",
          `Lewati gambar "${meta.title}" Ch. ${chapterNumber}: ${formatHttpError(err)}`
        );
      }

      results.push({
        sourceName: "MangaDex API (ID)",
        slug: slugify(meta.title),
        title: meta.title,
        altTitles: meta.altTitles,
        type: meta.type,
        status: meta.status,
        author: meta.author,
        artist: meta.artist,
        genres: meta.genres,
        synopsis: meta.synopsis,
        coverUrl: meta.coverUrl,
        chapterNumber,
        chapterTitle: attrs.title || `Chapter ${chapterNumber}`,
        releasedAt: attrs.publishAt || new Date().toISOString(),
        sourceUrl: `https://mangadex.org/chapter/${ch.id}`,
        images,
      });
    }
  }

  return results;
}
