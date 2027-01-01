import "dotenv/config";
import cron from "node-cron";
import { logger } from "./logger.js";
import { formatHttpError } from "./utils.js";
import { initDatabase, upsertUpdates } from "./db.js";
import { fetchMangaDexLatest } from "./sources/mangadex.js";
import { fetchKomikuLatest } from "./sources/komiku.js";
import { fetchVoratoonLatest } from "./sources/voratoon.js";

const SOURCES = [
  { name: "MangaDex API", runner: () => fetchMangaDexLatest(Number(process.env.MANGADEX_MAX_SERIES || 3)) },
  { name: "Komiku", runner: () => fetchKomikuLatest(Number(process.env.KOMIKU_MAX_SERIES || 3)) },
  { name: "Voratoon", runner: () => fetchVoratoonLatest(Number(process.env.VORATOON_MAX_SERIES || 3)) },
];

async function runCycle() {
  logger.info("core", "Memulai siklus pengecekan chapter terbaru...");
  const collected = [];

  for (const source of SOURCES) {
    try {
      const data = await source.runner();
      if (data.length === 0) {
        logger.warn(source.name, "Selesai dengan 0 item (cek detail diagnostic di atas).");
      } else {
        logger.info(source.name, `Berhasil mengambil ${data.length} item.`);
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
    const key = `${item.slug}::${item.chapterNumber}`;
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
