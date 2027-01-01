import "dotenv/config";
import fs from "node:fs";
import { logger } from "./logger.js";
import { formatHttpError, getOptionalProxyConfig } from "./utils.js";
import { initDatabase, upsertUpdates } from "./db.js";
import { fetchTheMangaLatest } from "./sources/themanga.js";
import { fetchVoratoonLatest } from "./sources/voratoon.js";
import { fetchShinigamiLatest } from "./sources/shinigami.js";
import { fetchKomikuLatest } from "./sources/komiku.js";
import { fetchIkiruLatest } from "./sources/ikiru.js";

/**
 * Runner scraper khusus PC lokal:
 * - Memaksa mode lokal (GITHUB_ACTIONS=false)
 * - Melewati MangaDex & Blogger agar hemat kuota write Firestore
 * - Menjalankan 5 sumber sekaligus: themanga.site, voratoon.co, s2.shinigami.mx, komiku.to, v1.ikiru.ws
 * - Memakai pipeline deduplikasi (`normalizedTitle` + `altTitles`) & batch write hemat kuota
 */
process.env.GITHUB_ACTIONS = "false";
if (!process.env.IKIRU_BASE_URL) {
  process.env.IKIRU_BASE_URL = "https://v1.ikiru.ws";
}

// Dukung pembacaan kunci Firebase Admin dari GOOGLE_APPLICATION_CREDENTIALS (tanpa menyimpannya di repo)
if (
  !process.env.FIREBASE_SERVICE_ACCOUNT_JSON &&
  process.env.GOOGLE_APPLICATION_CREDENTIALS &&
  fs.existsSync(process.env.GOOGLE_APPLICATION_CREDENTIALS)
) {
  process.env.FIREBASE_SERVICE_ACCOUNT_JSON = fs.readFileSync(
    process.env.GOOGLE_APPLICATION_CREDENTIALS,
    "utf8"
  );
}

const isDryRun =
  process.argv.includes("--dry-run") || process.env.SCRAPER_DRY_RUN !== "false";

if (isDryRun) {
  process.env.SCRAPER_DRY_RUN = "true";
}

const SOURCES = [
  {
    name: "TheManga",
    runner: () => fetchTheMangaLatest(Number(process.env.THEMANGA_MAX_SERIES || 25)),
  },
  {
    name: "Voratoon",
    runner: () => fetchVoratoonLatest(Number(process.env.VORATOON_MAX_SERIES || 5)),
  },
  {
    name: "Shinigami",
    runner: () => fetchShinigamiLatest(Number(process.env.SHINIGAMI_MAX_SERIES || 5)),
  },
  {
    name: "Komiku",
    runner: () => fetchKomikuLatest(Number(process.env.KOMIKU_MAX_SERIES || 25)),
  },
  {
    name: "Ikiru",
    runner: () => fetchIkiruLatest(Number(process.env.IKIRU_MAX_SERIES || 25)),
  },
];

async function main() {
  initDatabase();
  logger.info("local-scrape", "Memulai scraping lokal 5 sumber (MangaDex & Blogger dilewati).", {
    dryRun: isDryRun,
    proxyConfigured: Boolean(getOptionalProxyConfig()),
    ikiruBaseUrl: process.env.IKIRU_BASE_URL,
  });

  const collected = [];
  for (const source of SOURCES) {
    try {
      const data = await source.runner();
      logger.info(source.name, `Selesai: ${data.length} entri chapter.`);
      collected.push(...data);
    } catch (err) {
      logger.error(source.name, `Gagal scrape (lanjut sumber lain): ${formatHttpError(err)}`);
    }
  }

  const seen = new Set();
  const uniqueItems = collected.filter((item) => {
    const src = item.source || item.sourceName || "unknown";
    const key = `${src}::${item.slug}::${item.chapterNumber}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const { saved, skipped } = await upsertUpdates(uniqueItems);
  logger.info("local-scrape", "Siklus lokal selesai.", {
    totalFetched: collected.length,
    unique: uniqueItems.length,
    saved,
    skippedDuplicates: skipped,
    dryRun: isDryRun,
  });
}

await main();
