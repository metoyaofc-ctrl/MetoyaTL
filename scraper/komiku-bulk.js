import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as cheerio from "cheerio";
import {
  createHttpClient,
  detectCloudflareBlock,
  formatHttpError,
  normalizeTitle,
  parseChapterNumber,
  sleep,
  slugify,
  withRetry,
} from "./utils.js";
import { runScraplingWorker } from "./helper/scrapling-bridge.js";
import { logger } from "./logger.js";
import * as dbModule from "./db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TITLES_FILE = path.join(__dirname, "komiku-bulk-titles.txt");
const STATE_FILE = path.join(__dirname, "komiku-bulk-state.json");

const SITE_BASE = (process.env.KOMIKU_BASE_URL || "https://komiku.to").replace(/\/+$/, "");
const API_BASE = (process.env.KOMIKU_API_BASE || "https://api.komiku.org").replace(/\/+$/, "");
const DELAY_BETWEEN_CHAPTERS_MS = Number(process.env.KOMIKU_CHAPTER_DELAY_MS || 250);
const DELAY_BETWEEN_SERIES_MS = Number(process.env.KOMIKU_SERIES_DELAY_MS || 800);

// Parsing argumen CLI
const args = process.argv.slice(2);
const DRY_RUN = args.includes("--dry-run");
const RESET_STATE = args.includes("--reset");
const SKIP_IMAGES = args.includes("--no-images");
const onlyArg = args.find((a) => a.startsWith("--only="));
const ONLY_FILTER = onlyArg ? onlyArg.slice("--only=".length).toLowerCase() : null;
const limitArg = args.find((a) => a.startsWith("--limit="));
if (limitArg) {
  console.warn("[komiku-bulk] Flag --limit diabaikan karena batasan max series telah dihapus.");
}
const LIMIT_SERIES = Infinity;

function makeClient() {
  return createHttpClient({
    referer: `${SITE_BASE}/`,
    timeout: 20000,
  });
}

function toAbsUrl(rawHref, base = SITE_BASE) {
  const cleaned = String(rawHref || "").trim();
  if (!cleaned) return "";
  try {
    return new URL(cleaned, base).toString();
  } catch {
    return "";
  }
}

function shouldFallback(err) {
  const status = err?.response?.status;
  return status === 403 || status === 503;
}

function loadTitles() {
  const raw = fs.readFileSync(TITLES_FILE, "utf8");
  const seen = new Set();
  const list = [];
  for (const line of raw.split(/\r?\n/)) {
    const title = line.trim();
    if (!title || title.startsWith("#")) continue;
    const key = title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(title);
  }
  return list;
}

function loadState() {
  if (RESET_STATE || !fs.existsSync(STATE_FILE)) {
    return { done: {}, notFound: [] };
  }
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  } catch {
    return { done: {}, notFound: [] };
  }
}

function saveState(state) {
  if (DRY_RUN) return;
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), "utf8");
}

function pickDbSaver() {
  if (typeof dbModule.upsertUpdates === "function") {
    return { name: "upsertUpdates", fn: dbModule.upsertUpdates };
  }
  const exported = Object.keys(dbModule).filter((k) => typeof dbModule[k] === "function");
  return { name: null, fn: null, exported };
}

async function searchKomikuSeries(client, queryTitle) {
  const targetNorm = normalizeTitle(queryTitle);
  const directSlug = slugify(queryTitle);

  // 1) Cek langsung slug standar via API chapters komiku.to (paling akurat & cepat)
  try {
    const apiCheckUrl = `${SITE_BASE}/api/comics/${encodeURIComponent(directSlug)}/chapters`;
    const apiRes = await client.get(apiCheckUrl);
    const chCount = Array.isArray(apiRes.data?.chapters) ? apiRes.data.chapters.length : 0;
    if (chCount > 0) {
      const directUrl = `${SITE_BASE}/manga/${directSlug}/`;
      console.log(`   [debug] cocok langsung via slug: ${directUrl} (${chCount} ch)`);
      return { title: queryTitle, url: directUrl };
    }
  } catch {
    // lanjut ke pencarian
  }

  const candidates = [];
  const cleanQuery = queryTitle
    .replace(/['’",!?:;()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // 2) Coba endpoint pencarian API Komiku
  try {
    const searchUrl = `${API_BASE}/?post_type=manga&s=${encodeURIComponent(cleanQuery)}`;
    const res = await withRetry(() => client.get(searchUrl), 1, 800);
    const html = typeof res.data === "string" ? res.data : "";
    const $ = cheerio.load(html);
    $(".bge").each((_, el) => {
      const a = $(el).find(".kan a").first();
      const href = a.attr("href") || "";
      const title = ($(el).find("h3").first().text() || a.attr("title") || "").trim();
      const fullUrl = toAbsUrl(href, SITE_BASE);
      if (!fullUrl || !title) return;
      candidates.push({ title, url: fullUrl });
    });
  } catch {
    // lanjut ke pencarian SITE_BASE
  }

  // 3) Coba pencarian di SITE_BASE jika API kosong
  if (candidates.length === 0) {
    try {
      const searchUrl = `${SITE_BASE}/?s=${encodeURIComponent(cleanQuery)}`;
      const res = await withRetry(() => client.get(searchUrl), 1, 800);
      const html = typeof res.data === "string" ? res.data : "";
      const $ = cheerio.load(html);
      $(".bge, .listupd .bsx, article, a[href*='/manga/']").each((_, el) => {
        const node = $(el);
        const a = node.is("a") ? node : node.find("a").first();
        const href = a.attr("href") || "";
        const title = (
          node.find("h3, h2, .tt").first().text() ||
          a.attr("title") ||
          a.text() ||
          ""
        )
          .replace(/\s+/g, " ")
          .trim();
        if (!href || !title || href.includes("chapter")) return;
        const fullUrl = toAbsUrl(href, SITE_BASE);
        if (!fullUrl || !fullUrl.includes("/manga/")) return;
        candidates.push({ title, url: fullUrl });
      });
    } catch {
      // ignore
    }
  }

  console.log(
    `   [debug] kandidat ditemukan: ${candidates.length} (contoh: ${candidates[0]?.url || "-"})`
  );

  // Urutkan kandidat: exact match dulu, lalu partial match
  const matched = [
    ...candidates.filter((c) => normalizeTitle(c.title) === targetNorm),
    ...candidates.filter((c) => {
      const norm = normalizeTitle(c.title);
      return norm !== targetNorm && (norm.includes(targetNorm) || targetNorm.includes(norm));
    }),
  ];

  // Validasi kandidat ke API komiku.to agar tidak nyangkut 404
  const seenUrl = new Set();
  for (const c of matched) {
    if (seenUrl.has(c.url)) continue;
    seenUrl.add(c.url);
    const slugMatch = c.url.match(/\/manga\/([^/?#]+)/i);
    if (!slugMatch) continue;
    try {
      const apiCheckUrl = `${SITE_BASE}/api/comics/${encodeURIComponent(slugMatch[1])}/chapters`;
      const apiRes = await client.get(apiCheckUrl);
      const chCount = Array.isArray(apiRes.data?.chapters) ? apiRes.data.chapters.length : 0;
      if (chCount > 0) return c;
    } catch {
      // kandidat ini 404 / gagal, coba kandidat berikutnya
    }
  }
  return null;
}

async function fetchSeriesDetail(client, seriesUrl) {
  try {
    const res = await withRetry(() => client.get(seriesUrl), 1, 1000);
    const html = typeof res.data === "string" ? res.data : "";
    const $ = cheerio.load(html);
    if (detectCloudflareBlock(html, $("title").text().trim())) {
      const py = await runScraplingWorker({ source: "komiku", mode: "detail", url: seriesUrl });
      return { ...(py.detail || {}), usedScrapling: true };
    }

    const title = $("h1").first().text().trim().replace(/^komik\s+/i, "").trim();
    const coverUrl = (
      $(".ims img, .summary_image img, .thumb img").first().attr("data-src") ||
      $(".ims img, .summary_image img, .thumb img").first().attr("src") ||
      ""
    )
      .split("?")[0]
      .trim();
    const synopsis = $(".sinopsis, .desc, [itemprop='description']").first().text().trim();

    const genres = [];
    $(".genre a, .mgen a").each((_, el) => {
      const g = $(el).text().trim();
      if (g && !genres.includes(g)) genres.push(g);
    });

    const chapters = [];
    const seen = new Set();
    const chapterSelector =
      "#Daftar_Chapter tr a, .judulseries a, #chapterlist li a, .eplister a, a[href*='-chapter-'], a[href*='/chapter/']";

    $(chapterSelector).each((_, el) => {
      const href = ($(el).attr("href") || "").trim();
      const rawText = $(el).text().replace(/\s+/g, " ").trim();
      if (!href || /nomor chapter/i.test(rawText)) return;

      const fromHref = href.match(/chapter[-_/](\d+(?:\.\d+)?)/i);
      const chMatch = rawText.match(/(?:chapter|ch\.?)\s*\d+(?:\.\d+)?/i);
      const chapterNumber = fromHref
        ? Number(fromHref[1])
        : parseChapterNumber(chMatch ? chMatch[0] : rawText);

      if (chapterNumber === null || !Number.isFinite(chapterNumber) || seen.has(chapterNumber)) {
        return;
      }
      const chapterUrl = toAbsUrl(href, SITE_BASE);
      if (!chapterUrl) return;
      seen.add(chapterNumber);
      chapters.push({
        chapterNumber,
        chapterTitle: chMatch ? chMatch[0] : `Chapter ${chapterNumber}`,
        chapterUrl,
      });
    });

    // Deteksi pola URL chapter dari HTML awal
    const sampleChapterUrl = chapters[0]?.chapterUrl || "";
    const comicSlugMatch = seriesUrl.match(/\/manga\/([^/?#]+)/i);
    const comicSlug = comicSlugMatch ? comicSlugMatch[1] : "";

    function buildChapterUrl(chSlug) {
      if (sampleChapterUrl && /chapter[-_/]?\d+(?:\.\d+)?/i.test(sampleChapterUrl)) {
        return sampleChapterUrl.replace(/chapter[-_/]?\d+(?:\.\d+)?/i, chSlug);
      }
      return `${SITE_BASE}/manga/${comicSlug}/${chSlug}/`;
    }

    // Ambil seluruh daftar chapter dari API internal komiku.to (tanpa batas 61)
    if (comicSlug) {
      try {
        const apiUrl = `${SITE_BASE}/api/comics/${encodeURIComponent(comicSlug)}/chapters`;
        const apiRes = await withRetry(() => client.get(apiUrl), 1, 1000);
        const apiChapters = Array.isArray(apiRes.data?.chapters) ? apiRes.data.chapters : [];

        if (apiChapters.length > 0) {
          chapters.length = 0;
          seen.clear();

          for (const ch of apiChapters) {
            const chapterNumber = Number(ch.number);
            if (!Number.isFinite(chapterNumber) || seen.has(chapterNumber)) continue;
            const chSlug = String(ch.slug || `chapter-${ch.number}`).trim();
            const chapterUrl = buildChapterUrl(chSlug);
            seen.add(chapterNumber);
            chapters.push({
              chapterNumber,
              chapterTitle: `Chapter ${chapterNumber}`,
              chapterUrl,
              releasedAt: ch.published_at || null,
            });
          }
        }
      } catch (apiErr) {
        logger.warn(
          "KomikuBulk",
          `API chapters gagal untuk ${comicSlug}, fallback ke HTML (${chapters.length} ch): ${formatHttpError(apiErr)}`
        );
      }
    }

    chapters.sort((a, b) => a.chapterNumber - b.chapterNumber);
    return { title, coverUrl, synopsis, genres, chapters, usedScrapling: false };
  } catch (err) {
    if (shouldFallback(err)) {
      const py = await runScraplingWorker({ source: "komiku", mode: "detail", url: seriesUrl });
      return { ...(py.detail || {}), usedScrapling: true };
    }
    throw err;
  }
}

async function fetchChapterImages(client, chapterUrl) {
  try {
    const res = await withRetry(() => client.get(chapterUrl), 1, 1000);
    const html = typeof res.data === "string" ? res.data : "";
    const $ = cheerio.load(html);
    if (detectCloudflareBlock(html, $("title").text().trim())) {
      const py = await runScraplingWorker({ source: "komiku", mode: "pages", url: chapterUrl });
      return py.images || [];
    }

    const images = [];
    const seenImg = new Set();
    $("img").each((_, el) => {
      const src =
        $(el).attr("data-src") ||
        $(el).attr("data-lazy-src") ||
        $(el).attr("src") ||
        "";
      if (!src || src.includes("data:image")) return;
      // Lewati logo/aset situs dan cover seri
      if (/\/pub\/site\//i.test(src) || /\/cover\//i.test(src)) return;
      // Terima CDN komiku maupun mirror mangaku.top
      const isKomikuPage = /(?:img|image)\.komiku\.to\/pub\//i.test(src);
      const isMangakuPage = /img\.mangaku\.top\//i.test(src);
      if (!isKomikuPage && !isMangakuPage) return;

      const abs = toAbsUrl(src, SITE_BASE);
      if (abs && !seenImg.has(abs)) {
        seenImg.add(abs);
        images.push(abs);
      }
    });
    return images;
  } catch (err) {
    if (shouldFallback(err)) {
      try {
        const py = await runScraplingWorker({ source: "komiku", mode: "pages", url: chapterUrl });
        return py.images || [];
      } catch (pyErr) {
        logger.warn("KomikuBulk", `Scrapling pages gagal ${chapterUrl}: ${pyErr.message}`);
      }
    } else {
      logger.warn("KomikuBulk", `Gagal gambar ${chapterUrl}: ${formatHttpError(err)}`);
    }
    return [];
  }
}

async function main() {
  const client = makeClient();
  const state = loadState();
  const allTitles = loadTitles();

  const targets = allTitles
    .filter((t) => (!ONLY_FILTER ? true : t.toLowerCase().includes(ONLY_FILTER)))
    .filter((t) => (DRY_RUN ? true : !state.done[t]))
    .slice(0, LIMIT_SERIES);

  const saver = pickDbSaver();
  console.log("=== KOMIKU BULK SCRAPER ===");
  console.log(`Mode      : ${DRY_RUN ? "DRY-RUN (tidak menulis ke Firestore)" : "LIVE (tulis ke Firestore)"}`);
  console.log(`Target    : ${targets.length} judul (dari total ${allTitles.length} judul unik)`);
  console.log(`Limit Ch  : TIDAK ADA (ambil semua chapter)`);
  console.log(`DB Saver  : ${saver.name || `TIDAK TERDETEKSI otomatis (export tersedia: ${(saver.exported || []).join(", ")})`}`);
  console.log("");

  if (!DRY_RUN && !saver.fn) {
    console.error("ERROR: Nama fungsi simpan di db.js belum cocok. Sesuaikan fungsi pickDbSaver() di komiku-bulk.js.");
    process.exit(1);
  }

  if (!DRY_RUN && typeof dbModule.initDatabase === "function") {
    await dbModule.initDatabase();
  }

  for (let i = 0; i < targets.length; i++) {
    const queryTitle = targets[i];
    console.log(`[${i + 1}/${targets.length}] Mencari: ${queryTitle}`);

    try {
      const match = await searchKomikuSeries(client, queryTitle);
      if (!match) {
        console.log(`   -> SKIP: judul tidak cocok di hasil pencarian`);
        if (!DRY_RUN && !state.notFound.includes(queryTitle)) {
          state.notFound.push(queryTitle);
          saveState(state);
        }
        continue;
      }

      const detail = await fetchSeriesDetail(client, match.url);

      if (!detail.title || !detail.chapters || detail.chapters.length === 0) {
        console.log(`   -> SKIP: tidak ditemukan / 0 chapter (${match.url})`);
        if (!DRY_RUN && !state.notFound.includes(queryTitle)) {
          state.notFound.push(queryTitle);
          saveState(state);
        }
        continue;
      }

      const chapters = detail.chapters; // SEMUA chapter, tanpa slice!
      const chMin = chapters[0]?.chapterNumber;
      const chMax = chapters[chapters.length - 1]?.chapterNumber;
      console.log(
        `   -> Ketemu: "${detail.title}" | ${chapters.length} chapter (Ch. ${chMin} - ${chMax}) | ${match.url}`
      );

      if (DRY_RUN) {
        if (!SKIP_IMAGES) {
          const sample = chapters[chapters.length - 1];
          const imgs = await fetchChapterImages(client, sample.chapterUrl);
          console.log(`   -> [DRY-RUN] Cek gambar Ch. ${sample.chapterNumber}: ${imgs.length} gambar`);
        }
        continue;
      }

      // LIVE: ambil seluruh chapter & simpan per seri agar aman untuk seri ratusan/ribuan chapter
      const items = [];
      for (let c = 0; c < chapters.length; c++) {
        const ch = chapters[c];
        const images = SKIP_IMAGES ? [] : await fetchChapterImages(client, ch.chapterUrl);
        items.push({
          source: "komiku",
          sourceName: "Komiku",
          slug: slugify(detail.title),
          title: detail.title,
          normalizedTitle: normalizeTitle(detail.title),
          altTitles: [],
          type: "Manga",
          status: "Ongoing",
          genres: detail.genres || [],
          synopsis: detail.synopsis || "",
          cover: detail.coverUrl || "",
          coverUrl: detail.coverUrl || "",
          chapterNumber: ch.chapterNumber,
          chapterTitle: ch.chapterTitle,
          releasedAt: ch.releasedAt || new Date().toISOString(),
          sourceUrl: ch.chapterUrl,
          images,
        });

        if ((c + 1) % 25 === 0 || c === chapters.length - 1) {
          console.log(`      Progres ${detail.title}: ${c + 1}/${chapters.length} chapter`);
        }
        if (DELAY_BETWEEN_CHAPTERS_MS > 0) await sleep(DELAY_BETWEEN_CHAPTERS_MS);
      }

      await saver.fn(items);
      state.done[queryTitle] = {
        matchedTitle: detail.title,
        url: match.url,
        chaptersSaved: items.length,
        savedAt: new Date().toISOString(),
      };
      saveState(state);
      console.log(`   -> TERSIMPAN ke Firestore: ${items.length} chapter\n`);

      if (DELAY_BETWEEN_SERIES_MS > 0) await sleep(DELAY_BETWEEN_SERIES_MS);
    } catch (err) {
      console.log(`   -> ERROR ${queryTitle}: ${formatHttpError(err)}`);
    }
  }

  console.log("=== SELESAI ===");
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});