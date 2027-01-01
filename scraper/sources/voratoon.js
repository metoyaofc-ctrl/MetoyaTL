import * as cheerio from "cheerio";
import { createHttpClient, parseChapterNumber, slugify, withRetry } from "../utils.js";

const BASE_URL = process.env.VORATOON_BASE_URL || "https://voratoon.com";

export async function fetchVoratoonLatest(limit = 10) {
  const client = createHttpClient({
    baseURL: BASE_URL,
    referer: `${BASE_URL}/`,
  });

  const { data: html } = await withRetry(() => client.get("/"));
  const $ = cheerio.load(html);
  const items = [];

  $(".bs, .uta, article").each((_, el) => {
    if (items.length >= limit) return false;
    const card = $(el);
    const title =
      card.find(".tt, .luf h4, h3").first().text().trim() ||
      card.find("a").first().attr("title")?.trim() ||
      "";
    const href = card.find("a").first().attr("href") || "";
    const chText = card.find(".epxs, .lsch a, .chapter").first().text().trim();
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

  return items;
}
