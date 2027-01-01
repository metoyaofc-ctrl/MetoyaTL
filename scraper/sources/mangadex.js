import {
  MANGADEX_UA,
  createHttpClient,
  formatHttpError,
  normalizeTitle,
  parseChapterNumber,
  sleep,
  slugify,
  withRetry,
} from "../utils.js";
import { logger } from "../logger.js";
import { getSyncCursor, saveSyncCursor } from "../db.js";

const BASE_URL = process.env.MANGADEX_API_BASE || "https://api.mangadex.org";
const MANGA_PAGE_LIMIT = Number(process.env.MANGADEX_PAGE_LIMIT || 100);
const PAGES_PER_RUN = Number(process.env.MANGADEX_PAGES_PER_RUN || 5);
const SLEEP_MS = 250;

// Judul yang selalu disinkronkan di setiap siklus (tanpa menunggu giliran kursor offset)
const PINNED_MANGA_IDS = [
  "a76b6b97-e434-40d6-b7c5-6026d22986d6", // Maryoku Kare no Dark Elf (Metoya Translation)
];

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

function pickTitle(obj = {}) {
  return obj.id || obj.en || obj["ja-ro"] || obj.ja || Object.values(obj)[0] || "";
}

function pickSynopsis(obj = {}) {
  return obj.id || obj.en || "";
}

function pickTagName(obj = {}) {
  return obj.id || obj.en || Object.values(obj)[0] || "";
}

async function fetchCoverFallback(client, mangaId) {
  try {
    const sp = new URLSearchParams();
    sp.append("manga[]", mangaId);
    sp.set("limit", "1");
    const res = await withRetry(
      () => client.get(`/cover?${sp.toString()}`),
      2,
      1500
    );
    const fileName = res.data?.data?.[0]?.attributes?.fileName;
    if (fileName) {
      return `https://uploads.mangadex.org/covers/${mangaId}/${fileName}.512.jpg`;
    }
  } catch (err) {
    logger.warn(
      "MangaDex API",
      `Fallback cover gagal untuk ${mangaId}: ${formatHttpError(err)}`
    );
  }
  return "";
}

async function extractMangaMetadata(client, data) {
  const mangaId = data.id;
  const attrs = data.attributes || {};
  const rels = data.relationships || [];

  const coverRel = rels.find((r) => r.type === "cover_art");
  const coverFile = coverRel?.attributes?.fileName;
  let coverUrl = coverFile
    ? `https://uploads.mangadex.org/covers/${mangaId}/${coverFile}.512.jpg`
    : "";

  if (!coverUrl) {
    coverUrl = await fetchCoverFallback(client, mangaId);
  }

  const authorRel = rels.find((r) => r.type === "author");
  const artistRel = rels.find((r) => r.type === "artist");

  const title = pickTitle(attrs.title) || "Tanpa Judul";
  const altTitles = Array.from(
    new Set(
      (attrs.altTitles || [])
        .map((entry) => Object.values(entry || {})[0])
        .filter((t) => typeof t === "string" && t.trim().length > 0 && t !== title)
    )
  ).slice(0, 8);

  const genres = (attrs.tags || [])
    .map((tag) => pickTagName(tag?.attributes?.name))
    .filter(Boolean)
    .slice(0, 6);

  const synopsis =
    pickSynopsis(attrs.description) ||
    "Sinopsis Bahasa Indonesia belum tersedia.";

  return {
    mangadexId: mangaId,
    title,
    normalizedTitle: normalizeTitle(title),
    altTitles,
    type: inferSeriesType(attrs.originalLanguage),
    status: mapStatus(attrs.status),
    author: authorRel?.attributes?.name || "Unknown",
    artist: artistRel?.attributes?.name || "",
    genres,
    synopsis,
    cover: coverUrl,
    coverUrl,
  };
}

/**
 * Mengambil seluruh daftar chapter Bahasa Indonesia (`translatedLanguage[]=id`)
 * dari `/manga/{id}/feed` dengan `includeFutureUpdates=0` dan `limit=100`.
 * Menolak chapter jika `attributes.translatedLanguage !== 'id'`.
 */
async function fetchAllIndonesianChapters(client, mangaId) {
  const chapters = [];
  const seenNumbers = new Set();
  const pageSize = 100;
  let offset = 0;
  let rejectedNonId = 0;

  while (true) {
    const sp = new URLSearchParams();
    sp.set("limit", String(pageSize));
    sp.set("offset", String(offset));
    sp.set("order[chapter]", "asc");
    sp.set("includeExternalUrl", "0");
    sp.set("includeFutureUpdates", "0");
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
      // Filter ketat Bahasa Indonesia saja
      if (attrs.translatedLanguage !== "id") {
        rejectedNonId++;
        continue;
      }
      if (attrs.externalUrl || attrs.pages === 0) continue;

      const chapterNumber = parseChapterNumber(attrs.chapter);
      if (chapterNumber === null) continue;
      if (seenNumbers.has(chapterNumber)) continue;

      seenNumbers.add(chapterNumber);
      chapters.push({
        mangadexChapterId: ch.id,
        translatedLanguage: "id",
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

  return { chapters, rejectedNonId };
}

/**
 * Bulk Catalog Indexer MangaDex Bahasa Indonesia (Popular-First):
 * - Memproses `MANGADEX_PAGES_PER_RUN` (default 5 halaman × 100 = 500 judul populer)
 * - Kursor `offset` disimpan di Firestore `meta/mangadex_sync`, reset ke 0 setelah selesai
 * - Hanya menyimpan judul yang memiliki >= 1 chapter Bahasa Indonesia valid (`translatedLanguage === 'id'`)
 * - Tanpa memanggil `/at-home/server/{id}` saat indexing
 */
export async function fetchMangaDexLatest() {
  const client = createHttpClient({
    baseURL: BASE_URL,
    userAgent: MANGADEX_UA,
    accept: "application/json",
    timeout: 20000,
  });

  const cursor = await getSyncCursor("mangadex_sync");
  let currentOffset = cursor.offset || 0;
  const limit = Math.min(Math.max(MANGA_PAGE_LIMIT, 1), 100);
  const pagesToProcess = Math.max(PAGES_PER_RUN, 1);

  const results = [];
  let totalAvailable = cursor.total || 0;
  let completedFullScan = false;
  let skippedZeroIdSeries = 0;
  let totalRejectedNonId = 0;
  const processedMangaIds = new Set();

  // 0. Sinkronkan PINNED_MANGA_IDS terlebih dahulu di setiap siklus
  for (const pinnedId of PINNED_MANGA_IDS) {
    try {
      const spPin = new URLSearchParams();
      spPin.append("includes[]", "cover_art");
      spPin.append("includes[]", "author");
      spPin.append("includes[]", "artist");

      const pinRes = await withRetry(
        () => client.get(`/manga/${pinnedId}?${spPin.toString()}`),
        3,
        2000,
        (err, waitMs, attempt) => {
          logger.warn(
            "MangaDex API",
            `Retry #${attempt} pinned manga ${pinnedId} setelah ${Math.round(waitMs / 1000)}s: ${formatHttpError(err)}`
          );
        }
      );
      const rawPinned = pinRes.data?.data;
      if (!rawPinned) continue;

      const meta = await extractMangaMetadata(client, rawPinned);
      const feed = await fetchAllIndonesianChapters(client, meta.mangadexId);
      totalRejectedNonId += feed.rejectedNonId;
      processedMangaIds.add(meta.mangadexId);

      logger.info(
        "MangaDex API",
        `Pinned "${meta.title}" (${meta.mangadexId}) — ${feed.chapters.length} chapter Bahasa Indonesia.`
      );

      for (const ch of feed.chapters) {
        results.push({
          source: "mangadex",
          sourceName: "MangaDex",
          mangadexId: meta.mangadexId,
          mangadexChapterId: ch.mangadexChapterId,
          translatedLanguage: "id",
          slug: slugify(meta.title),
          title: meta.title,
          normalizedTitle: meta.normalizedTitle,
          altTitles: meta.altTitles,
          type: meta.type,
          language: "INA",
          status: meta.status,
          author: meta.author,
          artist: meta.artist,
          genres: meta.genres,
          synopsis: meta.synopsis,
          cover: meta.cover,
          coverUrl: meta.coverUrl,
          refreshCover: true,
          forceMetadataSync: true,
          chapterNumber: ch.chapterNumber,
          chapterTitle: ch.chapterTitle,
          releasedAt: ch.releasedAt,
          sourceUrl: ch.sourceUrl,
        });
      }
      await sleep(SLEEP_MS);
    } catch (err) {
      logger.warn(
        "MangaDex API",
        `Gagal sinkronisasi pinned manga ${pinnedId}: ${formatHttpError(err)}`
      );
    }
  }

  for (let pageIdx = 0; pageIdx < pagesToProcess; pageIdx++) {
    const sp = new URLSearchParams();
    sp.set("limit", String(limit));
    sp.set("offset", String(currentOffset));
    sp.set("order[followedCount]", "desc");
    sp.append("availableTranslatedLanguage[]", "id");
    sp.append("includes[]", "cover_art");
    sp.append("includes[]", "author");
    sp.append("includes[]", "artist");
    sp.append("contentRating[]", "safe");
    sp.append("contentRating[]", "suggestive");

    const requestUrl = `/manga?${sp.toString()}`;
    logger.info(
      "MangaDex API",
      `Halaman ${pageIdx + 1}/${pagesToProcess} — mengindeks katalog populer ID (offset=${currentOffset}, limit=${limit})...`
    );

    const listRes = await withRetry(
      () => client.get(requestUrl),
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
    totalAvailable = Number(listRes.data?.total ?? totalAvailable);

    if (!Array.isArray(mangaList) || mangaList.length === 0) {
      completedFullScan = true;
      currentOffset = 0;
      logger.info("MangaDex API", "Batch katalog kosong — reset offset ke 0.");
      break;
    }

    logger.info(
      "MangaDex API",
      `HTTP ${listRes.status} — diterima ${mangaList.length} judul (url=${BASE_URL}${requestUrl}, total katalog ID=${totalAvailable}).`
    );

    for (const rawManga of mangaList) {
      if (processedMangaIds.has(rawManga.id)) continue;
      processedMangaIds.add(rawManga.id);
      const meta = await extractMangaMetadata(client, rawManga);
      let chapters = [];
      try {
        const feed = await fetchAllIndonesianChapters(client, meta.mangadexId);
        chapters = feed.chapters;
        totalRejectedNonId += feed.rejectedNonId;
      } catch (err) {
        logger.warn(
          "MangaDex API",
          `Lewati feed "${meta.title}" (${meta.mangadexId}): ${formatHttpError(err)}`
        );
        continue;
      }

      // Jangan simpan ke Firestore jika 0 chapter Bahasa Indonesia valid
      if (chapters.length === 0) {
        skippedZeroIdSeries++;
        continue;
      }

      for (const ch of chapters) {
        results.push({
          source: "mangadex",
          sourceName: "MangaDex",
          mangadexId: meta.mangadexId,
          mangadexChapterId: ch.mangadexChapterId,
          translatedLanguage: "id",
          slug: slugify(meta.title),
          title: meta.title,
          normalizedTitle: meta.normalizedTitle,
          altTitles: meta.altTitles,
          type: meta.type,
          status: meta.status,
          author: meta.author,
          artist: meta.artist,
          genres: meta.genres,
          synopsis: meta.synopsis,
          cover: meta.cover,
          coverUrl: meta.coverUrl,
          chapterNumber: ch.chapterNumber,
          chapterTitle: ch.chapterTitle,
          releasedAt: ch.releasedAt,
          sourceUrl: ch.sourceUrl,
        });
      }

      await sleep(SLEEP_MS);
    }

    currentOffset += mangaList.length;
    if (currentOffset >= totalAvailable || mangaList.length < limit) {
      completedFullScan = true;
      currentOffset = 0;
      break;
    }
  }

  await saveSyncCursor("mangadex_sync", {
    offset: currentOffset,
    total: totalAvailable,
    ...(completedFullScan ? { lastFullScanAt: new Date().toISOString() } : {}),
  });

  logger.info("MangaDex API", "Ringkasan sinkronisasi MangaDex (ID only).", {
    totalChaptersIndexed: results.length,
    skippedZeroIdSeries,
    rejectedNonIdChapters: totalRejectedNonId,
    nextOffset: currentOffset,
    completedFullScan,
  });

  return results;
}
