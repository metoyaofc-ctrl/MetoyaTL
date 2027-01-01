import * as cheerio from "cheerio";
import {
  createHttpClient,
  detectCloudflareBlock,
  parseChapterNumber,
  slugify,
  withRetry,
} from "../utils.js";
import { logger } from "../logger.js";

const BASE_URL = process.env.VORATOON_BASE_URL || "https://voratoon.com";

export async function fetchVoratoonLatest(limit = 10) {
  const client = createHttpClient({
    baseURL: BASE_URL,
    referer: `${BASE_URL}/`,
  });

  const res = await withRetry(() => client.get("/"));
  const html = typeof res.data === "string" ? res.data : "";
  const $ = cheerio.load(html);
  const pageTitle = $("title").text().trim();

  const selectors = ".listupd .bsx, .bs, .uta, .page-item-detail, article";
  const nodes = $(selectors);
  const items = [];

  nodes.each((_, el) => {
    if (items.length >= limit) return false;
    const card = $(el);
    const title =
      card.find(".tt, .luf h4, .luf h3, .post-title a, h3, h4").first().text().trim() ||
      card.find("a").first().attr("title")?.trim() ||
      "";
    const href = card.find("a").first().attr("href") || "";
    const chText = card
      .find(".epxs, .lsch a, .chapter-item a, .chapter, a[href*='chapter']")
      .first()
      .text()
      .trim();
    const coverUrl =
      card.find("img").first().attr("data-src") ||
      card.find("img").first().attr("src") ||
      "";
    const chapterNumber = parseChapterNumber(chText);

    if (!title || chapterNumber === null) return;

    items.push({
      sourceName: "Voratoon",
      slug: slugify(title),
      title,
      type: "Manhwa",
      coverUrl,
      chapterNumber,
      chapterTitle: chText || `Chapter ${chapterNumber}`,
      releasedAt: new Date().toISOString(),
      sourceUrl: href.startsWith("http") ? href : `${BASE_URL}${href}`,
      images: [],
    });
  });

  if (items.length === 0) {
    logger.warn("Voratoon", "0 item cocok dengan selector HTML.", {
      status: res.status,
      finalUrl: res.request?.res?.responseUrl || BASE_URL,
      htmlBytes: html.length,
      pageTitle: pageTitle.slice(0, 100),
      cloudflareDetected: detectCloudflareBlock(html, pageTitle),
      matchedNodes: nodes.length,
      counts: {
        bsx: $(".listupd .bsx").length,
        bs: $(".bs").length,
        uta: $(".uta").length,
        pageItemDetail: $(".page-item-detail").length,
        article: $("article").length,
        chapterLinks: $("a[href*='chapter']").length,
      },
    });
  }

  return items;
}
