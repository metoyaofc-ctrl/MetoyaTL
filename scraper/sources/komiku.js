import * as cheerio from "cheerio";
import { createHttpClient, parseChapterNumber, slugify, withRetry } from "../utils.js";

const BASE_URL = process.env.KOMIKU_BASE_URL || "https://komiku.id";

export async function fetchKomikuLatest(limit = 10) {
  const client = createHttpClient({
    baseURL: BASE_URL,
    referer: `${BASE_URL}/`,
  });

  const { data: html } = await withRetry(() => client.get("/"));
  const $ = cheerio.load(html);
  const items = [];

  $(".bge, .ls4").each((_, el) => {
    if (items.length >= limit) return false;
    const card = $(el);
    const title = card.find("h3, h4, .bgei a").first().text().trim();
    const href = card.find("a").first().attr("href") || "";
    const chText = card.find(".new1, .ls4j span").last().text().trim();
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

  return items;
}
