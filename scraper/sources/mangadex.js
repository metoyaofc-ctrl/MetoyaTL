import {
  MANGADEX_UA,
  createHttpClient,
  formatHttpError,
  parseChapterNumber,
  sleep,
  slugify,
  withRetry,
} from "../utils.js";
import { logger } from "../logger.js";
import { getSyncCursor, saveSyncCursor } from "../db.js";

const BASE_URL = process.env.MANGADEX_API_BASE || "https://api.mangadex.org";
const MANGA_PAGE_LIMIT = Number(process.env.MANGADEX_PAGE_LIMIT || 100);
const SLEEP_MS = 250;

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

function extractMangaMetadata(data) {
  const mangaId = data.id;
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

  return {
    mangadexId: mangaId,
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
}

/**
 * Mengambil seluruh daftar chapter Bahasa Indonesia dari `/manga/{id}/feed`
 * TANPA memanggil `/at-home/server/{id}` sehingga tidak memicu HTTP 429.
 * URL gambar akan diambil secara on-demand oleh endpoint Next.js saat reader dibuka.
 */
async function fetchAllIndonesianChapters(client, mangaId) {
  const chapters = [];
  const seenNumbers = new Set();
  const pageSize = 100;
  let offset = 0;

  while (true) {
    const sp = new URLSearchParams();
    sp.set("limit", String(pageSize));
    sp.set("offset", String(offset));
    sp.set("order[chapter]", "asc");
    sp.set("includeExternalUrl", "0");
    sp.set("includeFuturePublishAt", "0");
    sp.append("translatedLanguage[]", "id");

    const res = await withRetry(
      () => client.get(`/manga/${mangaId}/feed?${sp.toString()}`),
      3,
      2000,
      (err, waitMs, attempt) => {
        logger.warn(
          "MangaDex API",
          `Retry #${attempt} feed manga ${mangaId} setelah ${Math.round(waitMs / 1000)}s: ${formatHttpError(err)}`
        );
      }
    );

    const batch = res.data?.data ?? [];
    if (!Array.isArray(batch) || batch.length === 0) break;

    for (const ch of batch) {
      const attrs = ch.attributes || {};
      if (attrs.externalUrl || attrs.pages === 0) continue;

      const chapterNumber = parseChapterNumber(attrs.chapter);
      if (chapterNumber === null) continue;
      if (seenNumbers.has(chapterNumber)) continue;

      seenNumbers.add(chapterNumber);
      chapters.push({
        mangadexChapterId: ch.id,
        chapterNumber,
        chapterTitle: attrs.title || `Chapter ${chapterNumber}`,
        releasedAt: attrs.publishAt || new Date().toISOString(),
        sourceUrl: `https://mangadex.org/chapter/${ch.id}`,
      });
    }

    const total = Number(res.data?.total ?? 0);
    offset += batch.length;
    if (offset >= total || batch.length < pageSize) break;
    await sleep(SLEEP_MS);
  }

  return chapters;
}

/**
 * Bulk Catalog Indexer MangaDex Bahasa Indonesia:
 * - Membaca kursor `offset` dari Firestore `meta/mangadex_sync`
 * - Memanggil `GET /manga?availableTranslatedLanguage[]=id&limit=100&offset=...`
 * - Mengindeks metadata + seluruh chapter ID dari `/feed` TANPA `/at-home/server/{id}`
 * - Setelah seluruh offset selesai dipindai, reset `offset` kembali ke `0`
 */
export async function fetchMangaDexLatest() {
  const client = createHttpClient({
    baseURL: BASE_URL,
    userAgent: MANGADEX_UA,
    accept: "application/json",
    timeout: 20000,
  });

  const cursor = await getSyncCursor("mangadex_sync");
  const currentOffset = cursor.offset || 0;
  const limit = Math.min(Math.max(MANGA_PAGE_LIMIT, 1), 100);

  const sp = new URLSearchParams();
  sp.set("limit", String(limit));
  sp.set("offset", String(currentOffset));
  sp.set("order[latestUploadedChapter]", "desc");
  sp.append("availableTranslatedLanguage[]", "id");
  sp.append("includes[]", "cover_art");
  sp.append("includes[]", "author");
  sp.append("includes[]", "artist");
  sp.append("contentRating[]", "safe");
  sp.append("contentRating[]", "suggestive");

  logger.info(
    "MangaDex API",
    `Mengindeks katalog Bahasa Indonesia (offset=${currentOffset}, limit=${limit})...`
  );

  const listRes = await withRetry(
    () => client.get(`/manga?${sp.toString()}`),
    3,
    2000,
    (err, waitMs, attempt) => {
      logger.warn(
        "MangaDex API",
        `Retry #${attempt} katalog manga setelah ${Math.round(waitMs / 1000)}s: ${formatHttpError(err)}`
      );
    }
  );

  const mangaList = listRes.data?.data ?? [];
  const totalAvailable = Number(listRes.data?.total ?? 0);

  if (!Array.isArray(mangaList) || mangaList.length === 0) {
    logger.warn("MangaDex API", "Batch katalog kosong — reset offset ke 0.", {
      status: listRes.status,
      currentOffset,
      totalAvailable,
    });
    await saveSyncCursor("mangadex_sync", {
      offset: 0,
      total: totalAvailable,
      lastFullScanAt: new Date().toISOString(),
    });
    return [];
  }

  logger.info(
    "MangaDex API",
    `HTTP ${listRes.status} — diterima ${mangaList.length} judul (total katalog ID: ${totalAvailable}).`
  );

  const results = [];
  for (const rawManga of mangaList) {
    const meta = extractMangaMetadata(rawManga);
    let chapters = [];
    try {
      chapters = await fetchAllIndonesianChapters(client, meta.mangadexId);
    } catch (err) {
      logger.warn(
        "MangaDex API",
        `Lewati feed "${meta.title}" (${meta.mangadexId}): ${formatHttpError(err)}`
      );
      continue;
    }

    for (const ch of chapters) {
      results.push({
        sourceName: "MangaDex API (ID)",
        mangadexId: meta.mangadexId,
        mangadexChapterId: ch.mangadexChapterId,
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
        chapterNumber: ch.chapterNumber,
        chapterTitle: ch.chapterTitle,
        releasedAt: ch.releasedAt,
        sourceUrl: ch.sourceUrl,
      });
    }

    await sleep(SLEEP_MS);
  }

  const nextOffset = currentOffset + mangaList.length;
  const completedFullScan = nextOffset >= totalAvailable || mangaList.length < limit;
  await saveSyncCursor("mangadex_sync", {
    offset: completedFullScan ? 0 : nextOffset,
    total: totalAvailable,
    ...(completedFullScan ? { lastFullScanAt: new Date().toISOString() } : {}),
  });

  if (completedFullScan) {
    logger.info(
      "MangaDex API",
      `Seluruh katalog selesai dipindai (${totalAvailable} judul). Offset di-reset ke 0.`
    );
  }

  return results;
}
