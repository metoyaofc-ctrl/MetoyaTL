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
