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
 * Domain aktif terbaru Komiku: https://komiku.to (menggantikan komiku.org)
 */
const SITE_BASE = (process.env.KOMIKU_BASE_URL || "https://komiku.to").replace(/\/+$/, "");
const MAX_CHAPTERS_PER_SERIES = Number(process.env.KOMIKU_MAX_CHAPTERS || 10);

function makeClient() {
  return createHttpClient({
    baseURL: SITE_BASE,
    referer: `${SITE_BASE}/`,
    timeout: 18000,
  });
}

function shouldFallbackToScrapling(err) {
  const status = err?.response?.status;
  return status === 403 || status === 503;
}

async function fetchKomikuChapterImages(client, chapterUrl) {
  try {
    const res = await withRetry(() => client.get(chapterUrl), 1, 1000);
    const html = typeof res.data === "string" ? res.data : "";
    const $ = cheerio.load(html);
    if (detectCloudflareBlock(html, $("title").text().trim())) {
      const py = await runScraplingWorker({ source: "komiku", mode: "pages", url: chapterUrl });
      return py.images || [];
    }

    const images = [];
    $("#Baca_Komik img, #readerarea img, .reading-content img").each((_, el) => {
      let src = $(el).attr("src") || $(el).attr("data-src") || $(el).attr("data-lazy-src");
      if (src && !src.includes("data:image")) {
        src = src.trim();
        images.push(src.startsWith("http") ? src : new URL(src, SITE_BASE).toString());
      }
    });
    return images;
  } catch (err) {
    if (shouldFallbackToScrapling(err)) {
      try {
        const py = await runScraplingWorker({ source: "komiku", mode: "pages", url: chapterUrl });
        return py.images || [];
      } catch (pyErr) {
        logger.warn("Komiku", `Scrapling pages gagal ${chapterUrl}: ${pyErr.message}`);
      }
    } else {
      logger.warn("Komiku", `Gagal ambil gambar chapter ${chapterUrl}: ${formatHttpError(err)}`);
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
    const coverUrl = (
      $(".ims img, .thumb img").first().attr("data-src") ||
      $(".ims img, .thumb img").first().attr("src") ||
      ""
    ).split("?")[0];
    const synopsis = $(".sinopsis, .entry-content[itemprop='description']").text().trim();
    const genres = [];
    $(".genre a, .mgen a").each((_, el) => {
      const g = $(el).text().trim();
      if (g && !genres.includes(g)) genres.push(g);
    });

    const chapters = [];
    const seen = new Set();
    $("#Daftar_Chapter tr, #chapterlist li, .eplister li").each((_, el) => {
      const textEl = $(el).find(".judulseries").first();
      const linkEl = $(el).find("a").first();
      const href = linkEl.attr("href") || "";
      const chapterText = (textEl.text() || linkEl.text() || "").trim();
      if (!href || !chapterText || chapterText.includes("Nomor Chapter")) return;
      const chapterNumber = parseChapterNumber(chapterText);
      if (chapterNumber === null || seen.has(chapterNumber)) return;
      seen.add(chapterNumber);
      chapters.push({
        chapterNumber,
        chapterTitle: chapterText,
        chapterUrl: href.startsWith("http") ? href : new URL(href, SITE_BASE).toString(),
      });
    });

    chapters.sort((a, b) => a.chapterNumber - b.chapterNumber);
    return { title, coverUrl, synopsis, genres, chapters, usedScrapling: false };
  } catch (err) {
    if (shouldFallbackToScrapling(err)) {
      const py = await runScraplingWorker({ source: "komiku", mode: "detail", url: seriesUrl });
      return { ...(py.detail || {}), usedScrapling: true };
    }
    throw err;
  }
}

export async function fetchKomikuLatest(limitSeries = 3) {
  const client = makeClient();
  const listUrl = `${SITE_BASE}/`;
  let usedScrapling = false;
  let finalUrl = listUrl;
  let httpStatus = null;
  let seriesEntries = [];

  try {
    const res = await withRetry(() => client.get("/"), 1, 1200);
    httpStatus = res.status;
    finalUrl = res.request?.res?.responseUrl || listUrl;
    const html = typeof res.data === "string" ? res.data : "";
    const $ = cheerio.load(html);
    const pageTitle = $("title").text().trim();

    const cards = $(".bge, .ls4, .ls2, .listupd .bsx, .bs, article");
    if (detectCloudflareBlock(html, pageTitle) || cards.length === 0) {
      throw Object.assign(new Error("Cloudflare atau 0 kartu komik di komiku.to"), {
        response: { status: 403 },
      });
    }

    cards.each((_, el) => {
      if (seriesEntries.length >= limitSeries) return false;
      const node = $(el);
      const href =
        node.find(".kan a").eq(0).attr("href") || node.find("a").first().attr("href") || "";
      if (!href || href.includes("/chapter")) return;
      const fullUrl = href.startsWith("http") ? href : new URL(href, SITE_BASE).toString();
      const coverUrl = (
        node.find("img").first().attr("data-src") ||
        node.find("img").first().attr("src") ||
        ""
      ).trim();
      if (!seriesEntries.some((s) => s.url === fullUrl)) {
        seriesEntries.push({ url: fullUrl, coverUrl });
      }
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

  logger.info("Komiku", "Diagnostik daftar komiku.to.", {
    httpStatus,
    finalUrl,
    usedScrapling,
    seriesFound: seriesEntries.length,
    reason: seriesEntries.length === 0 ? "0 judul cocok di HTML komiku.to" : null,
  });

  const results = [];
  for (const entry of seriesEntries) {
    try {
      const detail = await fetchKomikuSeriesDetail(client, entry.url);
      if (detail.usedScrapling) usedScrapling = true;
      if (!detail.title) continue;
      const picked = (detail.chapters || []).slice(0, MAX_CHAPTERS_PER_SERIES);

      for (const ch of picked) {
        const images = await fetchKomikuChapterImages(client, ch.chapterUrl);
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
          sourceUrl: ch.chapterUrl,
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
