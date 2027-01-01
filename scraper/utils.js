import axios from "axios";

export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export const MANGADEX_UA =
  "MetoyaTL-Scraper/1.0 (+https://github.com/metoyaofc-ctrl/MetoyaTL)";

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

  return axios.create({
    baseURL,
    timeout,
    headers,
    maxRedirects: 5,
  });
}

export function slugify(text = "") {
  return String(text)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)+/g, "");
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

export async function withRetry(fn, retries = 2, delayMs = 1500) {
  let lastError;
  for (let i = 0; i <= retries; i++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const status = err.response?.status;
      // Jangan retry pada client error permanen (kecuali 429 rate-limit)
      if (status && status >= 400 && status < 500 && status !== 429) {
        throw err;
      }
      if (i < retries) {
        await new Promise((r) => setTimeout(r, delayMs * (i + 1)));
      }
    }
  }
  throw lastError;
}
