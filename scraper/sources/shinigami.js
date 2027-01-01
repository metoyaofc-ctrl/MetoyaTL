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

const BASE_URL = (process.env.SHINIGAMI_BASE_URL || "https://s2.shinigami.mx").replace(/\/+$/, "");
const REQUEST_DELAY_MS = Number(process.env.SHINIGAMI_DELAY_MS || 200);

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

async function fetchShinigamiChapterImages(client, chapterUrl) {
  try {
    const res = await withRetry(() => client.get(chapterUrl), 1, 1000);
    const html = typeof res.data === "string" ? res.data : "";
    const $ = cheerio.load(html);
    if (detectCloudflareBlock(html, $("title").text().trim())) {
      const py = await runScraplingWorker({ source: "shinigami", mode: "pages", url: chapterUrl });
      return py.images || [];
    }

    const images = [];
    $(".reading-content img, #readerarea img, .chapter-content img, main img").each((_, el) => {
      const src = $(el).attr("data-src") || $(el).attr("data-lazy-src") || $(el).attr("src");
      if (src && !src.includes("data:image") && !src.includes("avatar")) {
        const trimmed = src.trim();
        images.push(trimmed.startsWith("http") ? trimmed : new URL(trimmed, BASE_URL).toString());
      }
    });
    return images;
  } catch (err) {
    if (shouldFallbackToScrapling(err)) {
      try {
        const py = await runScraplingWorker({ source: "shinigami", mode: "pages", url: chapterUrl });
        return py.images || [];
      } catch (pyErr) {
        logger.warn("Shinigami", `Scrapling pages gagal ${chapterUrl}: ${pyErr.message}`);
      }
    } else {
      logger.warn("Shinigami", `Gagal ambil gambar chapter ${chapterUrl}: ${formatHttpError(err)}`);
    }
    return [];
  }
}

async function fetchShinigamiDetail(client, seriesUrl) {
  try {
    const res = await withRetry(() => client.get(seriesUrl), 1, 1000);
    const html = typeof res.data === "string" ? res.data : "";
    const $ = cheerio.load(html);
    if (detectCloudflareBlock(html, $("title").text().trim())) {
      const py = await runScraplingWorker({ source: "shinigami", mode: "detail", url: seriesUrl });
      return { ...(py.detail || {}), altTitles: [], usedScrapling: true };
    }

    const title = $("h1, .post-title h1, .entry-title").first().text().trim();
    const coverUrl = (
      $(".summary_image img, .thumb img").first().attr("data-src") ||
      $(".summary_image img, .thumb img").first().attr("src") ||
      ""
    ).trim();
    const synopsis = $(
      ".summary__content p, .entry-content[itemprop='description'], .sinopsis, [itemprop='description']"
    )
      .text()
      .trim();

    const altRaw = $(".post-content_item:contains('Alternative') .summary-content").text().trim();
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
    const seen = new Set();
    $("li.wp-manga-chapter a, #chapterlist li a, .eplister a, a[href*='/chapter/']").each(
      (_, el) => {
        const href = $(el).attr("href") || "";
        const text = $(el).text().trim();
        const num = parseChapterNumber(text || href);
        if (!href || num === null || seen.has(num)) return;
        seen.add(num);
        chapters.push({
          chapterNumber: num,
          chapterTitle: text || `Chapter ${num}`,
          chapterUrl: href.startsWith("http") ? href : new URL(href, BASE_URL).toString(),
        });
      }
    );

    chapters.sort((a, b) => a.chapterNumber - b.chapterNumber);
    return { title, altTitles, coverUrl, synopsis, genres, chapters, usedScrapling: false };
  } catch (err) {
    if (shouldFallbackToScrapling(err)) {
      const py = await runScraplingWorker({ source: "shinigami", mode: "detail", url: seriesUrl });
      return { ...(py.detail || {}), altTitles: [], usedScrapling: true };
    }
    throw err;
  }
}

export async function fetchShinigamiLatest() {
  const client = makeClient();
  let usedScrapling = false;
  let httpStatus = null;
  let finalUrl = BASE_URL;
  let seriesEntries = [];

  try {
    const res = await withRetry(() => client.get("/"), 1, 1200);
    httpStatus = res.status;
    finalUrl = res.request?.res?.responseUrl || BASE_URL;
    const html = typeof res.data === "string" ? res.data : "";
    const $ = cheerio.load(html);
    const pageTitle = $("title").text().trim();

    const cards = $(
      ".page-item-detail, .listupd .bsx, .bs, .uta, article, a[href*='/series/']"
    );
    if (detectCloudflareBlock(html, pageTitle) || cards.length === 0) {
      throw Object.assign(new Error("Cloudflare atau 0 kartu seri di s2.shinigami.mx"), {
        response: { status: 403 },
      });
    }

    cards.each((_, el) => {
      const node = $(el);
      const href = (node.is("a") ? node.attr("href") : node.find("a").first().attr("href")) || "";
      if (!href || href.includes("/chapter/")) return;
      const fullUrl = href.startsWith("http") ? href : new URL(href, BASE_URL).toString();
      if (!seriesEntries.some((s) => s.url === fullUrl)) seriesEntries.push({ url: fullUrl });
    });
  } catch (err) {
    if (shouldFallbackToScrapling(err)) {
      usedScrapling = true;
      const py = await runScraplingWorker({
        source: "shinigami",
        mode: "list",
        url: `${BASE_URL}/`,
      });
      httpStatus = py.status;
      finalUrl = py.finalUrl || BASE_URL;
      seriesEntries = py.items || [];
    } else {
      throw err;
    }
  }

  logger.info("Shinigami", "Diagnostik daftar s2.shinigami.mx.", {
    httpStatus,
    finalUrl,
    usedScrapling,
    seriesFound: seriesEntries.length,
    reason: seriesEntries.length === 0 ? "0 judul ditemukan dari s2.shinigami.mx" : null,
  });

  const results = [];
  for (let sIdx = 0; sIdx < seriesEntries.length; sIdx++) {
    const entry = seriesEntries[sIdx];
    try {
      const detail = await fetchShinigamiDetail(client, entry.url);
      if (detail.usedScrapling) usedScrapling = true;
      const title = detail.title || entry.title;
      if (!title) continue;

      const allChapters = detail.chapters || [];
      logger.info(
        "Shinigami",
        `[${sIdx + 1}/${seriesEntries.length}] "${title}" — ${allChapters.length} chapter.`
      );
      for (const ch of allChapters) {
        const images = await fetchShinigamiChapterImages(client, ch.chapterUrl);
        results.push({
          source: "shinigami",
          sourceName: "Shinigami",
          slug: slugify(title),
          title,
          normalizedTitle: normalizeTitle(title),
          altTitles: detail.altTitles || [],
          type: "Manhwa",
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
      logger.warn("Shinigami", `Lewati seri ${entry.url}: ${formatHttpError(err)}`);
    }
  }

  logger.info("Shinigami", "Selesai fetch Shinigami.", {
    usedScrapling,
    chaptersFound: results.length,
  });

  return results;
}
