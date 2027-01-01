import admin from "firebase-admin";
import { logger } from "./logger.js";
import { normalizeTitle, slugify } from "./utils.js";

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
  if (!firestore) return { offset: 0, total: 0 };
  const snap = await firestore.collection("meta").doc(docId).get();
  if (!snap.exists) return { offset: 0, total: 0 };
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
 * Bangun indeks deduplikasi judul dari koleksi `series` di Firestore
 * berdasarkan `normalizedTitle` atau irisan `altTitles`.
 */
async function buildDeduplicationIndex() {
  const byNorm = new Map();
  if (!firestore) return byNorm;

  const snap = await firestore
    .collection("series")
    .select("slug", "title", "normalizedTitle", "altTitles")
    .get();

  snap.forEach((doc) => {
    const d = doc.data() || {};
    const primaryNorm = d.normalizedTitle || normalizeTitle(d.title || doc.id);
    if (primaryNorm) byNorm.set(primaryNorm, doc.id);
    if (Array.isArray(d.altTitles)) {
      for (const alt of d.altTitles) {
        const altNorm = normalizeTitle(alt);
        if (altNorm && !byNorm.has(altNorm)) {
          byNorm.set(altNorm, doc.id);
        }
      }
    }
  });

  return byNorm;
}

function existsDataCheckNeedsUpdate(existingData, chapterPayload, item) {
  if (!existingData) return true;
  if (item?.forceMetadataSync) return true;
  if (chapterPayload.mangadexChapterId && !existingData.mangadexChapterId) return true;
  if (!existingData.source) return true;
  if (Array.isArray(chapterPayload.images) && chapterPayload.images.length > 0 && (!Array.isArray(existingData.images) || existingData.images.length === 0)) {
    return true;
  }
  return false;
}

function findMatchingSlug(sample, byNorm) {
  const candidates = [
    sample.normalizedTitle || normalizeTitle(sample.title),
    ...(Array.isArray(sample.altTitles) ? sample.altTitles.map(normalizeTitle) : []),
  ].filter(Boolean);

  for (const key of candidates) {
    if (byNorm.has(key)) return byNorm.get(key);
  }
  return sample.slug || slugify(sample.title);
}

/**
 * Deduplikasi lintas sumber (MangaDex, Shinigami, Komiku, Voratoon) & batch upsert:
 * - Mencocokkan berdasarkan `normalizedTitle` atau irisan `altTitles`
 * - Menggabungkan judul yang sama ke satu dokumen `series/{slug}`
 * - Menyimpan chapter per sumber (`source`: mangadex | shinigami | komiku | voratoon)
 *   agar reader & detail page bisa memilih mirror chapter tanpa kartu kembar
 */
export async function upsertUpdates(items) {
  let saved = 0;
  let skipped = 0;

  const dedupIndex = await buildDeduplicationIndex();
  const bySlug = new Map();

  for (const item of items) {
    const sourceKey = (item.source || slugify(item.sourceName || "unknown")).toLowerCase();
    const matchedSlug = findMatchingSlug(item, dedupIndex);
    const norm = item.normalizedTitle || normalizeTitle(item.title);
    if (norm && !dedupIndex.has(norm)) dedupIndex.set(norm, matchedSlug);

    if (!bySlug.has(matchedSlug)) bySlug.set(matchedSlug, []);
    bySlug.get(matchedSlug).push({
      ...item,
      slug: matchedSlug,
      source: sourceKey,
      normalizedTitle: norm,
    });
  }

  for (const [slug, group] of bySlug.entries()) {
    const sample = group[0];

    if (!firestore) {
      logger.info("db:dry-run", `Siap index: ${sample.title} (${sample.type})`, {
        source: sample.source,
        slug,
        normalizedTitle: sample.normalizedTitle,
        chapters: group.length,
        hasCover: Boolean(sample.cover || sample.coverUrl),
        genres: sample.genres?.length ?? 0,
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

    const mergedAltTitles = Array.from(
      new Set([
        ...(Array.isArray(existingSeries?.altTitles) ? existingSeries.altTitles : []),
        ...(Array.isArray(sample.altTitles) ? sample.altTitles : []),
        ...(existingSeries?.title && existingSeries.title !== sample.title
          ? [existingSeries.title]
          : []),
      ])
    ).filter((t) => typeof t === "string" && t.trim().length > 0);

    const pendingWrites = [];

    for (const item of group) {
      const numId = String(item.chapterNumber).replace(/\./g, "_");
      // Pisahkan dokumen chapter per sumber agar mirror tidak saling menimpa
      const chapterDocId =
        item.source === "mangadex" ? numId : `${item.source}__${numId}`;
      const chapterRef = seriesRef.collection("chapters").doc(chapterDocId);

      const chapterPayload = {
        id: chapterDocId,
        number: item.chapterNumber,
        title: item.chapterTitle || `Chapter ${item.chapterNumber}`,
        releasedAt: item.releasedAt || new Date().toISOString(),
        source: item.source,
        sourceName: item.sourceName,
        sourceUrl: item.sourceUrl || "",
      };

      if (item.mangadexChapterId) {
        chapterPayload.mangadexChapterId = item.mangadexChapterId;
      }
      if (item.translatedLanguage) {
        chapterPayload.translatedLanguage = item.translatedLanguage;
      }
      if (item.language) {
        chapterPayload.language = item.language;
      }
      if (Array.isArray(item.content) && item.content.length > 0) {
        chapterPayload.content = item.content;
      }
      if (typeof item.contentHtml === "string" && item.contentHtml.length > 0) {
        chapterPayload.contentHtml = item.contentHtml;
      }
      if (Array.isArray(item.images) && item.images.length > 0) {
        chapterPayload.images = item.images;
      }

      latestMap.set(Number(item.chapterNumber), {
        id: chapterPayload.id,
        number: chapterPayload.number,
        title: chapterPayload.title,
        releasedAt: chapterPayload.releasedAt,
        source: chapterPayload.source,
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
      const existingData = existingSnaps[i]?.exists ? existingSnaps[i].data() : null;
      const item = group[i];
      if (existsDataCheckNeedsUpdate(existingData, chapterPayload, item)) {
        batch.set(chapterRef, chapterPayload, { merge: true });
        ops++;
        saved++;
        await commitIfFull();
      } else {
        skipped++;
      }
    }

    const latestChapters = Array.from(latestMap.values())
      .sort((a, b) => Number(b.number) - Number(a.number))
      .slice(0, 3);

    const incomingCover = sample.cover || sample.coverUrl || "";
    const existingCover = existingSeries?.cover || existingSeries?.coverUrl || "";
    const shouldRefreshCover =
      Boolean(sample.refreshCover) ||
      incomingCover.includes("cvr.voratoon.me") ||
      existingCover.includes("cvr.voratoon.me") ||
      incomingCover.includes("cdn.ikiru.app") ||
      existingCover.includes("cdn.ikiru.app") ||
      !existingCover;

    const bestCover =
      shouldRefreshCover && incomingCover ? incomingCover : existingCover || incomingCover;

    batch.set(
      seriesRef,
      {
        id: slug,
        slug,
        title: existingSeries?.title || sample.title || slug,
        normalizedTitle:
          existingSeries?.normalizedTitle ||
          sample.normalizedTitle ||
          normalizeTitle(sample.title),
        altTitles: mergedAltTitles,
        type: sample.forceMetadataSync
          ? sample.type || existingSeries?.type || "Manga"
          : existingSeries?.type || sample.type || "Manga",
        language: sample.forceMetadataSync
          ? sample.language || existingSeries?.language || "INA"
          : existingSeries?.language || sample.language || "INA",
        status: existingSeries?.status || sample.status || "Ongoing",
        author: existingSeries?.author || sample.author || "Unknown",
        artist: existingSeries?.artist || sample.artist || "",
        rating: existingSeries?.rating ?? 4.7,
        genres:
          existingSeries?.genres?.length > 0
            ? existingSeries.genres
            : sample.genres || [],
        synopsis: existingSeries?.synopsis || sample.synopsis || "",
        cover: bestCover,
        coverUrl: bestCover,
        updatedAt: newestReleasedAt,
        source: existingSeries?.source || sample.source || "unknown",
        sourceName: existingSeries?.sourceName || sample.sourceName,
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

/**
 * Hapus entri lama bersumber `blogger` untuk seri tertentu (mis. Maryoku Kare no Dark Elf
 * yang sudah dipindahkan sepenuhnya ke MangaDex) agar tidak ada data ganda di Firestore.
 */
export async function cleanupBloggerSeries(normalizedTargetTitle) {
  const normTarget = normalizeTitle(normalizedTargetTitle);
  if (!firestore || !normTarget) {
    logger.info("db:dry-run", `Akan membersihkan entri Blogger untuk "${normalizedTargetTitle}" (skip di dry-run).`);
    return { deletedChapters: 0, deletedSeries: 0 };
  }

  let deletedChapters = 0;
  let deletedSeries = 0;

  const snap = await firestore
    .collection("series")
    .select("slug", "title", "normalizedTitle", "sourceName")
    .get();

  for (const sDoc of snap.docs) {
    const data = sDoc.data() || {};
    const docNorm = data.normalizedTitle || normalizeTitle(data.title || sDoc.id);
    if (!docNorm.includes(normTarget)) continue;

    const chSnap = await sDoc.ref.collection("chapters").get();
    const bloggerRefs = [];
    let nonBloggerCount = 0;

    for (const cDoc of chSnap.docs) {
      const c = cDoc.data() || {};
      const src = String(c.source || c.sourceName || "").toLowerCase();
      if (src.includes("blogger") || src.includes("metoya blog")) {
        bloggerRefs.push(cDoc.ref);
      } else {
        nonBloggerCount++;
      }
    }

    if (bloggerRefs.length > 0) {
      let batch = firestore.batch();
      let ops = 0;
      for (const ref of bloggerRefs) {
        batch.delete(ref);
        ops++;
        deletedChapters++;
        if (ops >= 400) {
          await batch.commit();
          batch = firestore.batch();
          ops = 0;
        }
      }
      if (ops > 0) await batch.commit();
    }

    // Hapus dokumen seri lama hanya bila 100% berasal dari Blogger dan tidak ada chapter sumber lain
    const isBloggerSeries = String(data.sourceName || "").toLowerCase().includes("metoya blog");
    if (nonBloggerCount === 0 && isBloggerSeries) {
      await sDoc.ref.delete();
      deletedSeries++;
    }
  }

  if (deletedChapters > 0 || deletedSeries > 0) {
    logger.info("db", `Pembersihan Blogger untuk "${normalizedTargetTitle}" selesai.`, {
      deletedChapters,
      deletedSeries,
    });
  }
  return { deletedChapters, deletedSeries };
}
