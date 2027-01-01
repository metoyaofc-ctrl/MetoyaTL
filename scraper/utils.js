import axios from "axios";

export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export const MANGADEX_UA =
  "MetoyaTL-Scraper/1.0 (+https://github.com/metoyaofc-ctrl/MetoyaTL)";

/**
 * Baca konfigurasi proxy opsional dari environment variables.
 * Jika SCRAPER_PROXY_HOST atau SCRAPER_PROXY_PORT kosong, kembalikan `undefined`
 * sehingga properti `proxy` tidak dipasang pada axios.
 */
export function getOptionalProxyConfig() {
  const host = process.env.SCRAPER_PROXY_HOST?.trim();
  const rawPort = process.env.SCRAPER_PROXY_PORT?.trim();
  if (!host || !rawPort) return undefined;

  const port = Number(rawPort);
  if (!Number.isFinite(port) || port <= 0) return undefined;

  const user = process.env.SCRAPER_PROXY_USER?.trim();
  const pass = process.env.SCRAPER_PROXY_PASS?.trim();

  const proxyConfig = { host, port, protocol: "http" };
  if (user && pass) {
    proxyConfig.auth = { username: user, password: pass };
  }
  return proxyConfig;
}

export function applyOptionalProxy(axiosConfig = {}) {
  const proxyConfig = getOptionalProxyConfig();
  if (proxyConfig) {
    return { ...axiosConfig, proxy: proxyConfig };
  }
  const clone = { ...axiosConfig };
  delete clone.proxy;
  return clone;
}

export function createHttpClient({
  baseURL,
  referer,
  userAgent = BROWSER_UA,
  accept = "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
  timeout = 15000,
} = {}) {
  const headers = {
    "User-Agent": userAgent,
    Accept: accept,
    "Accept-Language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
  };
  if (referer) headers.Referer = referer;

  return axios.create(
    applyOptionalProxy({
      baseURL,
      timeout,
      headers,
      maxRedirects: 5,
    })
  );
}

export function slugify(text = "") {
  return String(text)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)+/g, "");
}

/**
 * Normalisasi judul lintas sumber untuk deduplikasi:
 * huruf kecil, hapus diakritik & tanda baca, rapikan spasi ganda.
 */
export function normalizeTitle(text = "") {
  return String(text ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Cek apakah URL cover kosong / data-URI / placeholder.
 */
export function isPlaceholderCover(url = "") {
  const s = String(url ?? "").trim().toLowerCase();
  if (!s) return true;
  return (
    s.startsWith("data:") ||
    s.includes("placeholder.com") ||
    s.includes("via.placeholder") ||
    s.includes("no-image")
  );
}

/**
 * Ekstrak informasi volume dari judul/teks postingan novel.
 * Jika tidak ada keterangan volume, kembalikan grup default Volume 0 ("Tanpa Volume").
 */
export function extractVolumeInfo(text = "") {
  const raw = String(text ?? "").trim();
  if (!raw) return { volumeNumber: 0, volumeTitle: "Tanpa Volume" };

  // Pattern: Volume 1, Vol. 2, Vol 10, V1, V2, V10
  const mLong = raw.match(/\bvol(?:ume)?\.?\s*0*(\d+(?:\.\d+)?)\b/i);
  if (mLong) {
    const num = Number(mLong[1]);
    if (Number.isFinite(num)) {
      return { volumeNumber: num, volumeTitle: `Volume ${num}` };
    }
  }

  const mShort = raw.match(/(?:^|[\s\-–—:(])v0*(\d+)(?=$|[\s\-–—:).,]|\s+(?:ch|chapter|bab|part|bagian))/i);
  if (mShort) {
    const num = Number(mShort[1]);
    if (Number.isFinite(num)) {
      return { volumeNumber: num, volumeTitle: `Volume ${num}` };
    }
  }

  return { volumeNumber: 0, volumeTitle: "Tanpa Volume" };
}

/**
 * Bersihkan judul dasar novel (tanpa suffix volume/chapter/bagian) agar semua volume & chapter
 * dari judul yang sama tergabung dalam 1 dokumen induk di Firestore.
 */
export function stripNovelSuffixes(text = "") {
  let clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return "";

  const patterns = [
    /\s*[\(\[]?\s*(?:vol(?:ume)?\.?\s*\d+(?:\.\d+)?)\s*(?:part|bagian|ch(?:apter)?\.?)?\s*\d*\s*[\)\]]?\s*$/i,
    /\s*[\(\[]?\s*(?:chapter|ch\.?|bab|bagian|part|ep\.?)\s*\d+(?:\.\d+)?\s*[\)\]]?\s*$/i,
    /\s*[\(\[]?\s*v\d+\s*[\)\]]?\s*$/i,
    /\s*[\(\[]?\s*(?:prolog(?:ue)?|epilog(?:ue)?|side\s*story\s*\d*|extra\s*\d*)\s*[\)\]]?\s*$/i,
    /[\s\-–—:|.,;!?]+$/,
  ];

  for (let pass = 0; pass < 4; pass++) {
    const before = clean;
    for (const re of patterns) {
      clean = clean.replace(re, "").trim();
    }
    if (clean === before) break;
  }

  return clean || String(text ?? "").trim();
}

export function normalizeNovelBaseTitle(text = "") {
  return normalizeTitle(stripNovelSuffixes(text));
}

/**
 * Peringatkan secara aman jika user masih mengirim env var / flag limit lama.
 */
export function warnLegacyLimitArgs(logger, argv = process.argv) {
  const legacyFlags = argv.filter((a) => /^--(?:limit|max[-_]?series|max[-_]?chapters)/i.test(a));
  const legacyEnvs = Object.keys(process.env).filter((k) =>
    /^(?:.*_MAX_SERIES|.*_MAX_CHAPTERS|MANGADEX_PAGES_PER_RUN)$/i.test(k)
  );
  if (legacyFlags.length > 0 || legacyEnvs.length > 0) {
    logger?.warn?.(
      "core",
      "Batasan max series/chapter telah dihapus; flag/env limit lama diabaikan agar seluruh data terproses.",
      { legacyFlags, legacyEnvs }
    );
  }
}

export function parseChapterNumber(raw = "") {
  const match = String(raw ?? "").match(/(\d+(?:\.\d+)?)/);
  return match ? Number(match[1]) : null;
}

export function formatHttpError(err) {
  if (!err) return "Unknown error";
  const status = err.response?.status;
  const statusText = err.response?.statusText || "";
  const url =
    err.config?.baseURL && err.config?.url
      ? `${err.config.baseURL}${err.config.url}`
      : err.config?.url || "";
  const code = err.code ? ` code=${err.code}` : "";

  let detail = err.message || String(err);
  const resData = err.response?.data;
  if (resData) {
    if (typeof resData === "object") {
      detail = JSON.stringify(resData).slice(0, 300);
    } else if (typeof resData === "string") {
      detail = resData.replace(/\s+/g, " ").trim().slice(0, 240);
    }
  }

  return `${status ? `HTTP ${status} ${statusText}` : "NETWORK_ERROR"}${code}${
    url ? ` | url=${url}` : ""
  } | detail=${detail}`;
}

export function detectCloudflareBlock(html = "", title = "") {
  const t = title.toLowerCase();
  const h = String(html).toLowerCase();
  return (
    t.includes("just a moment") ||
    t.includes("attention required") ||
    h.includes("cf-browser-verification") ||
    h.includes("challenge-platform")
  );
}

/**
 * Parse header `Retry-After` (detik numerik atau HTTP-date).
 * Fallback 60 detik jika header tidak tersedia atau tidak valid.
 */
export function parseRetryAfterMs(headerValue, fallbackMs = 60000) {
  if (!headerValue) return fallbackMs;
  const asNum = Number(headerValue);
  if (Number.isFinite(asNum) && asNum > 0) {
    return Math.ceil(asNum * 1000);
  }
  const asDate = Date.parse(String(headerValue));
  if (!Number.isNaN(asDate)) {
    const diff = asDate - Date.now();
    return diff > 0 ? diff : fallbackMs;
  }
  return fallbackMs;
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Retry otomatis untuk error sementara (network, 5xx) dan HTTP 429
 * dengan menghormati header `Retry-After` (fallback tunggu 60 detik).
 */
export async function withRetry(fn, retries = 3, delayMs = 1500, onRetry = null) {
  let lastError;
  for (let i = 0; i <= retries; i++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const status = err.response?.status;
      if (status && status >= 400 && status < 500 && status !== 429) {
        throw err;
      }
      if (i < retries) {
        let waitMs = delayMs * (i + 1);
        if (status === 429) {
          const retryAfter =
            err.response?.headers?.["retry-after"] ||
            err.response?.headers?.["Retry-After"];
          waitMs = parseRetryAfterMs(retryAfter, 60000);
        }
        if (typeof onRetry === "function") {
          onRetry(err, waitMs, i + 1);
        }
        await sleep(waitMs);
      }
    }
  }
  throw lastError;
}
