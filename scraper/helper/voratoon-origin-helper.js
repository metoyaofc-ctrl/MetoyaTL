import axios from "axios";
import { logger } from "../logger.js";
import { applyOptionalProxy, formatHttpError } from "../utils.js";

/**
 * Voratoon Origin Helper (prioritas domain aktif terbaru: https://voratoon.co)
 *
 * Kredensial proxy hanya dibaca dari environment variable:
 * - SCRAPER_PROXY_HOST
 * - SCRAPER_PROXY_PORT
 * - SCRAPER_PROXY_USER (opsional)
 * - SCRAPER_PROXY_PASS (opsional)
 * Jika host/port tidak diisi, properti `proxy` TIDAK dipasang pada axios.
 */
export const VORATOON_API =
  process.env.VORATOON_API_LINK || "https://api.voratoon.com";
export const VORATOON_SITE_BASE = (
  process.env.VORATOON_LINK ||
  process.env.VORATOON_BASE_URL ||
  process.env.VORATOON_LANDING_LINK ||
  "https://voratoon.co"
).replace(/\/+$/, "");

const VORATOON_LANDING = (
  process.env.VORATOON_LANDING_LINK || "https://voratoon.co"
).replace(/\/+$/, "");
const VORATOON_FALLBACK_LINK = "https://voratoon.co";
const VORATOON_PINNED_LINK =
  process.env.VORATOON_LINK || process.env.VORATOON_BASE_URL || null;

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36";

const ORIGIN_TTL_MS = 15 * 60 * 1000;

let cachedOrigin = null;
let cachedAt = 0;

function configFor(origin, extra = {}) {
  return applyOptionalProxy({
    timeout: 15000,
    headers: {
      origin,
      referer: `${origin}/`,
      "user-agent": USER_AGENT,
      accept: "application/json,text/html,text/plain,*/*",
    },
    ...extra,
  });
}

async function isOriginValid(origin) {
  try {
    const res = await axios.get(
      `${VORATOON_API}/series?take=1&page=1`,
      configFor(origin, { timeout: 10000, validateStatus: () => true })
    );
    return res.status === 200;
  } catch {
    return false;
  }
}

async function candidatesFromLandingPage() {
  try {
    const { data } = await axios.get(
      VORATOON_LANDING,
      applyOptionalProxy({
        timeout: 10000,
        headers: { "user-agent": USER_AGENT },
      })
    );
    if (typeof data !== "string") return [];
    const matches = data.matchAll(
      /https:\/\/(?:[a-z0-9-]+\.)*voratoon\.(?:co|com)(?::\d+)?/gi
    );
    return [...new Set([...matches].map((m) => m[0].replace(/\/+$/, "")))].filter(
      (c) => c !== VORATOON_API && !c.includes("cvr.voratoon.")
    );
  } catch (err) {
    logger.warn(
      "Voratoon",
      `Landing page ${VORATOON_LANDING} gagal: ${formatHttpError(err)}`
    );
    return [];
  }
}

async function candidatesFromRedirects(seedUrl) {
  const origins = [];
  let current = seedUrl;
  try {
    for (let hop = 0; hop < 5; hop++) {
      const res = await axios.get(
        current,
        applyOptionalProxy({
          timeout: 10000,
          maxRedirects: 0,
          headers: { "user-agent": USER_AGENT },
          validateStatus: () => true,
        })
      );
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

export async function resolveVoratoonOrigin(forceRefresh = false) {
  if (VORATOON_PINNED_LINK && !forceRefresh) {
    return VORATOON_PINNED_LINK.replace(/\/+$/, "");
  }

  const now = Date.now();
  if (!forceRefresh && cachedOrigin && now - cachedAt < ORIGIN_TTL_MS) {
    return cachedOrigin;
  }

  const candidates = [
    VORATOON_FALLBACK_LINK,
    ...(await candidatesFromLandingPage()),
    ...(await candidatesFromRedirects(VORATOON_FALLBACK_LINK)),
  ];

  for (const candidate of candidates) {
    if (await isOriginValid(candidate)) {
      logger.info("Voratoon", `Origin aktif ditemukan: ${candidate}`);
      cachedOrigin = candidate;
      cachedAt = now;
      return candidate;
    }
  }

  logger.warn("Voratoon", `Discovery gagal; memakai fallback ${VORATOON_FALLBACK_LINK}`);
  cachedOrigin = VORATOON_FALLBACK_LINK;
  cachedAt = now;
  return cachedOrigin;
}

export async function voratoonGet(url) {
  const origin = await resolveVoratoonOrigin(false);
  try {
    return await axios.get(url, configFor(origin));
  } catch (err) {
    if (err.response?.status !== 403) throw err;
    logger.warn("Voratoon", `Origin ${origin} ditolak (403); mencari ulang origin aktif...`);
    const refreshed = await resolveVoratoonOrigin(true);
    return await axios.get(url, configFor(refreshed));
  }
}
