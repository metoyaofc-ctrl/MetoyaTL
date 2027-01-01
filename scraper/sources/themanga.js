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
import { runScraplingWorker } from "../helper/scrapling-bridge.js";
import { logger } from "../logger.js";

/**
 * Adapter sumber https://themanga.site
 * - Default aktif (env `ENABLE_THEMANGA`, default true)
 * - Base URL dari env `THEMANGA_BASE_URL` (default https://themanga.site)
 * - CDN gambar: cdn.themanga.site, img.themanga.web.id
 * - Fallback otomatis ke Scrapling (`--source themanga`) bila terkena 403/Cloudflare
 */
const BASE_URL = (process.env.THEMANGA_BASE_URL || "https://themanga.site").replace(/\/+$/, "");
const MAX_SERIES_PER_RUN = Number(process.env.THEMANGA_MAX_SERIES || 25);
const MAX_CHAPTERS_PER_SERIES = Number(process.env.THEMANGA_MAX_CHAPTERS || 15);

/**
 * Bersihkan judul TheManga agar deduplikasi lintas sumber akurat:
 * hapus awalan "Baca " (case-insensitive) dan akhiran " Bahasa Indonesia",
 * " - The Manga", atau " | The Manga".
 */
function cleanTheMangaTitle(raw = "") {
  return String(raw || "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^baca\s+/i, "")
    .replace(/\s*(?:[-–|]\s*the\s+manga)\s*$/i, "")
    .replace(/\s+bahasa\s+indonesia\s*$/i, "")
    .replace(/\s*(?:[-–|]\s*the\s+manga)\s*$/i, "")
    .trim();
}

function makeClient() {
  return createHttpClient({
    baseURL: BASE_URL,
    referer: `${BASE_URL}/`,
    timeout: 18000,
  });
}

function shouldFallbackToScrapling(err) {
  const status = err?.response?.status;
  return status === 403 || status === 503;
}

function inferTypeFromText(text = "") {
  const low = String(text).toLowerCase();
  if (low.includes("manhwa")) return "Manhwa";
  if (low.includes("manhua")) return "Manhua";
  return "Manga";
}

async function fetchTheMangaChapterImages(client, chapterUrl) {
  try {
    const res = await withRetry(() => client.get(chapterUrl), 1, 1000);
    const html = typeof res.data === "string" ? res.data : "";
    const $ = cheerio.load(html);
    if (detectCloudflareBlock(html, $("title").text().trim())) {
      const py = await runScraplingWorker({ source: "themanga", mode: "pages", url: chapterUrl });
      return py.images || [];
    }

    const images = [];
    $("img").each((_, el) => {
      const src = (
        $(el).attr("data-src") ||
        $(el).attr("data-lazy-src") ||
        $(el).attr("src") ||
        ""
      ).trim();
      if (!src || src.startsWith("data:")) return;
      if (
        /cdn\.themanga\.site|img\.themanga\.web\.id/i.test(src) &&
        !/manga_covers|avatar|logo|icon/i.test(src)
      ) {
        if (!images.includes(src)) images.push(src);
      }
    });
    return images;
  } catch (err) {
    if (shouldFallbackToScrapling(err)) {
      try {
        const py = await runScraplingWorker({ source: "themanga", mode: "pages", url: chapterUrl });
        return py.images || [];
      } catch (pyErr) {
        logger.warn("TheManga", `Scrapling pages gagal ${chapterUrl}: ${pyErr.message}`);
      }
    } else {
      logger.warn("TheManga", `Gagal ambil gambar chapter ${chapterUrl}: ${formatHttpError(err)}`);
    }
    return [];
  }
}

async function fetchTheMangaDetail(client, seriesUrl, fallbackEntry = {}) {
  try {
    const res = await withRetry(() => client.get(seriesUrl), 1, 1000);
    const html = typeof res.data === "string" ? res.data : "";
    const $ = cheerio.load(html);
    if (detectCloudflareBlock(html, $("title").text().trim())) {
      const py = await runScraplingWorker({ source: "themanga", mode: "detail", url: seriesUrl });
      return { ...(py.detail || {}), usedScrapling: true };
    }

    const ogTitle = $('meta[property="og:title"]').attr("content") || "";
    const rawTitle =
      $("h1").first().text().trim() ||
      ogTitle ||
      fallbackEntry.title ||
      "";
    const title = cleanTheMangaTitle(rawTitle);

    const coverUrl = (
      $('meta[property="og:image"]').attr("content") ||
      fallbackEntry.coverUrl ||
      ""
    ).trim();

    const synopsis = (
      $('meta[property="og:description"]').attr("content") ||
      $('[itemprop="description"], .synopsis, .sinopsis').first().text().trim() ||
      ""
    )
      .replace(/^Baca\s+.*?Bahasa Indonesia di The Manga\.?\s*/i, "")
      .trim();

    const genres = [];
    $('a[href*="/genre/"], .genres a, .genre a').each((_, el) => {
      const g = $(el).text().trim();
      if (g && g.length < 28 && !genres.includes(g)) genres.push(g);
    });

    const chapters = [];
    const seen = new Set();
    $('a[href*="/chapter/"]').each((_, el) => {
      const href = $(el).attr("href") || "";
      const text = $(el).text().replace(/\s+/g, " ").trim();
      const fromHref = href.match(/\/chapter\/(\d+(?:\.\d+)?)/i);
      const num = fromHref ? Number(fromHref[1]) : parseChapterNumber(text);
      if (!href || num === null || !Number.isFinite(num) || seen.has(num)) return;
      seen.add(num);
      chapters.push({
        chapterNumber: num,
        chapterTitle:
          text && !/^mulai membaca$/i.test(text) ? text.slice(0, 80) : `Chapter ${num}`,
        chapterUrl: href.startsWith("http") ? href : new URL(href, BASE_URL).toString(),
      });
    });

    chapters.sort((a, b) => a.chapterNumber - b.chapterNumber);
    return {
      title,
      coverUrl,
      synopsis,
      genres: genres.slice(0, 6),
      chapters,
      type: inferTypeFromText(html.slice(0, 4000)),
      usedScrapling: false,
    };
  } catch (err) {
    if (shouldFallbackToScrapling(err)) {
      const py = await runScraplingWorker({ source: "themanga", mode: "detail", url: seriesUrl });
      return { ...(py.detail || {}), usedScrapling: true };
    }
    throw err;
  }
}

export async function fetchTheMangaLatest(limitSeries = MAX_SERIES_PER_RUN) {
  const client = makeClient();
  const listUrl = `${BASE_URL}/`;
  let usedScrapling = false;
  let httpStatus = null;
  let finalUrl = listUrl;
  let seriesEntries = [];

  try {
    const res = await withRetry(() => client.get("/"), 1, 1200);
    httpStatus = res.status;
    finalUrl = res.request?.res?.responseUrl || listUrl;
    const html = typeof res.data === "string" ? res.data : "";
    const $ = cheerio.load(html);
    const pageTitle = $("title").text().trim();

    if (detectCloudflareBlock(html, pageTitle)) {
      throw Object.assign(new Error("Cloudflare terdeteksi di themanga.site"), {
        response: { status: 403 },
      });
    }

    const seen = new Set();
    $('a[href*="/manga/"]').each((_, el) => {
      if (seriesEntries.length >= limitSeries) return false;
      const href = $(el).attr("href") || "";
      if (!href || href.includes("/chapter/")) return;
      const fullUrl = href.startsWith("http") ? href : new URL(href, BASE_URL).toString();
      if (seen.has(fullUrl)) return;

      const title = (
        $(el).attr("title") ||
        $(el).find("img").attr("alt") ||
        $(el).text().replace(/\s+/g, " ")
      ).trim();
      if (!title || title.length < 2) return;

      const coverUrl = (
        $(el).find("img").attr("data-src") ||
        $(el).find("img").attr("src") ||
        ""
      ).trim();

      seen.add(fullUrl);
      seriesEntries.push({ title, url: fullUrl, coverUrl });
    });
  } catch (err) {
    if (shouldFallbackToScrapling(err)) {
      usedScrapling = true;
      const py = await runScraplingWorker({ source: "themanga", mode: "list", url: listUrl });
      httpStatus = py.status;
      finalUrl = py.finalUrl || listUrl;
      seriesEntries = (py.items || []).slice(0, limitSeries);
    } else {
      throw err;
    }
  }

  logger.info("TheManga", "Diagnostik daftar themanga.site.", {
    httpStatus,
    finalUrl,
    usedScrapling,
    seriesFound: seriesEntries.length,
    reason: seriesEntries.length === 0 ? "0 judul ditemukan dari themanga.site" : null,
  });

  const results = [];
  for (const entry of seriesEntries) {
    try {
      const detail = await fetchTheMangaDetail(client, entry.url, entry);
      if (detail.usedScrapling) usedScrapling = true;
      if (!detail.title) continue;

      const picked = (detail.chapters || []).slice(-MAX_CHAPTERS_PER_SERIES);
      for (const ch of picked) {
        const images = await fetchTheMangaChapterImages(client, ch.chapterUrl);
        results.push({
          source: "themanga",
          sourceName: "TheManga",
          slug: slugify(detail.title),
          title: detail.title,
          normalizedTitle: normalizeTitle(detail.title),
          altTitles: [],
          type: detail.type || "Manga",
          language: "INA",
          status: "Ongoing",
          genres: detail.genres || [],
          synopsis: detail.synopsis || "",
          cover: detail.coverUrl || entry.coverUrl || "",
          coverUrl: detail.coverUrl || entry.coverUrl || "",
          chapterNumber: ch.chapterNumber,
          chapterTitle: ch.chapterTitle,
          releasedAt: new Date().toISOString(),
          sourceUrl: ch.chapterUrl,
          images,
        });
      }
    } catch (err) {
      logger.warn("TheManga", `Lewati seri ${entry.url}: ${formatHttpError(err)}`);
    }
  }

  logger.info("TheManga", "Selesai fetch TheManga.", {
    usedScrapling,
    chaptersFound: results.length,
  });

  return results;
}
