import * as cheerio from "cheerio";
import {
  createHttpClient,
  formatHttpError,
  normalizeTitle,
  parseChapterNumber,
  sleep,
  slugify,
  withRetry,
} from "../utils.js";
import { logger } from "../logger.js";

/**
 * Adapter resmi Feed JSON Blogger untuk Novel & Komik dari Metoya Blog.
 * Default aktif menggunakan env `BLOGGER_BASE_URL` (tanpa kredensial).
 *
 * Contoh pola judul: "Maryoku Kare no Dark Elf Chapter 004"
 * Label Blogger yang dikenali:
 * - "List LN/WN INA" -> type: Novel, language: INA
 * - "List LN/WN ENG" -> type: Novel, language: ENG
 * - "Manga INA"      -> type: Manga, language: INA
 * - "Manga ENG"      -> type: Manga, language: ENG
 */
const DEFAULT_BLOGGER_URL = "https://metoya.blogspot.com";
const BLOGGER_BASE_URL = (process.env.BLOGGER_BASE_URL || DEFAULT_BLOGGER_URL).replace(
  /\/+$/,
  ""
);
const PAGE_SIZE = 150;
const SLEEP_MS = 200;

function parseTypeAndLanguageFromLabels(labels = []) {
  const joined = labels.map((l) => String(l).trim().toLowerCase());
  if (joined.some((l) => l.includes("ln/wn eng") || l.includes("novel eng"))) {
    return { type: "Novel", language: "ENG" };
  }
  if (joined.some((l) => l.includes("ln/wn ina") || l.includes("novel ina"))) {
    return { type: "Novel", language: "INA" };
  }
  if (joined.some((l) => l.includes("manga eng") || l.includes("komik eng"))) {
    return { type: "Manga", language: "ENG" };
  }
  if (joined.some((l) => l.includes("manga ina") || l.includes("komik ina"))) {
    return { type: "Manga", language: "INA" };
  }
  if (joined.some((l) => l.includes("eng"))) {
    return { type: "Novel", language: "ENG" };
  }
  return { type: "Novel", language: "INA" };
}

function parseSeriesAndChapter(postTitle = "") {
  const raw = String(postTitle).trim();
  const match = raw.match(/^(.*?)\s+(?:chapter|ch\.?|bab|ep\.?)\s*0*(\d+(?:\.\d+)?)\b(.*)$/i);
  if (!match) return null;

  const seriesTitle = match[1].replace(/[-:–—|]+$/, "").trim();
  const chapterNumber = parseChapterNumber(match[2]);
  const suffix = (match[3] || "").replace(/^[-:–—|\s]+/, "").trim();
  if (!seriesTitle || chapterNumber === null) return null;

  return {
    seriesTitle,
    chapterNumber,
    chapterTitle: suffix || `Chapter ${chapterNumber}`,
  };
}

function extractFirstValidImage(html = "") {
  if (!html) return "";
  const $ = cheerio.load(html);
  let found = "";
  $("img").each((_, el) => {
    const src = ($(el).attr("src") || $(el).attr("data-src") || "").trim();
    if (!src) return;
    if (src.toLowerCase().includes("placeholder.com")) return;
    if (src.startsWith("data:")) return;
    found = src;
    return false;
  });
  return found;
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
    const plain = $.text()
      .split(/\n+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return plain;
  }
  return paragraphs;
}

export async function fetchBloggerMetoyaLatest() {
  const client = createHttpClient({
    baseURL: BLOGGER_BASE_URL,
    accept: "application/json",
    timeout: 20000,
  });

  const allEntries = [];
  let startIndex = 1;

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
    const totalResults = Number(feed.openSearch$totalResults?.$t ?? 0);

    if (entries.length === 0) break;
    allEntries.push(...entries);

    logger.info("Blogger Metoya", `HTTP ${res.status} — diterima ${entries.length} post (start-index=${startIndex}, total=${totalResults}).`);

    startIndex += entries.length;
    if (totalResults > 0 && startIndex > totalResults) break;
    if (entries.length < PAGE_SIZE) break;
    await sleep(SLEEP_MS);
  }

  const results = [];
  let skippedNonChapter = 0;

  for (const entry of allEntries) {
    const postTitle = entry.title?.$t || "";
    const parsed = parseSeriesAndChapter(postTitle);
    if (!parsed) {
      skippedNonChapter++;
      continue;
    }

    const labels = Array.isArray(entry.category)
      ? entry.category.map((c) => c.term).filter(Boolean)
      : [];
    const { type, language } = parseTypeAndLanguageFromLabels(labels);

    const rawHtml = entry.content?.$t || entry.summary?.$t || "";
    const coverUrl = extractFirstValidImage(rawHtml);
    const cleanHtml = sanitizePostHtml(rawHtml);
    const paragraphs = extractParagraphsFromHtml(cleanHtml);
    const publishedAt = entry.published?.$t || entry.updated?.$t || new Date().toISOString();
    const alternateLink = Array.isArray(entry.link)
      ? entry.link.find((l) => l.rel === "alternate")?.href || ""
      : "";

    results.push({
      source: "blogger",
      sourceName: "Metoya Blog",
      slug: slugify(parsed.seriesTitle),
      title: parsed.seriesTitle,
      normalizedTitle: normalizeTitle(parsed.seriesTitle),
      altTitles: [],
      type,
      language,
      status: "Ongoing",
      author: entry.author?.[0]?.name?.$t || "MetoyaTL",
      genres: labels.filter((l) => !/^(list\s+ln\/wn|manga)\s+(ina|eng)$/i.test(l)).slice(0, 6),
      synopsis:
        type === "Novel"
          ? `${parsed.seriesTitle} — terjemahan ${language === "ENG" ? "Bahasa Inggris" : "Bahasa Indonesia"} di MetoyaTL.`
          : "",
      cover: coverUrl,
      coverUrl,
      chapterNumber: parsed.chapterNumber,
      chapterTitle: parsed.chapterTitle,
      releasedAt: publishedAt,
      sourceUrl: alternateLink || BLOGGER_BASE_URL,
      content: type === "Novel" ? paragraphs : undefined,
      contentHtml: type === "Novel" ? cleanHtml : undefined,
      images: type !== "Novel" && coverUrl ? [coverUrl] : undefined,
    });
  }

  logger.info("Blogger Metoya", "Ringkasan parse feed Blogger.", {
    totalPosts: allEntries.length,
    chaptersMatched: results.length,
    skippedNonChapter,
  });

  return results;
}
