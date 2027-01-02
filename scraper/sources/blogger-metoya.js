import * as cheerio from "cheerio";
import { pathToFileURL } from "url";
import {
  createHttpClient,
  formatHttpError,
  isPlaceholderCover,
  normalizeTitle,
  normalizeNovelBaseTitle,
  stripNovelSuffixes,
  extractVolumeInfo,
  parseChapterNumber,
  sleep,
  slugify,
  withRetry,
} from "../utils.js";
import { logger } from "../logger.js";

/**
 * Adapter resmi Feed JSON Blogger untuk Novel & Manga dari Metoya Blog.
 *
 * Fitur:
 * - Seed eksplisit 13 halaman indeks statis (/p/*.html) untuk Novel INA & ENG
 * - Parsing 2 format halaman:
 *   1. Template modern `lnd-*` (12 judul)
 *   2. Template klasik `.novel-post` (Watanare)
 * - Normalisasi label item volume yang konsisten:
 *   - ART / Illustration / Illustrasi -> "Ilustrasi" (INA) / "Illustration" (ENG)
 *   - PROLOGUE / START Prolog / Prologue -> "Prolog" (INA) / "Prologue" (ENG)
 *   - PART N / CH N / CHAPTER N -> "Chapter N" atau "Chapter N - <subjudul>"
 *   - Ending, Epilog/Epilogue, E-Book Bonus, Bonus, Kata Penutup/Afterword -> pertahankan teks asli
 * - 1 dokumen induk per kombinasi (normalizedTitle, language)
 * - Pagination feed post `start-index += entries.length` hingga seluruh postingan terambil
 * - Mengecualikan "Maryoku Kare no Dark Elf" (dipindahkan penuh ke MangaDex)
 */
const DEFAULT_BLOGGER_URL = "https://metoya.blogspot.com";
const BLOGGER_BASE_URL = (process.env.BLOGGER_BASE_URL || DEFAULT_BLOGGER_URL).replace(
  /\/+$/,
  ""
);
const PAGE_SIZE = 150;
const SLEEP_MS = 200;

const EXCLUDED_NORMALIZED_TITLES = new Set(["maryoku kare no dark elf"]);

export const BLOGGER_NOVEL_SEEDS = [
  {
    title: "Majo to Ryouken",
    language: "INA",
    url: "https://metoya.blogspot.com/p/majo-to-ryouken.html",
  },
  {
    title: "Futsutsuka na Akujo dewa Gozaimasu ga: Suuguu Chouso Torikae Den",
    language: "INA",
    url: "https://metoya.blogspot.com/p/futsutsuka.html",
  },
  {
    title: "Akuma Koujo",
    language: "INA",
    url: "https://metoya.blogspot.com/p/akuma-koujo.html",
  },
  {
    title: "Tensei Oujo to Tensai Reijo no Mahou Kakumei",
    language: "INA",
    url: "https://metoya.blogspot.com/p/tensei-oujo-to-tensai-reijou-no-mahou.html",
  },
  {
    title: "Ore no Kaasan wa Saikyou no Mahou Shoujo desu",
    language: "INA",
    url: "https://metoya.blogspot.com/p/my-mom-is-strongest-magical-girl.html",
  },
  {
    title: "Adachi to Shimamura (Indonesian Ver.)",
    language: "INA",
    url: "https://metoya.blogspot.com/p/adashima.html",
  },
  {
    title: "Adachi to Shimamura (English Ver.)",
    language: "ENG",
    url: "https://metoya.blogspot.com/p/adashima-en.html",
  },
  {
    title:
      "Toshiue Osananajimi to Saikai Shitara, Shimai de Ore no Toriai ga Hajimatta Docchi ga Iika, Tameshite Miru?",
    language: "INA",
    url: "https://metoya.blogspot.com/p/toshiue-osananajimi-to-saikai-shitara.html",
  },
  {
    title: "TS Tensei Bisyojo Netora Reiko wa Netoraretai",
    language: "INA",
    url: "https://metoya.blogspot.com/p/ts-tensei-bisyojo-netora-reiko-wa.html",
  },
  {
    title: "Shibou Yuugi de Meshi wo Kuu. (Indonesian Ver.)",
    language: "INA",
    url: "https://metoya.blogspot.com/p/shibouyugi.html",
  },
  {
    title: "Shibou Yuugi de Meshi wo Kuu. (English Ver.)",
    language: "ENG",
    url: "https://metoya.blogspot.com/p/shiboyugi-english.html",
  },
  {
    title: "Watashi ga Koibito ni Nareru Wakenaijan, Muri Muri! (※Muri Janakatta!?)",
    language: "INA",
    url: "https://metoya.blogspot.com/p/light-novel-watashi-ga-koibito-ni.html",
  },
  {
    title: "Chou Kaguya Hime (English Ver.)",
    language: "ENG",
    url: "https://metoya.blogspot.com/p/chou-kaguya-hime.html",
  },
];

function stripVersionSuffix(title = "") {
  return String(title)
    .replace(/\s*\(\s*(?:Indonesian|English)\s*Ver\.?\s*\)\s*/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function makeNovelSeriesKey(title = "", language = "INA") {
  const baseNorm = normalizeNovelBaseTitle(stripVersionSuffix(title));
  const lang = String(language || "INA").toUpperCase() === "ENG" ? "ENG" : "INA";
  return `${baseNorm}::${lang}`;
}

function extractAllValidImages(html = "") {
  if (!html) return [];
  const $ = cheerio.load(html);
  const images = [];
  $("img").each((_, el) => {
    const src = ($(el).attr("src") || $(el).attr("data-src") || "").trim();
    if (!src) return;
    if (isPlaceholderCover(src)) return;
    if (!images.includes(src)) images.push(src);
  });
  return images;
}

function sanitizePostHtml(html = "") {
  const $ = cheerio.load(html || "", null, false);
  $("script, style, iframe, object, embed, form, input, button").remove();
  $("*").each((_, el) => {
    const attribs = el.attribs || {};
    for (const key of Object.keys(attribs)) {
      if (key.toLowerCase().startsWith("on")) {
        $(el).removeAttr(key);
      }
    }
  });
  return $.html().trim();
}

function extractParagraphsFromHtml(html = "") {
  const $ = cheerio.load(html || "", null, false);
  const paragraphs = [];
  $("p, div").each((_, el) => {
    if ($(el).children("p, div").length > 0) return;
    const text = $(el).text().replace(/\s+/g, " ").trim();
    if (text.length > 0) paragraphs.push(text);
  });
  if (paragraphs.length === 0) {
    return $.text()
      .split(/\n+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return paragraphs;
}

function inferTypeAndLanguage(labels = [], images = [], plainTextLength = 0) {
  const lower = labels.map((l) => String(l).trim().toLowerCase());

  let language = "INA";
  if (lower.some((l) => /\beng\b|english|inggris/.test(l))) {
    language = "ENG";
  } else if (lower.some((l) => /\bina\b|\bid\b|indonesia/.test(l))) {
    language = "INA";
  }

  let type = null;
  if (lower.some((l) => /manga|komik|manhwa|manhua/.test(l))) {
    type = "Manga";
  } else if (lower.some((l) => /\bln\b|\bwn\b|novel|light\s*novel|web\s*novel/.test(l))) {
    type = "Novel";
  }

  if (!type) {
    if (images.length >= 3 && plainTextLength < 1200) {
      type = "Manga";
    } else {
      type = "Novel";
    }
  }

  return { type, language };
}

/**
 * Normalisasi label item di dalam volume novel sesuai aturan:
 * - Ilustrasi: "Ilustrasi" (INA) / "Illustration" (ENG)
 * - Prolog: "Prolog" (INA) / "Prologue" (ENG)
 * - Chapter bernomor (PART/CH/CHAPTER N): "Chapter N" atau "Chapter N - <subjudul>"
 * - Bagian khusus lainnya (Ending, Epilog/Epilogue, E-Book Bonus, Bonus, Kata Penutup/Afterword, dll.): pertahankan teks asli
 */
export function normalizeNovelItemLabel(rawType = "", rawName = "", language = "INA") {
  const lang = String(language || "INA").toUpperCase() === "ENG" ? "ENG" : "INA";
  const type = String(rawType || "").replace(/\s+/g, " ").trim();
  const name = String(rawName || "").replace(/\s+/g, " ").trim();
  const combined = `${type} ${name}`.replace(/\s+/g, " ").trim();

  // 1. Ilustrasi (ART / Illustration / Illustrasi / Ilustrasi)
  const isIllustType = /^(?:art|illust(?:ration|rasi)?|ilustrasi)$/i.test(type);
  const isIllustName = /^(?:art|illust(?:ration|rasi)?|ilustrasi)$/i.test(name);
  if (isIllustType || isIllustName) {
    return lang === "ENG" ? "Illustration" : "Ilustrasi";
  }

  // 2. Prolog (PROLOGUE / START Prolog / Prologue / Prolog)
  const isPrologName = /^(?:start\s+)?prolog(?:ue)?$/i.test(name);
  const isPrologType = /^(?:prolog(?:ue)?)$/i.test(type);
  if (
    isPrologName ||
    /^start\s+prolog(?:ue)?$/i.test(combined) ||
    (isPrologType && (!name || /^(?:chapter\s*0|prolog(?:ue)?)$/i.test(name)))
  ) {
    return lang === "ENG" ? "Prologue" : "Prolog";
  }

  // 3. Chapter bernomor dari field `name` (mis. "Chapter 1", "Chapter 1: Judul", "PART 2", "CH 3 - Subjudul")
  const nameChapMatch = name.match(
    /^(?:chapter|ch\.?|part)\s*0*(\d+(?:\.\d+)?)\b\s*[:\-–—]?\s*(.*)$/i
  );
  if (nameChapMatch) {
    const num = nameChapMatch[1];
    const sub = (nameChapMatch[2] || "").replace(/^[:\-–—\s]+/, "").trim();
    return sub ? `Chapter ${num} - ${sub}` : `Chapter ${num}`;
  }

  // 4. Chapter bernomor dari field `type` (mis. type="CH 1" / "PART 1" / "CHAPTER 1", name="Judul Chapter")
  const typeChapMatch = type.match(/^(?:chapter|ch\.?|part)\s*0*(\d+(?:\.\d+)?)\b$/i);
  if (typeChapMatch) {
    const num = typeChapMatch[1];
    // Hindari duplikasi jika name persis "Chapter N"
    if (!name || new RegExp(`^chapter\\s*0*${num}$`, "i").test(name)) {
      return `Chapter ${num}`;
    }
    return `Chapter ${num} - ${name}`;
  }

  // 5. Bagian khusus lainnya: pertahankan teks asli sebagaimana tertulis di sumber
  return name || type;
}

/**
 * Ekstrak nomor & judul volume dari header halaman indeks (mendukung desimal seperti "Vol 8.5: Kisah Rahasia Istana").
 */
export function parseNovelIndexVolumeHeader(rawTitle = "") {
  const title = String(rawTitle || "").replace(/\s+/g, " ").trim();
  if (!title) return { volumeNumber: 0, volumeTitle: "Tanpa Volume", order: 0 };

  if (/^oneshot$/i.test(title)) {
    return { volumeNumber: 1, volumeTitle: title, order: 1 };
  }

  const m = title.match(/\bvol(?:ume)?\.?\s*0*(\d+(?:\.\d+)?)\b/i);
  if (m) {
    const num = Number(m[1]);
    if (Number.isFinite(num)) {
      return { volumeNumber: num, volumeTitle: title, order: num };
    }
  }

  return { volumeNumber: 0, volumeTitle: title, order: 0 };
}

function normalizeStatus(raw = "") {
  const s = String(raw || "").trim().toLowerCase();
  if (s.includes("complet") || s.includes("tamat") || s.includes("end")) return "Completed";
  if (s.includes("hiatus")) return "Hiatus";
  return "Ongoing";
}

function buildSeedChapterNumber(volNumber, itemIndex) {
  const safeVol = Number.isFinite(Number(volNumber)) && Number(volNumber) > 0 ? Number(volNumber) : 0;
  // Encoding numerik stabil agar unik lintas volume & tetap urut di dalam volume
  // Contoh: Vol 8 item 1 -> 8.001, Vol 8.5 item 1 -> 8.501, Vol 9 item 1 -> 9.001
  const volPart = Math.round(safeVol * 1000) / 1000;
  const idxOffset = (itemIndex + 1) * 0.001;
  return Number((volPart + idxOffset).toFixed(4));
}

function isRealContentUrl(url = "") {
  const s = String(url || "").trim();
  return /^https?:\/\//i.test(s);
}

/**
 * Parser untuk template modern `lnd-*` (12 dari 13 halaman indeks novel Blogger).
 */
export function parseLndPageHtml(html = "", seed) {
  const $ = cheerio.load(html || "");

  // Cover asli (jangan pernah mengambil alt text sebagai judul!)
  let cover =
    $(".lnd-cover-wrap img").first().attr("src") ||
    $(".lnd-tilt-inner img").first().attr("src") ||
    "";
  cover = cover.trim();
  if (isPlaceholderCover(cover)) {
    cover = "";
    $("img").each((_, el) => {
      if (cover) return;
      const src = ($(el).attr("src") || "").trim();
      if (
        src &&
        !isPlaceholderCover(src) &&
        !src.includes("favion") &&
        !src.includes("favicon") &&
        !src.includes("/s200/")
      ) {
        cover = src;
      }
    });
  }

  const status = normalizeStatus($(".lnd-badge-status").first().text());

  const genres = $(".lnd-genre-tag")
    .map((_, el) => $(el).text().replace(/\s+/g, " ").trim())
    .get()
    .filter(Boolean);

  const altTitles = Array.from(
    new Set(
      [
        $(".lnd-subtitle").first().text().replace(/\s+/g, " ").trim(),
        $(".lnd-jp-title").first().text().replace(/\s+/g, " ").trim(),
        stripVersionSuffix(seed.title) !== seed.title ? stripVersionSuffix(seed.title) : "",
      ].filter((t) => t && t !== seed.title)
    )
  );

  let author = "Unknown";
  let artist = "";
  let sourceLabel = "Metoya Blog";
  let translator = "Metoya Group";

  $(".lnd-meta-box").each((_, el) => {
    const label = $(el).find(".lnd-meta-label").text().replace(/\s+/g, " ").trim().toLowerCase();
    const val = $(el)
      .find(".lnd-meta-value")
      .text()
      .replace(/\s+/g, " ")
      .trim();
    if (!val) return;
    if (label.includes("author") || label.includes("penulis")) author = val;
    else if (label.includes("illustrator") || label.includes("artist") || label.includes("ilustrator"))
      artist = val;
    else if (label.includes("source") || label.includes("sumber")) sourceLabel = val;
    else if (label.includes("translator") || label.includes("penerjemah")) translator = val;
  });

  const synopsisParts = [];
  $("#lnd-synopsis p, #lnd-synopsis .lnd-quote-secondary, #lnd-synopsis .lnd-quote-custom").each(
    (_, el) => {
      const t = $(el).text().replace(/\s+/g, " ").trim();
      if (t) synopsisParts.push(t);
    }
  );
  const synopsis =
    synopsisParts.join("\n\n") ||
    `${seed.title} — terjemahan ${seed.language === "ENG" ? "Bahasa Inggris" : "Bahasa Indonesia"} di MetoyaTL.`;

  const volumes = [];
  let currentVol = null;

  $("#lnd-chapters")
    .children()
    .each((_, el) => {
      const $el = $(el);
      if ($el.hasClass("lnd-vol-divider")) {
        const rawVolTitle = $el.find(".lnd-vol-title").text().replace(/\s+/g, " ").trim();
        const vInfo = parseNovelIndexVolumeHeader(rawVolTitle);
        currentVol = {
          number: vInfo.volumeNumber,
          title: vInfo.volumeTitle,
          order: vInfo.order,
          chapters: [],
        };
        volumes.push(currentVol);
        return;
      }

      if ($el.hasClass("lnd-chapter-grid")) {
        if (!currentVol) {
          currentVol = { number: 0, title: "Tanpa Volume", order: 0, chapters: [] };
          volumes.push(currentVol);
        }
        $el.find("a.lnd-chap-card").each((__, card) => {
          const $card = $(card);
          const href = ($card.attr("href") || "").trim();
          const rawType = $card.find(".lnd-chap-type").text().replace(/\s+/g, " ").trim();
          const rawName = $card.find(".lnd-chap-name").text().replace(/\s+/g, " ").trim();
          const label = normalizeNovelItemLabel(rawType, rawName, seed.language);
          if (!label) return;

          const itemIdx = currentVol.chapters.length;
          const syntheticNum = buildSeedChapterNumber(currentVol.number, itemIdx);
          currentVol.chapters.push({
            id: `blogger__v${String(currentVol.number).replace(/\./g, "_")}_${itemIdx + 1}`,
            number: syntheticNum,
            title: label,
            rawType,
            rawName,
            slug: slugify(`${seed.title}-v${currentVol.number}-${label}`).slice(0, 120),
            source: "blogger",
            sourceName: "Metoya Blog",
            sourceUrl: isRealContentUrl(href) ? href : "",
            order: itemIdx + 1,
            releasedAt: new Date().toISOString(),
            volumeNumber: currentVol.number,
            volumeTitle: currentVol.title,
          });
        });
      }
    });

  volumes.sort((a, b) => a.order - b.order);

  return {
    title: seed.title,
    language: seed.language,
    cover,
    status,
    genres,
    altTitles,
    author,
    artist,
    sourceLabel,
    translator,
    synopsis,
    volumes,
    sourceUrl: seed.url,
  };
}

/**
 * Parser untuk template klasik Blogger `.novel-post` (mis. Watanare).
 */
export function parseClassicNovelPostHtml(html = "", seed) {
  const $ = cheerio.load(html || "");

  // Ambil cover volume pertama (abaikan banner siteheader)
  let cover = "";
  $("h4").each((_, el) => {
    if (cover) return;
    const hText = $(el).text().trim();
    if (!/volume\s*\d+/i.test(hText)) return;
    const parent = $(el).parent();
    parent.find("a, img").each((__, node) => {
      if (cover) return;
      const href = $(node).attr("href") || "";
      const src = $(node).attr("src") || "";
      const candidate = /\.(jpe?g|png|webp)(\?|$)/i.test(href) ? href : src;
      if (candidate && !candidate.includes("siteheader") && !isPlaceholderCover(candidate)) {
        cover = candidate.trim();
      }
    });
  });
  if (!cover) {
    $("img").each((_, el) => {
      if (cover) return;
      const src = ($(el).attr("src") || "").trim();
      if (src && !src.includes("siteheader") && !isPlaceholderCover(src)) {
        cover = src;
      }
    });
  }

  let genres = [];
  let author = "Unknown";
  let artist = "";
  let sourceLabel = "Metoya Blog";
  const altTitles = [];
  const synopsisParts = [];

  $("p").each((_, el) => {
    const text = $(el).text().replace(/\s+/g, " ").trim();
    if (/^genre\s*:/i.test(text)) {
      genres = text
        .replace(/^genre\s*:/i, "")
        .split(/[,/]+/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
  });

  $("div").each((_, el) => {
    if ($(el).children("div").length > 2) return;
    const strongText = $(el).find("strong").first().text().replace(/\s+/g, " ").trim().toLowerCase();
    const lines = $(el)
      .find("p")
      .map((__, p) => $(p).text().replace(/\s+/g, " ").trim())
      .get()
      .filter(Boolean);

    if (strongText.includes("story and art")) {
      for (const l of lines) {
        const cleaned = l.replace(/^[•\-*]\s*/, "").trim();
        if (/\(story\)/i.test(cleaned)) author = cleaned.replace(/\(story\)/i, "").trim();
        else if (/\(art\)/i.test(cleaned)) artist = cleaned.replace(/\(art\)/i, "").trim();
      }
    } else if (strongText.includes("judul alternatif")) {
      for (const l of lines) {
        if (/^judul alternatif/i.test(l)) continue;
        const cleaned = l.replace(/^[•\-*]\s*/, "").trim();
        if (cleaned && cleaned !== seed.title && !altTitles.includes(cleaned)) {
          altTitles.push(cleaned);
        }
      }
    } else if (strongText.includes("sumber")) {
      const sLines = lines.filter((l) => !/^sumber/i.test(l)).map((l) => l.replace(/^[•\-*]\s*/, "").trim());
      if (sLines.length > 0) sourceLabel = sLines.join("; ");
    } else if (strongText === "sinopsis:" && synopsisParts.length === 0) {
      for (const l of lines) {
        if (/^sinopsis:?$/i.test(l)) continue;
        if (/^belum ada sinopsis/i.test(l)) continue;
        synopsisParts.push(l);
      }
    }
  });

  const baseAlt = stripVersionSuffix(seed.title);
  if (baseAlt && baseAlt !== seed.title && !altTitles.includes(baseAlt)) {
    altTitles.push(baseAlt);
  }

  const volumes = [];
  $("h4").each((_, el) => {
    const rawVolTitle = $(el).text().replace(/\s+/g, " ").trim();
    if (!/\bvol(?:ume)?\.?\s*\d+/i.test(rawVolTitle)) return;
    const vInfo = parseNovelIndexVolumeHeader(rawVolTitle);
    const volGroup = {
      number: vInfo.volumeNumber,
      title: vInfo.volumeTitle,
      order: vInfo.order,
      chapters: [],
    };

    const $ul = $(el).parent().find("ul").first();
    $ul.find("li a").each((__, a) => {
      const href = ($(a).attr("href") || "").trim();
      const rawName = $(a).text().replace(/\s+/g, " ").trim();
      if (!rawName) return;
      const label = normalizeNovelItemLabel("", rawName, seed.language);
      const itemIdx = volGroup.chapters.length;
      volGroup.chapters.push({
        id: `blogger__v${String(volGroup.number).replace(/\./g, "_")}_${itemIdx + 1}`,
        number: buildSeedChapterNumber(volGroup.number, itemIdx),
        title: label,
        rawType: "",
        rawName,
        slug: slugify(`${seed.title}-v${volGroup.number}-${label}`).slice(0, 120),
        source: "blogger",
        sourceName: "Metoya Blog",
        sourceUrl: isRealContentUrl(href) ? href : "",
        order: itemIdx + 1,
        releasedAt: new Date().toISOString(),
        volumeNumber: volGroup.number,
        volumeTitle: volGroup.title,
      });
    });

    volumes.push(volGroup);
  });

  volumes.sort((a, b) => a.order - b.order);

  return {
    title: seed.title,
    language: seed.language,
    cover,
    status: "Ongoing",
    genres,
    altTitles,
    author,
    artist,
    sourceLabel,
    translator: "Metoya Group",
    synopsis:
      synopsisParts.join("\n\n") ||
      `${seed.title} — terjemahan ${seed.language === "ENG" ? "Bahasa Inggris" : "Bahasa Indonesia"} di MetoyaTL.`,
    volumes,
    sourceUrl: seed.url,
  };
}

function parseNovelSeedPage(html = "", seed) {
  if (html.includes("lnd-chapters") || html.includes("lnd-hero")) {
    return parseLndPageHtml(html, seed);
  }
  return parseClassicNovelPostHtml(html, seed);
}

/**
 * Ambil seluruh 13 halaman indeks statis (/p/*.html) via Blogger Pages Feed,
 * dengan fallback direct HTML fetch jika ada URL yang tidak muncul di feed.
 */
export async function fetchBloggerNovelSeeds(clientOverride = null) {
  const client =
    clientOverride ||
    createHttpClient({
      baseURL: BLOGGER_BASE_URL,
      accept: "application/json,text/html;q=0.9,*/*;q=0.8",
      timeout: 25000,
    });

  const pagesByUrl = new Map();
  try {
    const res = await withRetry(
      () => client.get("/feeds/pages/default?alt=json&max-results=100"),
      2,
      1500
    );
    const entries = Array.isArray(res.data?.feed?.entry) ? res.data.feed.entry : [];
    for (const entry of entries) {
      const link = Array.isArray(entry.link)
        ? entry.link.find((l) => l.rel === "alternate")?.href || ""
        : "";
      if (link) {
        pagesByUrl.set(link.replace(/^http:\/\//i, "https://").replace(/\?.*$/, ""), entry);
      }
    }
    logger.info("Blogger Seeds", `Blogger pages feed mengembalikan ${entries.length} halaman.`);
  } catch (err) {
    logger.warn("Blogger Seeds", `Pages feed gagal, akan fallback fetch HTML langsung: ${formatHttpError(err)}`);
  }

  const parsedSeeds = [];

  for (const seed of BLOGGER_NOVEL_SEEDS) {
    const cleanUrl = seed.url.replace(/^http:\/\//i, "https://").replace(/\?.*$/, "");
    let html = pagesByUrl.get(cleanUrl)?.content?.$t || "";
    let updatedAt =
      pagesByUrl.get(cleanUrl)?.updated?.$t ||
      pagesByUrl.get(cleanUrl)?.published?.$t ||
      new Date().toISOString();

    if (!html) {
      try {
        const pageRes = await withRetry(
          () => client.get(seed.url, { headers: { Accept: "text/html" } }),
          2,
          1500
        );
        html = typeof pageRes.data === "string" ? pageRes.data : "";
        await sleep(SLEEP_MS);
      } catch (err) {
        logger.warn("Blogger Seeds", `Gagal fetch fallback ${seed.url}: ${formatHttpError(err)}`);
        continue;
      }
    }

    const parsed = parseNovelSeedPage(html, seed);
    const baseNorm = normalizeNovelBaseTitle(stripVersionSuffix(seed.title));
    const seedSlug = slugify(seed.title);

    parsedSeeds.push({
      isSeedIndex: true,
      source: "blogger",
      sourceName: "Metoya Blog",
      slug: seedSlug,
      title: seed.title,
      normalizedTitle: baseNorm,
      seriesKey: makeNovelSeriesKey(seed.title, seed.language),
      altTitles: parsed.altTitles,
      type: "Novel",
      language: seed.language,
      status: parsed.status,
      author: parsed.author,
      artist: parsed.artist,
      translator: parsed.translator,
      sourceLabel: parsed.sourceLabel,
      genres: parsed.genres,
      synopsis: parsed.synopsis,
      cover: parsed.cover,
      coverUrl: parsed.cover,
      volumes: parsed.volumes,
      updatedAt,
      releasedAt: updatedAt,
      sourceUrl: seed.url,
      forceMetadataSync: true,
    });
  }

  logger.info("Blogger Seeds", `Berhasil mem-parse ${parsedSeeds.length}/${BLOGGER_NOVEL_SEEDS.length} halaman induk novel.`);
  return parsedSeeds;
}

/**
 * Regex deteksi chapter fleksibel untuk feed post Blogger.
 */
export function parseBloggerSeriesAndChapter(postTitle = "") {
  const raw = String(postTitle).trim();
  if (!raw) return null;

  const volPart = raw.match(
    /^(.*?)\s+vol(?:ume)?\.?\s*0*(\d+(?:\.\d+)?)\s*(?:part|bagian|ch\.?|chapter)\s*0*(\d+(?:\.\d+)?)\b(.*)$/i
  );
  if (volPart) {
    const seriesTitle = volPart[1].replace(/[-:–—|]+$/, "").trim();
    const vol = Number(volPart[2]);
    const part = Number(volPart[3]);
    if (seriesTitle && Number.isFinite(vol) && Number.isFinite(part)) {
      const suffix = (volPart[4] || "").replace(/^[-:–—|\s]+/, "").trim();
      return {
        seriesTitle,
        chapterNumber: Number(`${vol}.${String(part).padStart(2, "0")}`),
        chapterTitle: suffix ? `Chapter ${part} - ${suffix}` : `Chapter ${part}`,
      };
    }
  }

  const std = raw.match(/^(.*?)\s+(?:chapter|ch\.?|bab|ep\.?)\s*0*(\d+(?:\.\d+)?)\b(.*)$/i);
  if (std) {
    const seriesTitle = std[1].replace(/[-:–—|]+$/, "").trim();
    const chapterNumber = parseChapterNumber(std[2]);
    const suffix = (std[3] || "").replace(/^[-:–—|\s]+/, "").trim();
    if (seriesTitle && chapterNumber !== null) {
      return {
        seriesTitle,
        chapterNumber,
        chapterTitle: suffix ? `Chapter ${chapterNumber} - ${suffix}` : `Chapter ${chapterNumber}`,
      };
    }
  }

  const prolog = raw.match(/^(.*?)\s+(prolog(?:ue)?)\b(.*)$/i);
  if (prolog) {
    const seriesTitle = prolog[1].replace(/[-:–—|]+$/, "").trim();
    const suffix = (prolog[3] || "").replace(/^[-:–—|\s]+/, "").trim();
    if (seriesTitle) {
      return {
        seriesTitle,
        chapterNumber: 0,
        chapterTitle: suffix ? `Prolog — ${suffix}` : "Prolog",
      };
    }
  }

  const epilog = raw.match(/^(.*?)\s+(epilog(?:ue)?)\b(.*)$/i);
  if (epilog) {
    const seriesTitle = epilog[1].replace(/[-:–—|]+$/, "").trim();
    const suffix = (epilog[3] || "").replace(/^[-:–—|\s]+/, "").trim();
    if (seriesTitle) {
      return {
        seriesTitle,
        chapterNumber: 9999,
        chapterTitle: suffix ? `Epilog — ${suffix}` : "Epilog",
      };
    }
  }

  const side = raw.match(/^(.*?)\s+(side\s*story|extra|special)\s*(?:0*(\d+(?:\.\d+)?))?\b(.*)$/i);
  if (side) {
    const seriesTitle = side[1].replace(/[-:–—|]+$/, "").trim();
    const num = side[3] ? Number(side[3]) : 1;
    const label = side[2].replace(/\s+/g, " ").trim();
    const suffix = (side[4] || "").replace(/^[-:–—|\s]+/, "").trim();
    if (seriesTitle) {
      return {
        seriesTitle,
        chapterNumber: 9000 + num,
        chapterTitle: suffix ? `${label} ${num} — ${suffix}` : `${label} ${num}`,
      };
    }
  }

  return null;
}

export async function fetchBloggerMetoyaLatest() {
  const client = createHttpClient({
    baseURL: BLOGGER_BASE_URL,
    accept: "application/json",
    timeout: 20000,
  });

  // 1. Seed 13 halaman induk novel (/p/*.html) terlebih dahulu
  const seedRecords = await fetchBloggerNovelSeeds(client);
  const seedByKey = new Map();
  for (const s of seedRecords) {
    seedByKey.set(s.seriesKey, s);
  }

  // 2. Ambil seluruh feed post Blogger (pagination start-index hingga selesai)
  const allEntries = [];
  let startIndex = 1;
  let totalResults = 0;

  while (true) {
    const feedPath = `/feeds/posts/default?alt=json&max-results=${PAGE_SIZE}&start-index=${startIndex}`;
    let res;
    try {
      res = await withRetry(() => client.get(feedPath), 2, 1500);
    } catch (err) {
      logger.warn(
        "Blogger Metoya",
        `Gagal mengambil feed start-index=${startIndex}: ${formatHttpError(err)}`
      );
      break;
    }

    const feed = res.data?.feed || {};
    const entries = Array.isArray(feed.entry) ? feed.entry : [];
    const parsedTotal = Number(feed.openSearch$totalResults?.$t ?? 0);
    if (parsedTotal > 0) totalResults = parsedTotal;

    if (entries.length === 0) break;
    allEntries.push(...entries);

    logger.info(
      "Blogger Metoya",
      `HTTP ${res.status} — diterima ${entries.length} post (start-index=${startIndex}, total=${totalResults}).`
    );

    startIndex += entries.length;
    if (totalResults > 0 && startIndex > totalResults) break;
    await sleep(SLEEP_MS);
  }

  const results = [...seedRecords];
  let skippedNonChapter = 0;
  let skippedExcluded = 0;
  let mangaCount = 0;
  let novelCount = 0;

  for (const entry of allEntries) {
    const postTitle = entry.title?.$t || "";
    const normPostTitle = normalizeTitle(postTitle);

    if (normPostTitle.includes("maryoku kare no dark elf")) {
      skippedExcluded++;
      continue;
    }

    const parsed = parseBloggerSeriesAndChapter(postTitle);
    if (!parsed) {
      skippedNonChapter++;
      continue;
    }

    const normSeries = normalizeTitle(parsed.seriesTitle);
    if (
      EXCLUDED_NORMALIZED_TITLES.has(normSeries) ||
      normSeries.includes("maryoku kare no dark elf")
    ) {
      skippedExcluded++;
      continue;
    }

    const labels = Array.isArray(entry.category)
      ? entry.category.map((c) => c.term).filter(Boolean)
      : [];

    const rawHtml = entry.content?.$t || entry.summary?.$t || "";
    const validImages = extractAllValidImages(rawHtml);
    const coverUrl = validImages[0] || "";
    const cleanHtml = sanitizePostHtml(rawHtml);
    const paragraphs = extractParagraphsFromHtml(cleanHtml);
    const plainTextLength = paragraphs.join(" ").length;

    const { type, language } = inferTypeAndLanguage(labels, validImages, plainTextLength);
    if (type === "Manga") mangaCount++;
    else novelCount++;

    const volInfo =
      type === "Novel"
        ? extractVolumeInfo(`${postTitle} ${parsed.seriesTitle}`)
        : { volumeNumber: 0, volumeTitle: "Tanpa Volume" };
    const canonicalTitleBase =
      type === "Novel" ? stripNovelSuffixes(stripVersionSuffix(parsed.seriesTitle)) : parsed.seriesTitle;
    const canonicalNorm =
      type === "Novel" ? normalizeNovelBaseTitle(canonicalTitleBase) : normSeries;

    const matchedSeed =
      type === "Novel" ? seedByKey.get(`${canonicalNorm}::${language}`) : undefined;

    const finalTitle = matchedSeed ? matchedSeed.title : canonicalTitleBase;
    const finalSlug = matchedSeed ? matchedSeed.slug : slugify(canonicalTitleBase);
    const finalCover = matchedSeed?.cover || coverUrl;
    const normalizedChapterTitle =
      type === "Novel"
        ? normalizeNovelItemLabel("", parsed.chapterTitle, language)
        : parsed.chapterTitle;

    const publishedAt = entry.published?.$t || entry.updated?.$t || new Date().toISOString();
    const alternateLink = Array.isArray(entry.link)
      ? entry.link.find((l) => l.rel === "alternate")?.href || ""
      : "";

    results.push({
      source: "blogger",
      sourceName: "Metoya Blog",
      slug: finalSlug,
      title: finalTitle,
      normalizedTitle: canonicalNorm,
      altTitles: finalTitle !== parsed.seriesTitle ? [parsed.seriesTitle] : [],
      type,
      language,
      forceMetadataSync: true,
      status: matchedSeed?.status || "Ongoing",
      author: matchedSeed?.author || entry.author?.[0]?.name?.$t || "MetoyaTL",
      genres:
        matchedSeed?.genres?.length > 0
          ? matchedSeed.genres
          : labels
              .filter((l) => !/^(list\s+ln\/wn|manga|komik|novel)\s*(ina|eng)?$/i.test(l.trim()))
              .slice(0, 6),
      synopsis:
        matchedSeed?.synopsis ||
        (type === "Novel"
          ? `${finalTitle} — terjemahan ${language === "ENG" ? "Bahasa Inggris" : "Bahasa Indonesia"} di MetoyaTL.`
          : `${finalTitle} — komik terjemahan ${language === "ENG" ? "Bahasa Inggris" : "Bahasa Indonesia"} di MetoyaTL.`),
      cover: finalCover,
      coverUrl: finalCover,
      volumeNumber: volInfo.volumeNumber,
      volumeTitle: volInfo.volumeTitle,
      chapterNumber: parsed.chapterNumber,
      chapterTitle: normalizedChapterTitle,
      releasedAt: publishedAt,
      sourceUrl: alternateLink || BLOGGER_BASE_URL,
      content: type === "Novel" ? paragraphs : undefined,
      contentHtml: type === "Novel" ? cleanHtml : undefined,
      images: type === "Manga" && validImages.length > 0 ? validImages : undefined,
    });
  }

  logger.info("Blogger Metoya", "Ringkasan parse feed Blogger + seed indeks.", {
    seedPagesParsed: seedRecords.length,
    totalPostsFetched: allEntries.length,
    totalReportedByFeed: totalResults,
    chaptersMatched: results.length - seedRecords.length,
    mangaChapters: mangaCount,
    novelChapters: novelCount,
    skippedExcluded,
    skippedNonChapter,
  });

  return results;
}

// Eksekusi CLI langsung: `node sources/blogger-metoya.js --dry-run`
const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  const seeds = await fetchBloggerNovelSeeds();
  console.log(`\n=== DRY-RUN BLOGGER NOVEL SEEDS (${seeds.length}/${BLOGGER_NOVEL_SEEDS.length}) ===`);
  for (let i = 0; i < seeds.length; i++) {
    const s = seeds[i];
    const volSummary = s.volumes.map((v) => `${v.title} (order=${v.order}, ${v.chapters.length} items)`);
    const sampleLabels = s.volumes
      .flatMap((v) => v.chapters.slice(0, 4).map((c) => c.title))
      .slice(0, 8);
    console.log(`\n[${i + 1}] ${s.title} [${s.language}]`);
    console.log(`    slug    : ${s.slug}`);
    console.log(`    cover   : ${s.cover || "(kosong)"}`);
    console.log(`    status  : ${s.status} | genres: ${s.genres.join(", ") || "-"}`);
    console.log(`    author  : ${s.author} | artist: ${s.artist || "-"}`);
    console.log(`    source  : ${s.sourceLabel} | translator: ${s.translator}`);
    console.log(`    volumes : ${volSummary.join(" -> ")}`);
    console.log(`    sample  : ${sampleLabels.join(" | ")}`);
  }
}
