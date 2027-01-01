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

export async function getSyncCursor(docId = "mangadex_sync") {
  if (!firestore) return { offset: 0 };
  const snap = await firestore.collection("meta").doc(docId).get();
  if (!snap.exists) return { offset: 0 };
  const data = snap.data() || {};
  return {
    offset: Number.isFinite(Number(data.offset)) ? Number(data.offset) : 0,
    total: Number.isFinite(Number(data.total)) ? Number(data.total) : 0,
    lastRunAt: data.lastRunAt || null,
    lastFullScanAt: data.lastFullScanAt || null,
  };
}

export async function saveSyncCursor(docId = "mangadex_sync", state = {}) {
  const payload = {
    offset: Number(state.offset ?? 0),
    total: Number(state.total ?? 0),
    lastRunAt: new Date().toISOString(),
    ...(state.lastFullScanAt ? { lastFullScanAt: state.lastFullScanAt } : {}),
  };

  if (!firestore) {
    logger.info("db:dry-run", `Cursor meta/${docId} akan disimpan:`, payload);
    return payload;
  }

  await firestore.collection("meta").doc(docId).set(payload, { merge: true });
  return payload;
}

/**
 * Deduplikasi & simpan batch metadata seri + daftar chapter ke Firestore:
 * - Dokumen seri: `series/{slug}` (menyertakan `latestChapters` top 3)
 * - Subkoleksi chapter: `series/{slug}/chapters/{chapterNumber}`
 *   - Untuk MangaDex: simpan `mangadexChapterId` (tanpa URL gambar sementara -> diambil on-demand di reader)
 *   - Untuk Komiku/Voratoon: simpan daftar URL gambar statis langsung bila tersedia
 */
export async function upsertUpdates(items) {
  let saved = 0;
  let skipped = 0;

  // Kelompokkan per slug agar `series/{slug}` dan `latestChapters` cukup di-merge 1x per seri
  const bySlug = new Map();
  for (const item of items) {
    const slug = item.slug || slugify(item.title);
    if (!bySlug.has(slug)) bySlug.set(slug, []);
    bySlug.get(slug).push({ ...item, slug });
  }

  for (const [slug, group] of bySlug.entries()) {
    const sample = group[0];

    if (!firestore) {
      logger.info("db:dry-run", `Siap index: ${sample.title} (${sample.type})`, {
        source: sample.sourceName,
        slug,
        chapters: group.length,
        hasCover: Boolean(sample.coverUrl),
        genres: sample.genres?.length ?? 0,
        sampleMdChapterId: sample.mangadexChapterId || null,
      });
      saved += group.length;
      continue;
    }

    const seriesRef = firestore.collection("series").doc(slug);
    const existingSeriesSnap = await seriesRef.get();
    const existingSeries = existingSeriesSnap.exists ? existingSeriesSnap.data() : {};

    const prevLatest = Array.isArray(existingSeries?.latestChapters)
      ? existingSeries.latestChapters
      : [];
    const latestMap = new Map(prevLatest.map((c) => [Number(c.number), c]));
    let newestReleasedAt = existingSeries?.updatedAt || new Date(0).toISOString();

    const pendingWrites = [];

    for (const item of group) {
      const chapterDocId = String(item.chapterNumber).replace(/\./g, "_");
      const chapterRef = seriesRef.collection("chapters").doc(chapterDocId);

      const chapterPayload = {
        id: `${slug}-ch-${chapterDocId}`,
        number: item.chapterNumber,
        title: item.chapterTitle || `Chapter ${item.chapterNumber}`,
        releasedAt: item.releasedAt || new Date().toISOString(),
        sourceName: item.sourceName,
        sourceUrl: item.sourceUrl || "",
      };

      if (item.mangadexChapterId) {
        chapterPayload.mangadexChapterId = item.mangadexChapterId;
      }
      if (Array.isArray(item.images) && item.images.length > 0) {
        chapterPayload.images = item.images;
      }

      latestMap.set(Number(item.chapterNumber), {
        id: chapterPayload.id,
        number: chapterPayload.number,
        title: chapterPayload.title,
        releasedAt: chapterPayload.releasedAt,
        sourceName: chapterPayload.sourceName,
        ...(chapterPayload.mangadexChapterId
          ? { mangadexChapterId: chapterPayload.mangadexChapterId }
          : {}),
      });

      if (new Date(chapterPayload.releasedAt).getTime() > new Date(newestReleasedAt).getTime()) {
        newestReleasedAt = chapterPayload.releasedAt;
      }

      pendingWrites.push({ chapterRef, chapterPayload });
    }

    // Batch write (maks 400 operasi per batch agar aman dari batas 500 Firestore)
    const existingRefs = pendingWrites.map((w) => w.chapterRef);
    const existingSnaps = existingRefs.length ? await firestore.getAll(...existingRefs) : [];

    let batch = firestore.batch();
    let ops = 0;

    const commitIfFull = async () => {
      if (ops >= 400) {
        await batch.commit();
        batch = firestore.batch();
        ops = 0;
      }
    };

    for (let i = 0; i < pendingWrites.length; i++) {
      const { chapterRef, chapterPayload } = pendingWrites[i];
      const exists = existingSnaps[i]?.exists;
      if (exists) {
        // Jika dokumen sudah ada tapi belum punya mangadexChapterId, lengkapi field tersebut
        if (
          chapterPayload.mangadexChapterId &&
          !existingSnaps[i].data()?.mangadexChapterId
        ) {
          batch.set(
            chapterRef,
            { mangadexChapterId: chapterPayload.mangadexChapterId },
            { merge: true }
          );
          ops++;
          saved++;
          await commitIfFull();
        } else {
          skipped++;
        }
        continue;
      }
      batch.set(chapterRef, chapterPayload, { merge: true });
      ops++;
      saved++;
      await commitIfFull();
    }

    const latestChapters = Array.from(latestMap.values())
      .sort((a, b) => Number(b.number) - Number(a.number))
      .slice(0, 3);

    batch.set(
      seriesRef,
      {
        id: slug,
        slug,
        title: sample.title || existingSeries?.title || slug,
        altTitles: sample.altTitles?.length ? sample.altTitles : existingSeries?.altTitles || [],
        type: sample.type || existingSeries?.type || "Manga",
        status: sample.status || existingSeries?.status || "Ongoing",
        author: sample.author || existingSeries?.author || "Unknown",
        artist: sample.artist || existingSeries?.artist || "",
        rating: existingSeries?.rating ?? 4.7,
        genres: sample.genres?.length ? sample.genres : existingSeries?.genres || [],
        synopsis: sample.synopsis || existingSeries?.synopsis || "",
        coverUrl: sample.coverUrl || existingSeries?.coverUrl || "",
        updatedAt: newestReleasedAt,
        sourceName: sample.sourceName,
        ...(sample.mangadexId ? { mangadexId: sample.mangadexId } : {}),
        latestChapters,
      },
      { merge: true }
    );
    ops++;
    await batch.commit();
  }

  return { saved, skipped };
}
