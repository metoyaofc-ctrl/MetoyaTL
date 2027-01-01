import * as cheerio from "cheerio";
import {
  createHttpClient,
  detectCloudflareBlock,
  formatHttpError,
  normalizeTitle,
  parseChapterNumber,
  sleep,
  slugify,
  withRetry,
} from "../utils.js";
import { runScraplingWorker } from "../helper/scrapling-bridge.js";
import { logger } from "../logger.js";

/**
 * Domain aktif terbaru Komiku: https://komiku.to (menggantikan komiku.org)
 */
const SITE_BASE = (process.env.KOMIKU_BASE_URL || "https://komiku.to").replace(/\/+$/, "");
const REQUEST_DELAY_MS = Number(process.env.KOMIKU_DELAY_MS || 200);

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

    const title = $("h1").first().text().trim().replace(/^komik\s+/i, "").trim();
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
    // Selector aktual halaman detail https://komiku.to/manga/<slug>: `.chapter-row a[href]`
    $(".chapter-row a[href], #Daftar_Chapter tr a[href], #chapterlist li a[href], .eplister li a[href], a[href*='-chapter-']").each(
      (_, el) => {
        const linkEl = $(el);
        const href = linkEl.attr("href") || "";
        const rawText = linkEl.text().replace(/\s+/g, " ").trim();
        if (!href || !rawText || rawText.includes("Nomor Chapter")) return;
        const chMatch = rawText.match(/(?:ch\.?|chapter)\s*\d+(?:\.\d+)?/i);
        const fromHref = href.match(/chapter[\-_](\d+(?:\.\d+)?)/i);
        const chapterNumber = fromHref
          ? Number(fromHref[1])
          : parseChapterNumber(chMatch ? chMatch[0] : rawText);
        if (chapterNumber === null || !Number.isFinite(chapterNumber) || seen.has(chapterNumber)) {
          return;
        }
        seen.add(chapterNumber);
        chapters.push({
          chapterNumber,
          chapterTitle: chMatch ? chMatch[0] : `Chapter ${chapterNumber}`,
          chapterUrl: href.startsWith("http") ? href : new URL(href, SITE_BASE).toString(),
        });
      }
    );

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

export async function fetchKomikuLatest() {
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

    // Ekstrak seluruh item komik dari elemen induk yang memiliki heading h3
    const seen = new Set();
    $("h3").each((_, h3El) => {
      const h3 = $(h3El);
      const title = h3.text().replace(/\s+/g, " ").trim();
      if (!title || title.length < 2) return;

      let container = h3.parent();
      for (let i = 0; i < 3; i++) {
        if (!container.length) break;
        if (container.find("a[href]").length > 0 && container.find("img").length > 0) {
          break;
        }
        container = container.parent();
      }
      const card = container.length ? container : h3.parent();
      const href = card.find("a[href]").first().attr("href") || "";
      if (!href) return;

      const fullUrl = href.startsWith("http") ? href : new URL(href, SITE_BASE).toString();
      if (seen.has(fullUrl)) return;
      seen.add(fullUrl);

      const cardText = card.text().replace(/\s+/g, " ");
      const chMatch = cardText.match(/(?:ch\.?|chapter)\s*\d+(?:\.\d+)?/i);
      const typeMatch = cardText.match(/\b(manga|manhwa|manhua|komik)\b/i);
      const rawType = typeMatch ? typeMatch[1].toLowerCase() : "manga";
      const type =
        rawType === "manhwa" ? "Manhwa" : rawType === "manhua" ? "Manhua" : "Manga";

      const coverUrl = (
        card.find("img[src*='image.komiku.to'], img[data-src*='image.komiku.to']").first().attr("data-src") ||
        card.find("img[src*='image.komiku.to'], img[data-src*='image.komiku.to']").first().attr("src") ||
        card.find("img").first().attr("data-src") ||
        card.find("img").first().attr("src") ||
        ""
      ).trim();

      seriesEntries.push({
        title,
        url: fullUrl,
        coverUrl: coverUrl.startsWith("http")
          ? coverUrl
          : coverUrl
          ? new URL(coverUrl, SITE_BASE).toString()
          : "",
        chapterText: chMatch ? chMatch[0] : "",
        type,
      });
    });

    if (detectCloudflareBlock(html, pageTitle) || seriesEntries.length === 0) {
      throw Object.assign(new Error("Cloudflare atau 0 item h3 di komiku.to"), {
        response: { status: 403 },
      });
    }
  } catch (err) {
    if (shouldFallbackToScrapling(err)) {
      usedScrapling = true;
      const py = await runScraplingWorker({ source: "komiku", mode: "list", url: listUrl });
      httpStatus = py.status;
      finalUrl = py.finalUrl || listUrl;
      seriesEntries = py.items || [];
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
  for (let sIdx = 0; sIdx < seriesEntries.length; sIdx++) {
    const entry = seriesEntries[sIdx];
    try {
      const detail = await fetchKomikuSeriesDetail(client, entry.url);
      if (detail.usedScrapling) usedScrapling = true;
      if (!detail.title) continue;
      const allChapters = detail.chapters || [];
      logger.info(
        "Komiku",
        `[${sIdx + 1}/${seriesEntries.length}] "${detail.title}" — ${allChapters.length} chapter.`
      );

      for (const ch of allChapters) {
        const images = await fetchKomikuChapterImages(client, ch.chapterUrl);
        results.push({
          source: "komiku",
          sourceName: "Komiku",
          slug: slugify(detail.title),
          title: detail.title,
          normalizedTitle: normalizeTitle(detail.title),
          altTitles: [],
          type: entry.type || "Manga",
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
        if (REQUEST_DELAY_MS > 0) await sleep(REQUEST_DELAY_MS);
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
