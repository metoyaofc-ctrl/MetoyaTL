import * as cheerio from "cheerio";
import {
  createHttpClient,
  detectCloudflareBlock,
  parseChapterNumber,
  slugify,
  withRetry,
} from "../utils.js";
import { logger } from "../logger.js";

const BASE_URL = process.env.KOMIKU_BASE_URL || "https://komiku.id";

export async function fetchKomikuLatest(limit = 10) {
  const client = createHttpClient({
    baseURL: BASE_URL,
    referer: `${BASE_URL}/`,
  });

  const res = await withRetry(() => client.get("/"));
  const html = typeof res.data === "string" ? res.data : "";
  const $ = cheerio.load(html);
  const pageTitle = $("title").text().trim();

  const selectors = ".bge, .ls4, .ls2, .daftar .bgei, article";
  const nodes = $(selectors);
  const items = [];

  nodes.each((_, el) => {
    if (items.length >= limit) return false;
    const card = $(el);
    const title =
      card.find("h3, h4, .bgei a, .ls2j h3, .ls4j h3").first().text().trim() ||
      card.find("a").first().attr("title")?.trim() ||
      "";
    const href = card.find("a").first().attr("href") || "";
    const chText = card
      .find(".new1, .ls4j span, .ls2t, .ls2l, a[href*='chapter']")
      .last()
      .text()
      .trim();
    const coverUrl =
      card.find("img").first().attr("data-src") ||
      card.find("img").first().attr("src") ||
      "";
    const chapterNumber = parseChapterNumber(chText);

    if (!title || chapterNumber === null) return;

    items.push({
      sourceName: "Komiku",
      slug: slugify(title),
      title,
      type: "Manga",
      coverUrl,
      chapterNumber,
      chapterTitle: chText || `Chapter ${chapterNumber}`,
      releasedAt: new Date().toISOString(),
      sourceUrl: href.startsWith("http") ? href : `${BASE_URL}${href}`,
      images: [],
    });
  });

  if (items.length === 0) {
    logger.warn("Komiku", "0 item cocok dengan selector HTML.", {
      status: res.status,
      finalUrl: res.request?.res?.responseUrl || BASE_URL,
      htmlBytes: html.length,
      pageTitle: pageTitle.slice(0, 100),
      cloudflareDetected: detectCloudflareBlock(html, pageTitle),
      matchedNodes: nodes.length,
      counts: {
        bge: $(".bge").length,
        ls4: $(".ls4").length,
        ls2: $(".ls2").length,
        article: $("article").length,
        chapterLinks: $("a[href*='chapter']").length,
      },
    });
  }

  return items;
}
