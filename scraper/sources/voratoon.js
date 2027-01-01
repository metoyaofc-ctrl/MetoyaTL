import axios from "axios";
import { logger } from "../logger.js";
import { formatHttpError, parseChapterNumber, slugify } from "../utils.js";

/**
 * Mengikuti pola persis dari https://github.com/fahmih6/Weebs_Scraper.git
 * (helper/voratoon-origin-helper.js + services/voratoon-service.js)
 *
 * Voratoon menyediakan JSON API resmi di `api.voratoon.com`, TETAPI
 * mengembalikan 403 jika header `origin` / `referer` tidak cocok dengan
 * domain aktifnya (v1, v2, ..., v6.voratoon.com).
 * Helper di bawah otomatis menemukan domain aktif dari `voratoon.id`
 * dan rantai redirect, lalu retry 1x bila terkena 403.
 */
const VORATOON_API = process.env.VORATOON_API_LINK || "https://api.voratoon.com";
const VORATOON_LANDING = process.env.VORATOON_LANDING_LINK || "https://voratoon.id";
const VORATOON_FALLBACK_LINK = "https://v6.voratoon.com";
const VORATOON_PINNED_LINK =
  process.env.VORATOON_LINK || process.env.VORATOON_BASE_URL || null;
const MAX_CHAPTERS_PER_SERIES = Number(process.env.VORATOON_MAX_CHAPTERS || 10);

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36";

let cachedOrigin = null;

function configFor(origin) {
  return {
    proxy: false,
    timeout: 15000,
    headers: {
      origin,
      referer: `${origin}/`,
      "user-agent": USER_AGENT,
      accept: "application/json,text/plain,*/*",
    },
  };
}

async function isOriginValid(origin) {
  try {
    const res = await axios.get(`${VORATOON_API}/series?take=1&page=1`, {
      ...configFor(origin),
      timeout: 10000,
      validateStatus: () => true,
    });
    return res.status === 200;
  } catch {
    return false;
  }
}

async function candidatesFromLandingPage() {
  try {
    const { data } = await axios.get(VORATOON_LANDING, {
      proxy: false,
      timeout: 10000,
      headers: { "user-agent": USER_AGENT },
    });
    if (typeof data !== "string") return [];
    const matches = data.matchAll(/https:\/\/(?:[a-z0-9-]+\.)*voratoon\.com(?::\d+)?/gi);
    return [...new Set([...matches].map((m) => m[0].replace(/\/+$/, "")))].filter(
      (c) => c !== VORATOON_API
    );
  } catch (err) {
    logger.warn("Voratoon", `Landing page ${VORATOON_LANDING} gagal: ${formatHttpError(err)}`);
    return [];
  }
}

async function candidatesFromRedirects(seedUrl) {
  const origins = [];
  let current = seedUrl;
  try {
    for (let hop = 0; hop < 5; hop++) {
      const res = await axios.get(current, {
        proxy: false,
        timeout: 10000,
        maxRedirects: 0,
        headers: { "user-agent": USER_AGENT },
        validateStatus: () => true,
      });
      const location = res.headers.location;
      if (![301, 302, 303, 307, 308].includes(res.status) || !location) break;
      const next = new URL(location, current).origin;
      if (!origins.includes(next)) origins.push(next);
      current = next;
    }
  } catch {
    // Abaikan error redirect seed
  }
  return origins;
}

async function resolveOrigin(forceRefresh = false) {
  if (VORATOON_PINNED_LINK && !forceRefresh) return VORATOON_PINNED_LINK;
  if (!forceRefresh && cachedOrigin) return cachedOrigin;

  const candidates = [
    ...(await candidatesFromLandingPage()),
    ...(await candidatesFromRedirects(VORATOON_FALLBACK_LINK)),
    VORATOON_FALLBACK_LINK,
  ];

  for (const candidate of candidates) {
    if (await isOriginValid(candidate)) {
      logger.info("Voratoon", `Origin aktif ditemukan: ${candidate}`);
      cachedOrigin = candidate;
      return candidate;
    }
  }

  logger.warn("Voratoon", `Discovery gagal; memakai fallback ${VORATOON_FALLBACK_LINK}`);
  cachedOrigin = VORATOON_FALLBACK_LINK;
  return cachedOrigin;
}

async function voratoonGet(url) {
  const origin = await resolveOrigin(false);
  try {
    return await axios.get(url, configFor(origin));
  } catch (err) {
    if (err.response?.status !== 403) throw err;
    logger.warn("Voratoon", `Origin ${origin} ditolak (403); mencari ulang origin aktif...`);
    const refreshed = await resolveOrigin(true);
    return await axios.get(url, configFor(refreshed));
  }
}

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
      { status: listRes.status, origin: cachedOrigin, keys: Object.keys(listRes.data) }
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

  const origin = await resolveOrigin(false);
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
          sourceName: "Voratoon",
          slug: slugify(title),
          title,
          type,
          status: series.data?.status || series.status || "Ongoing",
          author: series.data?.author || series.author || "Unknown",
          genres,
          synopsis,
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
