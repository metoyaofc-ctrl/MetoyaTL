import * as cheerio from "cheerio";
import { logger } from "../logger.js";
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
import {
  VORATOON_SITE_BASE,
  resolveVoratoonOrigin,
} from "../helper/voratoon-origin-helper.js";
import { runScraplingWorker } from "../helper/scrapling-bridge.js";

const REQUEST_DELAY_MS = Number(process.env.VORATOON_DELAY_MS || 200);

function inferType(text = "") {
  const low = String(text).toLowerCase();
  if (low.includes("manga")) return "Manga";
  if (low.includes("manhua")) return "Manhua";
  return "Manhwa";
}

function shouldFallbackToScrapling(err) {
  const status = err?.response?.status;
  return status === 403 || status === 503;
}

/**
 * Parse daftar seri langsung dari HTML halaman utama https://voratoon.co/
 * (mencakup bagian Populer Hari Ini, Update, New Series, dan Completed Series).
 */
function parseVoratoonListHtml(html, baseUrl) {
  const $ = cheerio.load(html);
  const seenUrls = new Set();
  const entries = [];

  const cardSelectors =
    ".listupd .bsx, .bs, .uta, .series-card, .manga-card, article, a[href*='/series/'], a[href*='/manga/'], a[href*='/komik/']";

  $(cardSelectors).each((_, el) => {
    const node = $(el);
    const linkEl = node.is("a") ? node : node.find("a").first();
    const href = linkEl.attr("href") || "";
    if (!href || href.includes("/chapter")) return;

    const fullUrl = href.startsWith("http") ? href : new URL(href, baseUrl).toString();
    if (seenUrls.has(fullUrl)) return;

    const title = (
      node.find(".tt, .luf h4, .luf h3, h2, h3, h4, .title").first().text().trim() ||
      linkEl.attr("title")?.trim() ||
      node.find("img").first().attr("alt")?.trim() ||
      ""
    ).trim();

    if (!title || title.length < 2) return;

    const coverUrl = (
      node.find("img").first().attr("data-src") ||
      node.find("img").first().attr("src") ||
      ""
    ).trim();

    const typeText = node.find(".type, .typename, .format").first().text().trim();

    seenUrls.add(fullUrl);
    entries.push({
      title,
      url: fullUrl,
      coverUrl: coverUrl.startsWith("http")
        ? coverUrl
        : coverUrl
        ? new URL(coverUrl, baseUrl).toString()
        : "",
      type: inferType(typeText),
    });
  });

  return entries;
}

async function fetchVoratoonDetail(client, baseUrl, seriesUrl) {
  try {
    const res = await withRetry(() => client.get(seriesUrl), 1, 1000);
    const html = typeof res.data === "string" ? res.data : "";
    const $ = cheerio.load(html);
    if (detectCloudflareBlock(html, $("title").text().trim())) {
      const py = await runScraplingWorker({ source: "voratoon", mode: "detail", url: seriesUrl });
      return { ...(py.detail || {}), usedScrapling: true };
    }

    const title = $("h1, .entry-title, .series-title").first().text().trim();
    const coverUrl = (
      $(".thumb img, .summary_image img, img[src*='cvr.voratoon']").first().attr("data-src") ||
      $(".thumb img, .summary_image img, img[src*='cvr.voratoon']").first().attr("src") ||
      ""
    ).trim();
    const synopsis = $(
      ".entry-content[itemprop='description'], .summary__content p, .synopsis, .sinopsis"
    )
      .text()
      .trim();

    const genres = [];
    $(".mgen a, .genres-content a, .genre a").each((_, el) => {
      const g = $(el).text().trim();
      if (g && !genres.includes(g)) genres.push(g);
    });

    const chapters = [];
    const seenCh = new Set();
    $("#chapterlist li a, .eplister a, .chapter-list a, a[href*='chapter']").each((_, el) => {
      const href = $(el).attr("href") || "";
      const text = $(el).text().trim();
      const num = parseChapterNumber(text || href);
      if (!href || num === null || seenCh.has(num)) return;
      seenCh.add(num);
      chapters.push({
        chapterNumber: num,
        chapterTitle: text || `Chapter ${num}`,
        chapterUrl: href.startsWith("http") ? href : new URL(href, baseUrl).toString(),
      });
    });

    chapters.sort((a, b) => a.chapterNumber - b.chapterNumber);
    return { title, coverUrl, synopsis, genres, chapters, usedScrapling: false };
  } catch (err) {
    if (shouldFallbackToScrapling(err)) {
      const py = await runScraplingWorker({ source: "voratoon", mode: "detail", url: seriesUrl });
      return { ...(py.detail || {}), usedScrapling: true };
    }
    throw err;
  }
}

async function fetchVoratoonChapterImages(client, baseUrl, chapterUrl) {
  try {
    const res = await withRetry(() => client.get(chapterUrl), 1, 1000);
    const html = typeof res.data === "string" ? res.data : "";
    const $ = cheerio.load(html);
    if (detectCloudflareBlock(html, $("title").text().trim())) {
      const py = await runScraplingWorker({ source: "voratoon", mode: "pages", url: chapterUrl });
      return py.images || [];
    }

    const images = [];
    $("#readerarea img, .reading-content img, .chapter-content img").each((_, el) => {
      const src = $(el).attr("data-src") || $(el).attr("data-lazy-src") || $(el).attr("src");
      if (src && !src.includes("data:image")) {
        const t = src.trim();
        images.push(t.startsWith("http") ? t : new URL(t, baseUrl).toString());
      }
    });
    return images;
  } catch (err) {
    if (shouldFallbackToScrapling(err)) {
      try {
        const py = await runScraplingWorker({ source: "voratoon", mode: "pages", url: chapterUrl });
        return py.images || [];
      } catch (pyErr) {
        logger.warn("Voratoon", `Scrapling pages gagal ${chapterUrl}: ${pyErr.message}`);
      }
    } else {
      logger.warn("Voratoon", `Gagal ambil gambar chapter ${chapterUrl}: ${formatHttpError(err)}`);
    }
    return [];
  }
}

export async function fetchVoratoonLatest() {
  const baseUrl = (await resolveVoratoonOrigin(false)) || VORATOON_SITE_BASE;
  const listUrl = `${baseUrl}/`;
  const client = createHttpClient({
    baseURL: baseUrl,
    referer: listUrl,
    timeout: 18000,
  });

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
      throw Object.assign(new Error("Cloudflare terdeteksi di voratoon.co"), {
        response: { status: 403 },
      });
    }

    seriesEntries = parseVoratoonListHtml(html, baseUrl);
  } catch (err) {
    if (shouldFallbackToScrapling(err)) {
      usedScrapling = true;
      const py = await runScraplingWorker({ source: "voratoon", mode: "list", url: listUrl });
      httpStatus = py.status;
      finalUrl = py.finalUrl || listUrl;
      seriesEntries = py.items || [];
    } else {
      throw err;
    }
  }

  logger.info("Voratoon", "Diagnostik daftar voratoon.co.", {
    httpStatus,
    finalUrl,
    usedScrapling,
    seriesFound: seriesEntries.length,
    reason: seriesEntries.length === 0 ? "0 judul cocok di HTML voratoon.co" : null,
  });

  const results = [];
  for (let sIdx = 0; sIdx < seriesEntries.length; sIdx++) {
    const entry = seriesEntries[sIdx];
    try {
      const detail = await fetchVoratoonDetail(client, baseUrl, entry.url);
      if (detail.usedScrapling) usedScrapling = true;
      const title = detail.title || entry.title;
      if (!title) continue;

      const coverUrl = detail.coverUrl || entry.coverUrl || "";
      const allChapters = detail.chapters || [];
      logger.info(
        "Voratoon",
        `[${sIdx + 1}/${seriesEntries.length}] "${title}" — ${allChapters.length} chapter.`
      );

      for (const ch of allChapters) {
        const images = await fetchVoratoonChapterImages(client, baseUrl, ch.chapterUrl);
        results.push({
          source: "voratoon",
          sourceName: "Voratoon",
          slug: slugify(title),
          title,
          normalizedTitle: normalizeTitle(title),
          altTitles: [],
          type: entry.type || "Manhwa",
          status: "Ongoing",
          genres: detail.genres || [],
          synopsis: detail.synopsis || "",
          cover: coverUrl,
          coverUrl,
          // Presigned AWS S3 URL di cvr.voratoon.me kedaluwarsa 6 hari (X-Amz-Expires=518400)
          // selalu segarkan cover saat judul ditemukan kembali.
          refreshCover: true,
          chapterNumber: ch.chapterNumber,
          chapterTitle: ch.chapterTitle,
          releasedAt: new Date().toISOString(),
          sourceUrl: ch.chapterUrl,
          images,
        });
        if (REQUEST_DELAY_MS > 0) await sleep(REQUEST_DELAY_MS);
      }
    } catch (err) {
      logger.warn("Voratoon", `Lewati seri ${entry.url}: ${formatHttpError(err)}`);
    }
  }

  logger.info("Voratoon", "Selesai fetch Voratoon.", {
    usedScrapling,
    chaptersFound: results.length,
  });

  return results;
}
