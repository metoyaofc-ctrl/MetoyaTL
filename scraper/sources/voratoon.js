import { logger } from "../logger.js";
import { formatHttpError, normalizeTitle, parseChapterNumber, slugify } from "../utils.js";
import {
  VORATOON_API,
  resolveVoratoonOrigin,
  voratoonGet,
} from "../helper/voratoon-origin-helper.js";

const MAX_CHAPTERS_PER_SERIES = Number(process.env.VORATOON_MAX_CHAPTERS || 10);

function chapterIndexOf(chapter) {
  return chapter?.chapterIndex ?? chapter?.data?.index ?? null;
}

export async function fetchVoratoonLatest(limitSeries = 3) {
  const listUrl = `${VORATOON_API}/series?preset=rilisan_terbaru&take=${Math.max(limitSeries, 10)}&takeChapter=1&page=1`;
  const listRes = await voratoonGet(listUrl);
  const seriesItems = listRes.data?.data || [];

  if (listRes.data && "encrypted" in listRes.data && !Array.isArray(listRes.data?.data)) {
    logger.warn(
      "Voratoon",
      "API api.voratoon.com merespons 200 dengan payload terenkripsi ({ encrypted }) — perlu decoder baru dari upstream.",
      { status: listRes.status, keys: Object.keys(listRes.data) }
    );
    return [];
  }

  if (seriesItems.length === 0) {
    logger.warn("Voratoon", "API merespons 200 tetapi data series kosong.", {
      status: listRes.status,
      url: listUrl,
      keys: Object.keys(listRes.data || {}),
    });
    return [];
  }

  const origin = await resolveVoratoonOrigin(false);
  const results = [];

  for (const item of seriesItems.slice(0, limitSeries)) {
    const slug = item.data?.slug || item.slug;
    if (!slug) continue;

    try {
      const detailRes = await voratoonGet(`${VORATOON_API}/series/${slug}?includeMeta=true`);
      const series = detailRes.data?.data;
      if (!series) continue;

      const chaptersRes = await voratoonGet(`${VORATOON_API}/series/${slug}/chapters`);
      const rawChapters = chaptersRes.data?.data || [];

      const sortedChapters = rawChapters
        .map((ch) => ({
          index: chapterIndexOf(ch),
          createdAt: ch.createdAt || new Date().toISOString(),
        }))
        .filter((ch) => ch.index !== null && parseChapterNumber(ch.index) !== null)
        .sort((a, b) => Number(a.index) - Number(b.index))
        .slice(0, MAX_CHAPTERS_PER_SERIES);

      const title = series.data?.title || series.title || slug;
      const coverUrl =
        series.data?.coverImage || series.data?.cover || series.cover || "";
      const synopsis = (
        series.data?.synopsis ||
        series.synopsis ||
        series.data?.summary ||
        series.summary ||
        ""
      ).trim();
      const genres = (series.data?.genres || series.genres || [])
        .map((g) => g.data?.name || g.name || g.title)
        .filter(Boolean);
      const rawType = String(
        series.data?.format || series.data?.type || series.type || "Manhwa"
      );
      const type = rawType.toLowerCase().includes("manga")
        ? "Manga"
        : rawType.toLowerCase().includes("manhua")
        ? "Manhua"
        : "Manhwa";

      for (const ch of sortedChapters) {
        let images = [];
        try {
          const chRes = await voratoonGet(
            `${VORATOON_API}/series/${slug}/chapters/${ch.index}`
          );
          const chData = chRes.data?.data?.data || chRes.data?.data || {};
          images = chData.images || [];
          if (images.length === 0 && chData.dataImages) {
            images = Object.values(chData.dataImages);
          }
        } catch (err) {
          logger.warn(
            "Voratoon",
            `Lewati gambar ${slug} Ch. ${ch.index}: ${formatHttpError(err)}`
          );
        }

        results.push({
          source: "voratoon",
          sourceName: "Voratoon",
          slug: slugify(title),
          title,
          normalizedTitle: normalizeTitle(title),
          altTitles: [],
          type,
          status: series.data?.status || series.status || "Ongoing",
          author: series.data?.author || series.author || "Unknown",
          genres,
          synopsis,
          cover: coverUrl,
          coverUrl,
          chapterNumber: parseChapterNumber(ch.index),
          chapterTitle: `Chapter ${ch.index}`,
          releasedAt: ch.createdAt,
          sourceUrl: `${origin}/series/${slug}/chapter/${ch.index}`,
          images,
        });
      }
    } catch (err) {
      logger.warn("Voratoon", `Lewati judul ${slug}: ${formatHttpError(err)}`);
    }
  }

  return results;
}
