import "dotenv/config";
import cron from "node-cron";
import { logger } from "./logger.js";
import { formatHttpError, getOptionalProxyConfig } from "./utils.js";
import { initDatabase, upsertUpdates } from "./db.js";
import { fetchMangaDexLatest } from "./sources/mangadex.js";
import { fetchBloggerMetoyaLatest } from "./sources/blogger-metoya.js";
import { fetchShinigamiLatest } from "./sources/shinigami.js";
import { fetchKomikuLatest } from "./sources/komiku.js";
import { fetchVoratoonLatest } from "./sources/voratoon.js";

const isGitHubActions = process.env.GITHUB_ACTIONS === "true";
const hasProxy = Boolean(getOptionalProxyConfig());

function isSourceEnabled(envFlagName) {
  const raw = process.env[envFlagName]?.trim().toLowerCase();
  if (raw === "false" || raw === "0") return false;
  if (raw === "true" || raw === "1") return true;
  // Default aktif baik di lokal maupun di GitHub Actions (dengan fallback Scrapling)
  return true;
}

const SOURCES = [
  {
    name: "MangaDex API",
    enabled: true,
    runner: () => fetchMangaDexLatest(),
  },
  {
    name: "Blogger Metoya",
    enabled: isSourceEnabled("ENABLE_BLOGGER"),
    reasonOff: "ENABLE_BLOGGER diset false",
    runner: () => fetchBloggerMetoyaLatest(),
  },
  {
    name: "Shinigami",
    enabled: isSourceEnabled("ENABLE_SHINIGAMI"),
    reasonOff: "ENABLE_SHINIGAMI belum aktif & proxy belum diisi di GitHub Actions",
    runner: () => fetchShinigamiLatest(Number(process.env.SHINIGAMI_MAX_SERIES || 3)),
  },
  {
    name: "Komiku",
    enabled: isSourceEnabled("ENABLE_KOMIKU"),
    reasonOff: "ENABLE_KOMIKU belum aktif & proxy belum diisi di GitHub Actions",
    runner: () => fetchKomikuLatest(Number(process.env.KOMIKU_MAX_SERIES || 3)),
  },
  {
    name: "Voratoon",
    enabled: isSourceEnabled("ENABLE_VORATOON"),
    reasonOff: "ENABLE_VORATOON belum aktif & proxy belum diisi di GitHub Actions",
    runner: () => fetchVoratoonLatest(Number(process.env.VORATOON_MAX_SERIES || 3)),
  },
];

async function runCycle() {
  logger.info("core", "Memulai siklus sinkronisasi katalog & chapter...", {
    githubActions: isGitHubActions,
    proxyConfigured: hasProxy,
  });
  const collected = [];

  for (const source of SOURCES) {
    if (!source.enabled) {
      logger.info(source.name, `Dilewati: ${source.reasonOff}.`);
      continue;
    }

    try {
      const data = await source.runner();
      if (data.length === 0) {
        logger.warn(source.name, "Selesai dengan 0 item (cek detail diagnostic di atas).");
      } else {
        logger.info(source.name, `Berhasil mengindeks ${data.length} entri chapter.`);
      }
      collected.push(...data);
    } catch (err) {
      logger.error(
        source.name,
        `Gagal scrape sumber (fallback aktif, lanjut sumber berikutnya): ${formatHttpError(err)}`
      );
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
  logger.info("core", "Siklus selesai.", {
    totalFetched: collected.length,
    unique: uniqueItems.length,
    saved,
    skippedDuplicates: skipped,
  });
}

initDatabase();

const isCronMode = process.argv.includes("--cron");
if (isCronMode) {
  logger.info("core", "Mode Cron aktif: berjalan setiap 30 menit (*/30 * * * *).");
  await runCycle();
  cron.schedule("*/30 * * * *", async () => {
    await runCycle();
  });
} else {
  await runCycle();
}
