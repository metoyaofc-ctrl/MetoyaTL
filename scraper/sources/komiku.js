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

const API_BASE = process.env.KOMIKU_API_URL || "https://api.komiku.org";
const SITE_BASE = process.env.KOMIKU_BASE_URL || "https://komiku.org";
const MAX_CHAPTERS_PER_SERIES = Number(process.env.KOMIKU_MAX_CHAPTERS || 10);

function makeClient() {
  return createHttpClient({
    referer: `${SITE_BASE}/`,
    timeout: 18000,
  });
}

function shouldFallbackToScrapling(err) {
  const status = err?.response?.status;
  return status === 403 || status === 503;
}

async function fetchKomikuChapterImages(client, chapterSlug) {
  const chapterUrl = `${SITE_BASE}/${chapterSlug}/`;
  try {
    const res = await withRetry(() => client.get(chapterUrl), 1, 1000);
    const html = typeof res.data === "string" ? res.data : "";
    const $ = cheerio.load(html);
    if (detectCloudflareBlock(html, $("title").text().trim())) {
      const py = await runScraplingWorker({ source: "komiku", mode: "pages", url: chapterUrl });
      return py.images || [];
    }

    const images = [];
    $("#Baca_Komik img").each((_, el) => {
      let src = $(el).attr("src") || $(el).attr("data-src") || $(el).attr("data-lazy-src");
      if (src && !src.includes("data:image")) {
        src = src.trim().replace("img.komiku.id", "cdn.komiku.co.id");
        if (!src.startsWith("http")) {
          src = src.startsWith("//") ? `https:${src}` : `${SITE_BASE}${src}`;
        }
        images.push(src);
      }
    });
    return images;
  } catch (err) {
    if (shouldFallbackToScrapling(err)) {
      try {
        const py = await runScraplingWorker({ source: "komiku", mode: "pages", url: chapterUrl });
        return py.images || [];
      } catch (pyErr) {
        logger.warn("Komiku", `Scrapling pages gagal ${chapterSlug}: ${pyErr.message}`);
      }
    } else {
      logger.warn("Komiku", `Gagal ambil gambar chapter ${chapterSlug}: ${formatHttpError(err)}`);
    }
    return [];
  }
}

async function fetchKomikuSeriesDetail(client, seriesUrl) {
  try {
    const res = await withRetry(() => client.get(seriesUrl), 1, 1000);
    const html = typeof res.data === "string" ? res.data : "";
    const $ = cheerio.load(html);
    if (detectCloudflareBlock(html, $("title").text().trim())) {
      const py = await runScraplingWorker({ source: "komiku", mode: "detail", url: seriesUrl });
      return { ...(py.detail || {}), usedScrapling: true };
    }

    const title = $("h1").first().text().trim();
    const coverUrl = ($(".ims img").attr("src") || "").split("?")[0];
    const synopsis = $(".sinopsis").text().trim();
    const genres = [];
    $(".genre a").each((_, el) => {
      const g = $(el).text().trim();
      if (g) genres.push(g);
    });

    const chapters = [];
    $("#Daftar_Chapter tr").each((_, el) => {
      const chapterText = $(el).find(".judulseries").text().trim();
      if (!chapterText || chapterText.includes("Nomor Chapter")) return;
      const href = $(el).find("a").attr("href") || "";
      const chapterSlug = href.split("/").filter(Boolean).pop();
      const chapterNumber = parseChapterNumber(chapterText);
      if (!chapterSlug || chapterNumber === null) return;
      chapters.push({ chapterNumber, chapterTitle: chapterText, chapterSlug });
    });

    chapters.sort((a, b) => a.chapterNumber - b.chapterNumber);
    return { title, coverUrl, synopsis, genres, chapters, usedScrapling: false };
  } catch (err) {
    if (shouldFallbackToScrapling(err)) {
      const py = await runScraplingWorker({ source: "komiku", mode: "detail", url: seriesUrl });
      const d = py.detail || {};
      const chapters = (d.chapters || []).map((c) => ({
        chapterNumber: c.chapterNumber,
        chapterTitle: c.chapterTitle,
        chapterSlug: String(c.chapterUrl || "").split("/").filter(Boolean).pop(),
      }));
      return { ...d, chapters, usedScrapling: true };
    }
    throw err;
  }
}

export async function fetchKomikuLatest(limitSeries = 3) {
  const client = makeClient();
  const listUrl = `${API_BASE}/other/hot/`;
  let usedScrapling = false;
  let finalUrl = listUrl;
  let httpStatus = null;
  let seriesEntries = [];

  try {
    const res = await withRetry(() => client.get(listUrl), 1, 1200);
    httpStatus = res.status;
    finalUrl = res.request?.res?.responseUrl || listUrl;
    const html = typeof res.data === "string" ? res.data : "";
    const $ = cheerio.load(html);
    const pageTitle = $("title").text().trim();

    if (detectCloudflareBlock(html, pageTitle) || $(".bge").length === 0) {
      throw Object.assign(new Error("Cloudflare atau 0 kartu .bge di Node.js"), {
        response: { status: 403 },
      });
    }

    $(".bge").each((_, el) => {
      if (seriesEntries.length >= limitSeries) return false;
      const href =
        $(el).find(".kan a").eq(0).attr("href") || $(el).find("a").first().attr("href") || "";
      if (!href) return;
      const parts = href.split("/").filter(Boolean);
      const param = parts[parts.indexOf("manga") + 1] || parts[parts.length - 1];
      if (!param) return;
      const url = `${SITE_BASE}/manga/${param}/`;
      if (!seriesEntries.some((s) => s.url === url)) seriesEntries.push({ url });
    });
  } catch (err) {
    if (shouldFallbackToScrapling(err)) {
      usedScrapling = true;
      const py = await runScraplingWorker({ source: "komiku", mode: "list", url: listUrl });
      httpStatus = py.status;
      finalUrl = py.finalUrl || listUrl;
      seriesEntries = (py.items || []).slice(0, limitSeries);
    } else {
      throw err;
    }
  }

  logger.info("Komiku", "Diagnostik daftar komik.", {
    httpStatus,
    finalUrl,
    usedScrapling,
    seriesFound: seriesEntries.length,
    reason: seriesEntries.length === 0 ? "0 judul cocok dengan selector" : null,
  });

  const results = [];
  for (const entry of seriesEntries) {
    try {
      const detail = await fetchKomikuSeriesDetail(client, entry.url);
      if (detail.usedScrapling) usedScrapling = true;
      if (!detail.title) continue;
      const picked = (detail.chapters || []).slice(0, MAX_CHAPTERS_PER_SERIES);

      for (const ch of picked) {
        const images = await fetchKomikuChapterImages(client, ch.chapterSlug);
        results.push({
          source: "komiku",
          sourceName: "Komiku",
          slug: slugify(detail.title),
          title: detail.title,
          normalizedTitle: normalizeTitle(detail.title),
          altTitles: [],
          type: "Manga",
          status: "Ongoing",
          genres: detail.genres || [],
          synopsis: detail.synopsis || "",
          cover: detail.coverUrl || entry.coverUrl || "",
          coverUrl: detail.coverUrl || entry.coverUrl || "",
          chapterNumber: ch.chapterNumber,
          chapterTitle: ch.chapterTitle,
          releasedAt: new Date().toISOString(),
          sourceUrl: `${SITE_BASE}/${ch.chapterSlug}/`,
          images,
        });
      }
    } catch (err) {
      logger.warn("Komiku", `Lewati judul ${entry.url}: ${formatHttpError(err)}`);
    }
  }

  logger.info("Komiku", "Selesai fetch Komiku.", {
    usedScrapling,
    chaptersFound: results.length,
  });

  return results;
}
