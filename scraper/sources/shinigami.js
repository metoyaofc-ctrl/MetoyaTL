import * as cheerio from "cheerio";
import {
  createHttpClient,
  detectCloudflareBlock,
  formatHttpError,
  normalizeTitle,
  parseChapterNumber,
  slugify,
  withRetry,
} from "../utils.js";
import { logger } from "../logger.js";

/**
 * Adapter sumber Shinigami (mengikuti struktur modular sumber MetoyaTL).
 * - URL dasar dibaca dari env `SHINIGAMI_BASE_URL` agar mudah diganti bila domain berubah.
 * - Menggunakan proxy opsional `SCRAPER_PROXY_*` lewat `createHttpClient`.
 * - Dikendalikan via env flag `ENABLE_SHINIGAMI`.
 */
const BASE_URL = (process.env.SHINIGAMI_BASE_URL || "https://shinigami.ae").replace(
  /\/+$/,
  ""
);
const MAX_CHAPTERS_PER_SERIES = Number(process.env.SHINIGAMI_MAX_CHAPTERS || 10);

function makeClient() {
  return createHttpClient({
    baseURL: BASE_URL,
    referer: `${BASE_URL}/`,
    timeout: 18000,
  });
}

async function fetchShinigamiChapterImages(client, chapterUrl) {
  try {
    const res = await withRetry(() => client.get(chapterUrl), 1, 1000);
    const $ = cheerio.load(typeof res.data === "string" ? res.data : "");
    const images = [];

    $(".reading-content img, #readerarea img, .chapter-content img").each((_, el) => {
      const src =
        $(el).attr("data-src") ||
        $(el).attr("data-lazy-src") ||
        $(el).attr("src");
      if (src && !src.includes("data:image")) {
        const trimmed = src.trim();
        images.push(trimmed.startsWith("http") ? trimmed : `${BASE_URL}${trimmed}`);
      }
    });

    return images;
  } catch (err) {
    logger.warn(
      "Shinigami",
      `Gagal ambil gambar chapter ${chapterUrl}: ${formatHttpError(err)}`
    );
    return [];
  }
}

async function fetchShinigamiDetail(client, seriesUrl) {
  const res = await withRetry(() => client.get(seriesUrl), 1, 1000);
  const $ = cheerio.load(typeof res.data === "string" ? res.data : "");

  const title = $("h1, .post-title h1, .entry-title").first().text().trim();
  const coverUrl = (
    $(".summary_image img, .thumb img").first().attr("data-src") ||
    $(".summary_image img, .thumb img").first().attr("src") ||
    ""
  ).trim();
  const synopsis = $(
    ".summary__content p, .entry-content[itemprop='description'], .sinopsis"
  )
    .text()
    .trim();

  const altRaw = $(".post-content_item:contains('Alternative') .summary-content")
    .text()
    .trim();
  const altTitles = altRaw
    ? altRaw
        .split(/[,;/|]/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && s !== title)
    : [];

  const genres = [];
  $(".genres-content a, .mgen a, .genre a").each((_, el) => {
    const g = $(el).text().trim();
    if (g && !genres.includes(g)) genres.push(g);
  });

  const chapters = [];
  $("li.wp-manga-chapter a, #chapterlist li a, .eplister a").each((_, el) => {
    const href = $(el).attr("href") || "";
    const text = $(el).text().trim();
    const num = parseChapterNumber(text);
    if (!href || num === null) return;
    chapters.push({
      chapterNumber: num,
      chapterTitle: text || `Chapter ${num}`,
      chapterUrl: href.startsWith("http") ? href : `${BASE_URL}${href}`,
    });
  });

  chapters.sort((a, b) => a.chapterNumber - b.chapterNumber);

  return { title, altTitles, coverUrl, synopsis, genres, chapters };
}

export async function fetchShinigamiLatest(limitSeries = 3) {
  const client = makeClient();
  const res = await withRetry(() => client.get("/"));
  const html = typeof res.data === "string" ? res.data : "";
  const $ = cheerio.load(html);
  const pageTitle = $("title").text().trim();

  const cards = $(".page-item-detail, .listupd .bsx, .bs, .uta, article");
  if (cards.length === 0) {
    logger.warn("Shinigami", "0 item ditemukan di halaman utama.", {
      status: res.status,
      url: BASE_URL,
      htmlBytes: html.length,
      pageTitle: pageTitle.slice(0, 100),
      cloudflareDetected: detectCloudflareBlock(html, pageTitle),
    });
    return [];
  }

  const seriesLinks = [];
  cards.each((_, el) => {
    if (seriesLinks.length >= limitSeries) return false;
    const href = $(el).find("a").first().attr("href") || "";
    if (!href) return;
    const fullUrl = href.startsWith("http") ? href : `${BASE_URL}${href}`;
    if (!seriesLinks.includes(fullUrl)) seriesLinks.push(fullUrl);
  });

  const results = [];
  for (const seriesUrl of seriesLinks) {
    try {
      const detail = await fetchShinigamiDetail(client, seriesUrl);
      if (!detail.title) continue;

      const picked = detail.chapters.slice(0, MAX_CHAPTERS_PER_SERIES);
      for (const ch of picked) {
        const images = await fetchShinigamiChapterImages(client, ch.chapterUrl);
        results.push({
          source: "shinigami",
          sourceName: "Shinigami",
          slug: slugify(detail.title),
          title: detail.title,
          normalizedTitle: normalizeTitle(detail.title),
          altTitles: detail.altTitles,
          type: "Manhwa",
          status: "Ongoing",
          genres: detail.genres,
          synopsis: detail.synopsis,
          cover: detail.coverUrl,
          coverUrl: detail.coverUrl,
          chapterNumber: ch.chapterNumber,
          chapterTitle: ch.chapterTitle,
          releasedAt: new Date().toISOString(),
          sourceUrl: ch.chapterUrl,
          images,
        });
      }
    } catch (err) {
      logger.warn("Shinigami", `Lewati seri ${seriesUrl}: ${formatHttpError(err)}`);
    }
  }

  return results;
}
