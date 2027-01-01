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
    const chapterPayload = {
      id: `${slug}-ch-${chapterDocId}`,
      number: item.chapterNumber,
      title: item.chapterTitle || `Chapter ${item.chapterNumber}`,
      releasedAt: item.releasedAt || new Date().toISOString(),
      images: item.images || [],
      sourceName: item.sourceName,
      sourceUrl: item.sourceUrl || "",
    };

    if (!firestore) {
      logger.info("db:dry-run", `Siap upsert: ${item.title} - Ch. ${item.chapterNumber}`, {
        source: item.sourceName,
        slug,
        type: item.type,
        hasCover: Boolean(item.coverUrl),
        genres: item.genres?.length ?? 0,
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

    const existingSeriesSnap = await seriesRef.get();
    const existingSeries = existingSeriesSnap.exists ? existingSeriesSnap.data() : {};

    const previewItem = {
      id: chapterPayload.id,
      number: chapterPayload.number,
      title: chapterPayload.title,
      releasedAt: chapterPayload.releasedAt,
      sourceName: chapterPayload.sourceName,
    };

    const prevLatest = Array.isArray(existingSeries?.latestChapters)
      ? existingSeries.latestChapters
      : [];

    const latestChapters = [
      previewItem,
      ...prevLatest.filter((c) => Number(c.number) !== Number(previewItem.number)),
    ]
      .sort((a, b) => Number(b.number) - Number(a.number))
      .slice(0, 3);

    await seriesRef.set(
      {
        id: slug,
        slug,
        title: item.title || existingSeries?.title || slug,
        altTitles: item.altTitles?.length ? item.altTitles : existingSeries?.altTitles || [],
        type: item.type || existingSeries?.type || "Manga",
        status: item.status || existingSeries?.status || "Ongoing",
        author: item.author || existingSeries?.author || "Unknown",
        artist: item.artist || existingSeries?.artist || "",
        rating: existingSeries?.rating ?? 4.7,
        genres: item.genres?.length ? item.genres : existingSeries?.genres || [],
        synopsis: item.synopsis || existingSeries?.synopsis || "",
        coverUrl: item.coverUrl || existingSeries?.coverUrl || "",
        updatedAt: chapterPayload.releasedAt,
        sourceName: item.sourceName,
        latestChapters,
      },
      { merge: true }
    );

    await chapterRef.set(chapterPayload);
    saved++;
  }

  return { saved, skipped };
}
