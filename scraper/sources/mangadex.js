import { createHttpClient, parseChapterNumber, slugify, withRetry } from "../utils.js";
import { logger } from "../logger.js";

const BASE_URL = process.env.MANGADEX_API_BASE || "https://api.mangadex.org";

export async function fetchMangaDexLatest(limit = 10) {
  const client = createHttpClient({ baseURL: BASE_URL });

  const chapterRes = await withRetry(() =>
    client.get("/chapter", {
      params: {
        limit,
        "order[publishAt]": "desc",
        "translatedLanguage[]": ["id", "en"],
        "includes[]": ["manga"],
      },
    })
  );

  const rawChapters = chapterRes.data?.data ?? [];
  const results = [];

  for (const ch of rawChapters) {
    const attrs = ch.attributes || {};
    const mangaRel = (ch.relationships || []).find((r) => r.type === "manga");
    if (!mangaRel) continue;

    const mangaTitle =
      mangaRel.attributes?.title?.en ||
      mangaRel.attributes?.title?.ja ||
      Object.values(mangaRel.attributes?.title || {})[0] ||
      "Tanpa Judul";

    const chapterNumber = parseChapterNumber(attrs.chapter);
    if (chapterNumber === null) continue;

    let images = [];
    try {
      const atHomeRes = await client.get(`/at-home/server/${ch.id}`);
      const host = atHomeRes.data?.baseUrl;
      const hash = atHomeRes.data?.chapter?.hash;
      const files = atHomeRes.data?.chapter?.dataSaver || atHomeRes.data?.chapter?.data || [];
      if (host && hash && files.length > 0) {
        images = files.slice(0, 50).map((f) => `${host}/data-saver/${hash}/${f}`);
      }
    } catch (err) {
      logger.warn("mangadex", `Lewati gambar chapter ${ch.id}: ${err.message}`);
    }

    results.push({
      sourceName: "MangaDex API",
      slug: slugify(mangaTitle),
      title: mangaTitle,
      type: "Manga",
      chapterNumber,
      chapterTitle: attrs.title || `Chapter ${chapterNumber}`,
      releasedAt: attrs.publishAt || new Date().toISOString(),
      sourceUrl: `https://mangadex.org/chapter/${ch.id}`,
      images,
    });
  }

  return results;
}
