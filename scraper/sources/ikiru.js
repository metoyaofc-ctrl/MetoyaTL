import * as cheerio from "cheerio";
import {
  createHttpClient,
  detectCloudflareBlock,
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
import { runScraplingWorker } from "../helper/scrapling-bridge.js";
import { logger } from "../logger.js";

/**
 * Adapter sumber Ikiru (https://ikiru.ws / https://v1.ikiru.ws)
 * - Menyediakan komik (Manga/Manhwa/Manhua) sekaligus Novel (berpola "Bab <angka>")
 * - Cover dari cdn.ikiru.app menggunakan tanda tangan query (md5 + expires),
 *   sehingga URL cover WAJIB disimpan utuh beserta query string dan selalu disegarkan (`refreshCover: true`).
 * - Fallback otomatis ke `scrapling_worker.py --source ikiru` jika terkena 403/Cloudflare.
 */
const BASE_URL = (process.env.IKIRU_BASE_URL || "https://v1.ikiru.ws").replace(/\/+$/, "");
const REQUEST_DELAY_MS = Number(process.env.IKIRU_DELAY_MS || 200);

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

function keepCoverUrl(raw = "", baseUrl = BASE_URL) {
  const trimmed = String(raw || "").trim();
  if (!trimmed || trimmed.startsWith("data:")) return "";
  // Jangan buang query string pada URL bertanda tangan (md5 & expires di cdn.ikiru.app)
  try {
    return trimmed.startsWith("http") ? trimmed : new URL(trimmed, baseUrl).toString();
  } catch {
    return "";
  }
}

function inferIkiruType(text = "", chapterText = "", href = "") {
  const low = `${text} ${chapterText} ${href}`.toLowerCase();
  if (
    low.includes("/novel/") ||
    /\bnovel\b/.test(low) ||
    /\bbab\s*\d+/i.test(chapterText)
  ) {
    return "Novel";
  }
  if (low.includes("manhwa")) return "Manhwa";
  if (low.includes("manhua")) return "Manhua";
  return "Manga";
}

function parseIkiruListHtml(html, baseUrl) {
  const $ = cheerio.load(html);
  const entries = [];
  const seenUrls = new Set();

  // Tangkap seluruh kartu dari Populer Today, Project Update, Latest Update, dan Novel Update
  const selectors =
    ".listupd .bsx, .bs, .uta, .series-card, .novel-card, article, a[href*='/manga/'], a[href*='/novel/'], a[href*='/series/']";

  $(selectors).each((_, el) => {
    const node = $(el);
    const linkEl = node.is("a") ? node : node.find("a[href]").first();
    const href = linkEl.attr("href") || "";
    if (!href || /\/chapter|\/bab-/i.test(href)) return;

    let fullUrl;
    try {
      fullUrl = href.startsWith("http") ? href : new URL(href, baseUrl).toString();
    } catch {
      return;
    }
    if (seenUrls.has(fullUrl)) return;

    const title = (
      node.find(".tt, .luf h4, .luf h3, h2, h3, h4, .title").first().text().trim() ||
      linkEl.attr("title")?.trim() ||
      node.find("img").first().attr("alt")?.trim() ||
      ""
    )
      .replace(/\s+/g, " ")
      .trim();

    if (!title || title.length < 2) return;

    const chapterText = node
      .find(".epxs, .lsch a, .chapter, .cl, span:contains('Chapter'), span:contains('Bab')")
      .first()
      .text()
      .replace(/\s+/g, " ")
      .trim();

    const typeText = node.find(".type, .typename, .format, .label").first().text().trim();
    const rawCover =
      node.find("img[src*='cdn.ikiru.app'], img[data-src*='cdn.ikiru.app']").first().attr("data-src") ||
      node.find("img[src*='cdn.ikiru.app'], img[data-src*='cdn.ikiru.app']").first().attr("src") ||
      node.find("img").first().attr("data-src") ||
      node.find("img").first().attr("src") ||
      "";

    seenUrls.add(fullUrl);
    entries.push({
      title,
      url: fullUrl,
      coverUrl: keepCoverUrl(rawCover, baseUrl),
      chapterText,
      type: inferIkiruType(typeText, chapterText, fullUrl),
    });
  });

  return entries;
}

async function fetchIkiruDetail(client, seriesUrl, entry) {
  try {
    const res = await withRetry(() => client.get(seriesUrl), 1, 1000);
    const html = typeof res.data === "string" ? res.data : "";
    const $ = cheerio.load(html);
    if (detectCloudflareBlock(html, $("title").text().trim())) {
      const py = await runScraplingWorker({ source: "ikiru", mode: "detail", url: seriesUrl });
      return { ...(py.detail || {}), usedScrapling: true };
    }

    const title = (
      $("h1, .entry-title, .post-title h1").first().text().trim() ||
      entry.title ||
      ""
    ).trim();

    const rawCover =
      $(".thumb img, .summary_image img, img[src*='cdn.ikiru.app']").first().attr("data-src") ||
      $(".thumb img, .summary_image img, img[src*='cdn.ikiru.app']").first().attr("src") ||
      entry.coverUrl ||
      "";

    const synopsis = $(
      ".entry-content[itemprop='description'], .summary__content p, .sinopsis, .synopsis"
    )
      .text()
      .replace(/\s+/g, " ")
      .trim();

    const genres = [];
    $(".mgen a, .genres-content a, .genre a").each((_, el) => {
      const g = $(el).text().trim();
      if (g && !genres.includes(g)) genres.push(g);
    });

    const chapters = [];
    const seenCh = new Set();
    $("#chapterlist li a, .eplister a, li.wp-manga-chapter a, a[href*='chapter'], a[href*='bab']").each(
      (_, el) => {
        const href = $(el).attr("href") || "";
        const text = $(el).text().replace(/\s+/g, " ").trim();
        if (!href) return;
        const num = parseChapterNumber(text || href);
        if (num === null || seenCh.has(num)) return;
        seenCh.add(num);
        chapters.push({
          chapterNumber: num,
          chapterTitle: text || (entry.type === "Novel" ? `Bab ${num}` : `Chapter ${num}`),
          chapterUrl: href.startsWith("http") ? href : new URL(href, BASE_URL).toString(),
        });
      }
    );

    chapters.sort((a, b) => a.chapterNumber - b.chapterNumber);
    return {
      title,
      coverUrl: keepCoverUrl(rawCover, BASE_URL),
      synopsis,
      genres: genres.slice(0, 6),
      chapters,
      type: entry.type || inferIkiruType(title, chapters[0]?.chapterTitle || "", seriesUrl),
      usedScrapling: false,
    };
  } catch (err) {
    if (shouldFallbackToScrapling(err)) {
      const py = await runScraplingWorker({ source: "ikiru", mode: "detail", url: seriesUrl });
      return { ...(py.detail || {}), usedScrapling: true };
    }
    throw err;
  }
}

async function fetchIkiruChapterContent(client, chapterUrl, isNovel) {
  try {
    const res = await withRetry(() => client.get(chapterUrl), 1, 1000);
    const html = typeof res.data === "string" ? res.data : "";
    const $ = cheerio.load(html);
    if (detectCloudflareBlock(html, $("title").text().trim())) {
      const py = await runScraplingWorker({
        source: "ikiru",
        mode: isNovel ? "detail" : "pages",
        url: chapterUrl,
      });
      return isNovel ? { content: [], images: [] } : { images: py.images || [] };
    }

    if (isNovel) {
      const container = $("#readerarea, .reading-content, .entry-content, article").first();
      container.find("script, style, iframe, button, .ads, .nav").remove();
      const paragraphs = [];
      container.find("p").each((_, el) => {
        const t = $(el).text().replace(/\s+/g, " ").trim();
        if (t) paragraphs.push(t);
      });
      return {
        content: paragraphs,
        contentHtml: container.html()?.trim() || "",
      };
    }

    const images = [];
    $("#readerarea img, .reading-content img, .chapter-content img").each((_, el) => {
      const src = $(el).attr("data-src") || $(el).attr("data-lazy-src") || $(el).attr("src");
      if (src && !src.includes("data:image")) {
        const url = keepCoverUrl(src, BASE_URL);
        if (url && !images.includes(url)) images.push(url);
      }
    });
    return { images };
  } catch (err) {
    if (shouldFallbackToScrapling(err) && !isNovel) {
      try {
        const py = await runScraplingWorker({ source: "ikiru", mode: "pages", url: chapterUrl });
        return { images: py.images || [] };
      } catch (pyErr) {
        logger.warn("Ikiru", `Scrapling pages gagal ${chapterUrl}: ${pyErr.message}`);
      }
    } else {
      logger.warn("Ikiru", `Gagal ambil konten chapter ${chapterUrl}: ${formatHttpError(err)}`);
    }
    return isNovel ? { content: [], contentHtml: "" } : { images: [] };
  }
}

export async function fetchIkiruLatest() {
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
      throw Object.assign(new Error("Cloudflare terdeteksi di ikiru"), {
        response: { status: 403 },
      });
    }

    seriesEntries = parseIkiruListHtml(html, BASE_URL);
    if (seriesEntries.length === 0) {
      throw Object.assign(new Error("0 item ditemukan di HTML ikiru"), {
        response: { status: 403 },
      });
    }
  } catch (err) {
    if (shouldFallbackToScrapling(err)) {
      usedScrapling = true;
      const py = await runScraplingWorker({ source: "ikiru", mode: "list", url: listUrl });
      httpStatus = py.status;
      finalUrl = py.finalUrl || listUrl;
      seriesEntries = py.items || [];
    } else {
      throw err;
    }
  }

  logger.info("Ikiru", "Diagnostik daftar Ikiru (tanpa batas jumlah).", {
    httpStatus,
    finalUrl,
    usedScrapling,
    seriesFound: seriesEntries.length,
    reason: seriesEntries.length === 0 ? "0 judul ditemukan dari Ikiru" : null,
  });

  const results = [];
  for (let sIdx = 0; sIdx < seriesEntries.length; sIdx++) {
    const entry = seriesEntries[sIdx];
    try {
      const detail = await fetchIkiruDetail(client, entry.url, entry);
      if (detail.usedScrapling) usedScrapling = true;
      if (!detail.title) continue;

      const isNovel = detail.type === "Novel";
      const baseTitle = isNovel ? stripNovelSuffixes(detail.title) : detail.title;
      const volInfo = isNovel ? extractVolumeInfo(detail.title) : { volumeNumber: 0, volumeTitle: "Tanpa Volume" };
      const allChapters = detail.chapters || [];

      logger.info(
        "Ikiru",
        `[${sIdx + 1}/${seriesEntries.length}] "${baseTitle}" (${detail.type}) — ${allChapters.length} chapter.`
      );

      for (const ch of allChapters) {
        const chVol = isNovel ? extractVolumeInfo(`${detail.title} ${ch.chapterTitle}`) : volInfo;
        const chContent = await fetchIkiruChapterContent(client, ch.chapterUrl, isNovel);
        results.push({
          source: "ikiru",
          sourceName: "Ikiru",
          slug: slugify(baseTitle),
          title: baseTitle,
          normalizedTitle: isNovel ? normalizeNovelBaseTitle(baseTitle) : normalizeTitle(baseTitle),
          altTitles: [],
          type: detail.type || "Manga",
          language: "INA",
          status: "Ongoing",
          genres: detail.genres || [],
          synopsis: detail.synopsis || "",
          cover: detail.coverUrl || entry.coverUrl || "",
          coverUrl: detail.coverUrl || entry.coverUrl || "",
          // URL cover cdn.ikiru.app memakai md5 + expires -> selalu segarkan
          refreshCover: true,
          volumeNumber: chVol.volumeNumber || volInfo.volumeNumber,
          volumeTitle: chVol.volumeNumber ? chVol.volumeTitle : volInfo.volumeTitle,
          chapterNumber: ch.chapterNumber,
          chapterTitle: ch.chapterTitle,
          releasedAt: new Date().toISOString(),
          sourceUrl: ch.chapterUrl,
          images: !isNovel ? chContent.images || [] : undefined,
          content: isNovel ? chContent.content || [] : undefined,
          contentHtml: isNovel ? chContent.contentHtml || "" : undefined,
        });
        if (REQUEST_DELAY_MS > 0) await sleep(REQUEST_DELAY_MS);
      }
    } catch (err) {
      logger.warn("Ikiru", `Lewati seri ${entry.url}: ${formatHttpError(err)}`);
    }
  }

  logger.info("Ikiru", "Selesai fetch Ikiru.", {
    usedScrapling,
    chaptersFound: results.length,
  });

  return results;
}
