import "dotenv/config";
import admin from "firebase-admin";
import { logger } from "./logger.js";

/**
 * Skrip pembersihan chapter non-Bahasa Indonesia (non-'id') yang sudah terlanjur masuk di Firestore.
 * Default berjalan dalam mode DRY-RUN. Jalankan dengan flag `--apply` (atau `SCRAPER_DRY_RUN=false`)
 * untuk benar-benar menghapus dokumen chapter non-'id'.
 *
 * Pemakaian:
 *   node cleanup-non-id.js          # simulasi (aman)
 *   node cleanup-non-id.js --apply  # hapus permanen chapter non-'id'
 */
const applyDelete = process.argv.includes("--apply") || process.env.SCRAPER_DRY_RUN === "false";

if (!process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
  logger.error("cleanup", "FIREBASE_SERVICE_ACCOUNT_JSON wajib diset untuk menjalankan pembersihan.");
  process.exit(1);
}

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON)),
  });
}

const db = admin.firestore();

async function main() {
  logger.info("cleanup", `Memulai pemindaian chapter non-'id' (apply=${applyDelete})...`);
  const seriesSnap = await db.collection("series").get();

  let scannedChapters = 0;
  let flaggedChapters = 0;
  let deletedChapters = 0;
  let emptySeries = 0;

  for (const sDoc of seriesSnap.docs) {
    const chSnap = await sDoc.ref.collection("chapters").get();
    const toDelete = [];
    const remainingId = [];

    for (const cDoc of chSnap.docs) {
      scannedChapters++;
      const c = cDoc.data() || {};
      const lang = c.translatedLanguage;
      // Hanya hapus chapter MangaDex yang secara eksplisit bukan 'id'
      const isMangaDex =
        c.source === "mangadex" ||
        String(c.sourceName || "").toLowerCase().includes("mangadex") ||
        Boolean(c.mangadexChapterId);

      if (isMangaDex && lang && lang !== "id") {
        toDelete.push(cDoc.ref);
        flaggedChapters++;
      } else {
        remainingId.push(c);
      }
    }

    if (toDelete.length > 0) {
      logger.info(
        "cleanup",
        `Seri "${sDoc.id}": ${toDelete.length} chapter non-'id' ditemukan (sisa valid: ${remainingId.length}).`
      );
      if (applyDelete) {
        let batch = db.batch();
        let ops = 0;
        for (const ref of toDelete) {
          batch.delete(ref);
          ops++;
          deletedChapters++;
          if (ops >= 400) {
            await batch.commit();
            batch = db.batch();
            ops = 0;
          }
        }
        if (ops > 0) await batch.commit();

        const latestChapters = remainingId
          .map((c) => ({
            id: c.id,
            number: Number(c.number ?? 0),
            title: c.title || `Chapter ${c.number ?? ""}`,
            releasedAt: c.releasedAt || new Date().toISOString(),
            source: c.source || "mangadex",
            sourceName: c.sourceName || "MangaDex",
            ...(c.mangadexChapterId ? { mangadexChapterId: c.mangadexChapterId } : {}),
          }))
          .sort((a, b) => b.number - a.number)
          .slice(0, 3);

        if (remainingId.length === 0) {
          emptySeries++;
          await sDoc.ref.delete();
        } else {
          await sDoc.ref.set({ latestChapters }, { merge: true });
        }
      }
    }
  }

  logger.info("cleanup", "Pembersihan selesai.", {
    seriesScanned: seriesSnap.size,
    scannedChapters,
    flaggedChapters,
    deletedChapters,
    emptySeriesRemoved: emptySeries,
    dryRun: !applyDelete,
  });
}

await main();
