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
 * Mengikuti pola persis dari https://github.com/fahmih6/Weebs_Scraper.git
 * - Daftar terbaru: https://api.komiku.org/other/hot/ (dengan referer https://komiku.org/)
 * - Detail manga:   https://komiku.org/manga/{slug}/
 * - Gambar chapter: https://komiku.org/{chapterSlug}/ (#Baca_Komik img)
 */
const API_BASE = process.env.KOMIKU_API_URL || "https://api.komiku.org";
const SITE_BASE = process.env.KOMIKU_BASE_URL || "https://komiku.org";
const MAX_CHAPTERS_PER_SERIES = Number(process.env.KOMIKU_MAX_CHAPTERS || 10);

function makeClient() {
  return createHttpClient({
    referer: `${SITE_BASE}/`,
  });
}

async function fetchKomikuChapterImages(client, chapterSlug) {
  try {
    const res = await withRetry(() => client.get(`${SITE_BASE}/${chapterSlug}/`), 1, 1000);
    const $ = cheerio.load(typeof res.data === "string" ? res.data : "");
    const images = [];

    $("#Baca_Komik img").each((_, el) => {
      let src =
        $(el).attr("src") || $(el).attr("data-src") || $(el).attr("data-lazy-src");
      if (src && !src.includes("data:image")) {
        src = src.trim().replace("img.komiku.id", "cdn.komiku.co.id");
        if (!src.startsWith("http")) {
          src = src.startsWith("//") ? `https:${src}` : `${SITE_BASE}${src}`;
        }
        images.push(src);
      }
    });

    if (images.length === 0) {
      $("img").each((_, el) => {
        const src = $(el).attr("src") || $(el).attr("data-src");
        if (
          src &&
          (src.includes("komiku.org") || src.includes("img.komiku") || src.includes("cdn.komiku")) &&
          !src.includes("thumbnail")
        ) {
          images.push(src.trim());
        }
      });
    }

    return images;
  } catch (err) {
    logger.warn("Komiku", `Gagal ambil gambar chapter ${chapterSlug}: ${formatHttpError(err)}`);
    return [];
  }
}

async function fetchKomikuSeriesDetail(client, mangaParam) {
  const res = await withRetry(() => client.get(`${SITE_BASE}/manga/${mangaParam}/`), 1, 1000);
  const $ = cheerio.load(typeof res.data === "string" ? res.data : "");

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

  // Urutkan dari paling awal (chapter 1) ke terbaru
  chapters.sort((a, b) => a.chapterNumber - b.chapterNumber);

  return { title, coverUrl, synopsis, genres, chapters };
}

export async function fetchKomikuLatest(limitSeries = 3) {
  const client = makeClient();
  const listUrl = `${API_BASE}/other/hot/`;
  const res = await withRetry(() => client.get(listUrl));
  const html = typeof res.data === "string" ? res.data : "";
  const $ = cheerio.load(html);
  const pageTitle = $("title").text().trim();

  const cards = $(".bge");
  if (cards.length === 0) {
    logger.warn("Komiku", "0 kartu .bge ditemukan dari api.komiku.org.", {
      status: res.status,
      url: listUrl,
      htmlBytes: html.length,
      pageTitle: pageTitle.slice(0, 100),
      cloudflareDetected: detectCloudflareBlock(html, pageTitle),
    });
    return [];
  }

  const mangaParams = [];
  cards.each((_, el) => {
    if (mangaParams.length >= limitSeries) return false;
    const href = $(el).find(".kan a").eq(0).attr("href") || $(el).find("a").first().attr("href") || "";
    const parts = href.split("/").filter(Boolean);
    const param = parts[parts.indexOf("manga") + 1] || parts[parts.length - 1];
    if (param && !mangaParams.includes(param)) mangaParams.push(param);
  });

  const results = [];
  for (const param of mangaParams) {
    try {
      const detail = await fetchKomikuSeriesDetail(client, param);
      if (!detail.title) continue;
      const pickedChapters = detail.chapters.slice(0, MAX_CHAPTERS_PER_SERIES);

      for (const ch of pickedChapters) {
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
          genres: detail.genres,
          synopsis: detail.synopsis,
          cover: detail.coverUrl,
          coverUrl: detail.coverUrl,
          chapterNumber: ch.chapterNumber,
          chapterTitle: ch.chapterTitle,
          releasedAt: new Date().toISOString(),
          sourceUrl: `${SITE_BASE}/${ch.chapterSlug}/`,
          images,
        });
      }
    } catch (err) {
      logger.warn("Komiku", `Lewati judul ${param}: ${formatHttpError(err)}`);
    }
  }

  return results;
}
