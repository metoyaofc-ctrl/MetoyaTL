import admin from "firebase-admin";
import { logger } from "./logger.js";
import { slugify } from "./utils.js";

let firestore = null;
const dryRun = process.env.SCRAPER_DRY_RUN !== "false";

export function initDatabase() {
  if (dryRun || !process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    logger.info(
      "db",
      "Berjalan dalam mode DRY-RUN (tidak menulis ke Firestore). Set SCRAPER_DRY_RUN=false dan FIREBASE_SERVICE_ACCOUNT_JSON untuk produksi."
    );
    return null;
  }

  if (!admin.apps.length) {
    const credentialJson = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    admin.initializeApp({
      credential: admin.credential.cert(credentialJson),
    });
  }

  firestore = admin.firestore();
  logger.info("db", "Koneksi Firebase Admin Firestore siap.");
  return firestore;
}

export async function upsertUpdates(items) {
  let saved = 0;
  let skipped = 0;

  for (const item of items) {
    const slug = item.slug || slugify(item.title);
    const chapterDocId = String(item.chapterNumber).replace(/\./g, "_");

    if (!firestore) {
      logger.info("db:dry-run", `Siap upsert: ${item.title} - Ch. ${item.chapterNumber}`, {
        source: item.sourceName,
        slug,
        images: item.images?.length ?? 0,
      });
      saved++;
      continue;
    }

    const seriesRef = firestore.collection("series").doc(slug);
    const chapterRef = seriesRef.collection("chapters").doc(chapterDocId);

    const existingChapter = await chapterRef.get();
    if (existingChapter.exists) {
      skipped++;
      continue;
    }

    await seriesRef.set(
      {
        slug,
        title: item.title,
        altTitles: item.altTitles || [],
        type: item.type || "Manga",
        status: item.status || "Ongoing",
        genres: item.genres || [],
        synopsis: item.synopsis || "",
        coverUrl: item.coverUrl || "",
        updatedAt: item.releasedAt || new Date().toISOString(),
        sourceName: item.sourceName,
      },
      { merge: true }
    );

    await chapterRef.set({
      number: item.chapterNumber,
      title: item.chapterTitle || `Chapter ${item.chapterNumber}`,
      releasedAt: item.releasedAt || new Date().toISOString(),
      images: item.images || [],
      sourceName: item.sourceName,
      sourceUrl: item.sourceUrl || "",
    });

    saved++;
  }

  return { saved, skipped };
}
