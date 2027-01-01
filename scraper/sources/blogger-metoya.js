import * as cheerio from "cheerio";
import {
  createHttpClient,
  formatHttpError,
  normalizeTitle,
  normalizeNovelBaseTitle,
  stripNovelSuffixes,
  extractVolumeInfo,
  parseChapterNumber,
  sleep,
  slugify,
  withRetry,
} from "../utils.js";
import { logger } from "../logger.js";

/**
 * Adapter resmi Feed JSON Blogger untuk Novel & Manga dari Metoya Blog.
 * Default aktif menggunakan env `BLOGGER_BASE_URL` (tanpa kredensial).
 *
 * Fitur:
 * - Pagination `start-index += entries.length` hingga seluruh postingan terambil (mis. 234+ post)
 * - Regex chapter fleksibel: Chapter, Ch., Bab, Ep., Prolog, Epilog, Vol. X Part Y, Side Story
 * - Deteksi akurat Manga vs Novel dari label kategori; fallback heuristik isi HTML
 *   (>= 3 gambar non-placeholder dengan teks pendek -> Manga; teks panjang -> Novel)
 * - Mengecualikan "Maryoku Kare no Dark Elf" (dipindahkan penuh ke MangaDex)
 */
const DEFAULT_BLOGGER_URL = "https://metoya.blogspot.com";
const BLOGGER_BASE_URL = (process.env.BLOGGER_BASE_URL || DEFAULT_BLOGGER_URL).replace(
  /\/+$/,
  ""
);
const PAGE_SIZE = 150;
const SLEEP_MS = 200;

const EXCLUDED_NORMALIZED_TITLES = new Set(["maryoku kare no dark elf"]);

function extractAllValidImages(html = "") {
  if (!html) return [];
  const $ = cheerio.load(html);
  const images = [];
  $("img").each((_, el) => {
    const src = ($(el).attr("src") || $(el).attr("data-src") || "").trim();
    if (!src) return;
    if (src.toLowerCase().includes("placeholder.com")) return;
    if (src.startsWith("data:")) return;
    if (!images.includes(src)) images.push(src);
  });
  return images;
}

function sanitizePostHtml(html = "") {
  const $ = cheerio.load(html || "", null, false);
  $("script, style, iframe, object, embed, form, input, button").remove();
  $("*").each((_, el) => {
    const attribs = el.attribs || {};
    for (const key of Object.keys(attribs)) {
      if (key.toLowerCase().startsWith("on")) {
        $(el).removeAttr(key);
      }
    }
  });
  return $.html().trim();
}

function extractParagraphsFromHtml(html = "") {
  const $ = cheerio.load(html || "", null, false);
  const paragraphs = [];
  $("p, div").each((_, el) => {
    if ($(el).children("p, div").length > 0) return;
    const text = $(el).text().replace(/\s+/g, " ").trim();
    if (text.length > 0) paragraphs.push(text);
  });
  if (paragraphs.length === 0) {
    return $.text()
      .split(/\n+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return paragraphs;
}

function inferTypeAndLanguage(labels = [], images = [], plainTextLength = 0) {
  const lower = labels.map((l) => String(l).trim().toLowerCase());

  // Bahasa
  let language = "INA";
  if (lower.some((l) => /\beng\b|english|inggris/.test(l))) {
    language = "ENG";
  } else if (lower.some((l) => /\bina\b|\bid\b|indonesia/.test(l))) {
    language = "INA";
  }

  // Tipe dari label kategori (case-insensitive)
  let type = null;
  if (lower.some((l) => /manga|komik|manhwa|manhua/.test(l))) {
    type = "Manga";
  } else if (lower.some((l) => /\bln\b|\bwn\b|novel|light\s*novel|web\s*novel/.test(l))) {
    type = "Novel";
  }

  // Fallback heuristik isi HTML jika label tidak menentukan tipe
  if (!type) {
    if (images.length >= 3 && plainTextLength < 1200) {
      type = "Manga";
    } else {
      type = "Novel";
    }
  }

  return { type, language };
}

/**
 * Regex deteksi chapter fleksibel:
 * - "Judul Chapter 004", "Judul Ch. 12", "Judul Bab 3", "Judul Ep. 5"
 * - "Judul Vol. 1 Part 2", "Judul Vol 2 Bagian 1"
 * - "Judul Prolog", "Judul Prologue", "Judul Epilog", "Judul Epilogue"
 * - "Judul Side Story 1", "Judul Extra 1"
 */
export function parseBloggerSeriesAndChapter(postTitle = "") {
  const raw = String(postTitle).trim();
  if (!raw) return null;

  // Vol. X Part Y
  const volPart = raw.match(
    /^(.*?)\s+vol(?:ume)?\.?\s*0*(\d+(?:\.\d+)?)\s*(?:part|bagian|ch\.?|chapter)\s*0*(\d+(?:\.\d+)?)\b(.*)$/i
  );
  if (volPart) {
    const seriesTitle = volPart[1].replace(/[-:–—|]+$/, "").trim();
    const vol = Number(volPart[2]);
    const part = Number(volPart[3]);
    if (seriesTitle && Number.isFinite(vol) && Number.isFinite(part)) {
      const suffix = (volPart[4] || "").replace(/^[-:–—|\s]+/, "").trim();
      return {
        seriesTitle,
        chapterNumber: Number(`${vol}.${String(part).padStart(2, "0")}`),
        chapterTitle: suffix ? `Vol. ${vol} Part ${part} — ${suffix}` : `Vol. ${vol} Part ${part}`,
      };
    }
  }

  // Chapter / Ch. / Bab / Ep.
  const std = raw.match(/^(.*?)\s+(?:chapter|ch\.?|bab|ep\.?)\s*0*(\d+(?:\.\d+)?)\b(.*)$/i);
  if (std) {
    const seriesTitle = std[1].replace(/[-:–—|]+$/, "").trim();
    const chapterNumber = parseChapterNumber(std[2]);
    const suffix = (std[3] || "").replace(/^[-:–—|\s]+/, "").trim();
    if (seriesTitle && chapterNumber !== null) {
      return {
        seriesTitle,
        chapterNumber,
        chapterTitle: suffix || `Chapter ${chapterNumber}`,
      };
    }
  }

  // Prolog / Prologue
  const prolog = raw.match(/^(.*?)\s+(prolog(?:ue)?)\b(.*)$/i);
  if (prolog) {
    const seriesTitle = prolog[1].replace(/[-:–—|]+$/, "").trim();
    const suffix = (prolog[3] || "").replace(/^[-:–—|\s]+/, "").trim();
    if (seriesTitle) {
      return {
        seriesTitle,
        chapterNumber: 0,
        chapterTitle: suffix ? `Prolog — ${suffix}` : "Prolog",
      };
    }
  }

  // Epilog / Epilogue
  const epilog = raw.match(/^(.*?)\s+(epilog(?:ue)?)\b(.*)$/i);
  if (epilog) {
    const seriesTitle = epilog[1].replace(/[-:–—|]+$/, "").trim();
    const suffix = (epilog[3] || "").replace(/^[-:–—|\s]+/, "").trim();
    if (seriesTitle) {
      return {
        seriesTitle,
        chapterNumber: 9999,
        chapterTitle: suffix ? `Epilog — ${suffix}` : "Epilog",
      };
    }
  }

  // Side Story / Extra / Special
  const side = raw.match(/^(.*?)\s+(side\s*story|extra|special)\s*(?:0*(\d+(?:\.\d+)?))?\b(.*)$/i);
  if (side) {
    const seriesTitle = side[1].replace(/[-:–—|]+$/, "").trim();
    const num = side[3] ? Number(side[3]) : 1;
    const label = side[2].replace(/\s+/g, " ").trim();
    const suffix = (side[4] || "").replace(/^[-:–—|\s]+/, "").trim();
    if (seriesTitle) {
      return {
        seriesTitle,
        chapterNumber: 9000 + num,
        chapterTitle: suffix ? `${label} ${num} — ${suffix}` : `${label} ${num}`,
      };
    }
  }

  return null;
}

export async function fetchBloggerMetoyaLatest() {
  const client = createHttpClient({
    baseURL: BLOGGER_BASE_URL,
    accept: "application/json",
    timeout: 20000,
  });

  const allEntries = [];
  let startIndex = 1;
  let totalResults = 0;

  while (true) {
    const feedPath = `/feeds/posts/default?alt=json&max-results=${PAGE_SIZE}&start-index=${startIndex}`;
    let res;
    try {
      res = await withRetry(() => client.get(feedPath), 2, 1500);
    } catch (err) {
      logger.warn(
        "Blogger Metoya",
        `Gagal mengambil feed start-index=${startIndex}: ${formatHttpError(err)}`
      );
      break;
    }

    const feed = res.data?.feed || {};
    const entries = Array.isArray(feed.entry) ? feed.entry : [];
    const parsedTotal = Number(feed.openSearch$totalResults?.$t ?? 0);
    if (parsedTotal > 0) totalResults = parsedTotal;

    if (entries.length === 0) break;
    allEntries.push(...entries);

    logger.info(
      "Blogger Metoya",
      `HTTP ${res.status} — diterima ${entries.length} post (start-index=${startIndex}, total=${totalResults}).`
    );

    startIndex += entries.length;
    if (totalResults > 0 && startIndex > totalResults) break;
    await sleep(SLEEP_MS);
  }

  const results = [];
  let skippedNonChapter = 0;
  let skippedExcluded = 0;
  let mangaCount = 0;
  let novelCount = 0;

  for (const entry of allEntries) {
    const postTitle = entry.title?.$t || "";
    const normPostTitle = normalizeTitle(postTitle);

    // Kecualikan Maryoku Kare no Dark Elf (dipindahkan sepenuhnya ke MangaDex)
    if (normPostTitle.includes("maryoku kare no dark elf")) {
      skippedExcluded++;
      continue;
    }

    const parsed = parseBloggerSeriesAndChapter(postTitle);
    if (!parsed) {
      skippedNonChapter++;
      continue;
    }

    const normSeries = normalizeTitle(parsed.seriesTitle);
    if (EXCLUDED_NORMALIZED_TITLES.has(normSeries) || normSeries.includes("maryoku kare no dark elf")) {
      skippedExcluded++;
      continue;
    }

    const labels = Array.isArray(entry.category)
      ? entry.category.map((c) => c.term).filter(Boolean)
      : [];

    const rawHtml = entry.content?.$t || entry.summary?.$t || "";
    const validImages = extractAllValidImages(rawHtml);
    const coverUrl = validImages[0] || "";
    const cleanHtml = sanitizePostHtml(rawHtml);
    const paragraphs = extractParagraphsFromHtml(cleanHtml);
    const plainTextLength = paragraphs.join(" ").length;

    const { type, language } = inferTypeAndLanguage(labels, validImages, plainTextLength);
    if (type === "Manga") mangaCount++;
    else novelCount++;

    // Untuk Novel: gabungkan semua volume (V1, V2, Volume X) & chapter ke 1 dokumen induk per judul
    const volInfo =
      type === "Novel"
        ? extractVolumeInfo(`${postTitle} ${parsed.seriesTitle}`)
        : { volumeNumber: 0, volumeTitle: "Tanpa Volume" };
    const canonicalTitle =
      type === "Novel" ? stripNovelSuffixes(parsed.seriesTitle) : parsed.seriesTitle;
    const canonicalNorm =
      type === "Novel" ? normalizeNovelBaseTitle(canonicalTitle) : normSeries;

    const publishedAt = entry.published?.$t || entry.updated?.$t || new Date().toISOString();
    const alternateLink = Array.isArray(entry.link)
      ? entry.link.find((l) => l.rel === "alternate")?.href || ""
      : "";

    results.push({
      source: "blogger",
      sourceName: "Metoya Blog",
      slug: slugify(canonicalTitle),
      title: canonicalTitle,
      normalizedTitle: canonicalNorm,
      altTitles: canonicalTitle !== parsed.seriesTitle ? [parsed.seriesTitle] : [],
      type,
      language,
      // Flag agar dokumen Blogger lama di Firestore selalu diperbarui type/language/format-nya
      forceMetadataSync: true,
      status: "Ongoing",
      author: entry.author?.[0]?.name?.$t || "MetoyaTL",
      genres: labels
        .filter((l) => !/^(list\s+ln\/wn|manga|komik|novel)\s*(ina|eng)?$/i.test(l.trim()))
        .slice(0, 6),
      synopsis:
        type === "Novel"
          ? `${canonicalTitle} — terjemahan ${language === "ENG" ? "Bahasa Inggris" : "Bahasa Indonesia"} di MetoyaTL.`
          : `${canonicalTitle} — komik terjemahan ${language === "ENG" ? "Bahasa Inggris" : "Bahasa Indonesia"} di MetoyaTL.`,
      cover: coverUrl,
      coverUrl,
      volumeNumber: volInfo.volumeNumber,
      volumeTitle: volInfo.volumeTitle,
      chapterNumber: parsed.chapterNumber,
      chapterTitle: parsed.chapterTitle,
      releasedAt: publishedAt,
      sourceUrl: alternateLink || BLOGGER_BASE_URL,
      content: type === "Novel" ? paragraphs : undefined,
      contentHtml: type === "Novel" ? cleanHtml : undefined,
      images: type === "Manga" && validImages.length > 0 ? validImages : undefined,
    });
  }

  logger.info("Blogger Metoya", "Ringkasan parse feed Blogger.", {
    totalPostsFetched: allEntries.length,
    totalReportedByFeed: totalResults,
    chaptersMatched: results.length,
    mangaChapters: mangaCount,
    novelChapters: novelCount,
    skippedExcluded,
    skippedNonChapter,
  });

  return results;
}
