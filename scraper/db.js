import admin from "firebase-admin";
import { logger } from "./logger.js";
import {
  extractVolumeInfo,
  isPlaceholderCover,
  normalizeNovelBaseTitle,
  normalizeTitle,
  slugify,
  stripNovelSuffixes,
} from "./utils.js";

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

function stripVerSuffixForDedup(title = "") {
  return String(title || "")
    .replace(/\s*\(\s*(?:Indonesian|English)\s*Ver\.?\s*\)\s*/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getLangKey(rawLang = "") {
  return String(rawLang || "INA").toUpperCase() === "ENG" ? "ENG" : "INA";
}

function isFieldLocked(existingSeries, fieldName) {
  if (!existingSeries) return false;
  if (existingSeries.manualOverride === true && (fieldName === "title" || fieldName === "cover" || fieldName === "coverUrl")) {
    return true;
  }
  if (Array.isArray(existingSeries.lockedFields)) {
    return existingSeries.lockedFields.includes(fieldName);
  }
  return false;
}

/**
 * Bangun indeks deduplikasi judul dari koleksi `series` di Firestore.
 * - Komik: dicocokkan berdasarkan `normalizedTitle` atau irisan `altTitles`
 * - Novel: dicocokkan berdasarkan pasangan `(normalizedTitle, language)` agar INA & ENG tidak saling menimpa
 */
async function buildDeduplicationIndex() {
  const byNorm = new Map();
  if (!firestore) return byNorm;

  const snap = await firestore
    .collection("series")
    .select("slug", "title", "normalizedTitle", "altTitles", "type", "language")
    .get();

  snap.forEach((doc) => {
    const d = doc.data() || {};
    const isNovel = String(d.type || "").toLowerCase() === "novel";
    const lang = getLangKey(d.language);
    const primaryNorm = isNovel
      ? d.normalizedTitle || normalizeNovelBaseTitle(stripVerSuffixForDedup(d.title || doc.id))
      : d.normalizedTitle || normalizeTitle(d.title || doc.id);

    if (primaryNorm) {
      const key = isNovel ? `${primaryNorm}::${lang}` : primaryNorm;
      byNorm.set(key, doc.id);
    }
    if (Array.isArray(d.altTitles)) {
      for (const alt of d.altTitles) {
        const altNorm = isNovel
          ? normalizeNovelBaseTitle(stripVerSuffixForDedup(alt))
          : normalizeTitle(alt);
        if (altNorm) {
          const key = isNovel ? `${altNorm}::${lang}` : altNorm;
          if (!byNorm.has(key)) byNorm.set(key, doc.id);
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

function buildNovelVolumesHierarchy(existingVolumes = [], newChapters = []) {
  const volMap = new Map();

  if (Array.isArray(existingVolumes)) {
    for (const v of existingVolumes) {
      if (!v || typeof v !== "object") continue;
      const vNum = Number.isFinite(Number(v.number)) ? Number(v.number) : 0;
      const vTitle = v.title || (vNum > 0 ? `Volume ${vNum}` : "Tanpa Volume");
      const chMap = new Map();
      if (Array.isArray(v.chapters)) {
        for (const c of v.chapters) {
          if (!c || typeof c !== "object") continue;
          const cKey = `${c.source || "default"}::${c.number}`;
          chMap.set(cKey, c);
        }
      }
      volMap.set(vNum, { number: vNum, title: vTitle, order: vNum, chapters: chMap });
    }
  }

  for (const ch of newChapters) {
    const vNum = Number.isFinite(Number(ch.volumeNumber)) ? Number(ch.volumeNumber) : 0;
    const vTitle = ch.volumeTitle || (vNum > 0 ? `Volume ${vNum}` : "Tanpa Volume");
    if (!volMap.has(vNum)) {
      volMap.set(vNum, { number: vNum, title: vTitle, order: vNum, chapters: new Map() });
    }
    const group = volMap.get(vNum);
    const cKey = `${ch.source || "default"}::${ch.number}`;
    group.chapters.set(cKey, {
      id: ch.id,
      number: ch.number,
      title: ch.title,
      slug: ch.slug || ch.id,
      source: ch.source,
      sourceName: ch.sourceName,
      sourceUrl: ch.sourceUrl || "",
      order: ch.number,
      releasedAt: ch.releasedAt,
    });
  }

  return Array.from(volMap.values())
    .sort((a, b) => a.order - b.order)
    .map((v) => ({
      number: v.number,
      title: v.title,
      order: v.order,
      chapters: Array.from(v.chapters.values()).sort((a, b) => a.order - b.order),
    }));
}

function pickBestCover(group, existingSeries) {
  const existingCover = existingSeries?.cover || existingSeries?.coverUrl || "";
  const hasVol1InGroup = group.find(
    (g) => Number(g.volumeNumber) === 1 && !isPlaceholderCover(g.cover || g.coverUrl)
  );
  if (hasVol1InGroup) {
    return hasVol1InGroup.cover || hasVol1InGroup.coverUrl;
  }

  const anyValidIncoming = group.find((g) => !isPlaceholderCover(g.cover || g.coverUrl));
  const incomingCover = anyValidIncoming?.cover || anyValidIncoming?.coverUrl || "";
  const sample = group[0];

  const shouldRefreshCover =
    Boolean(sample?.refreshCover) ||
    incomingCover.includes("cvr.voratoon.me") ||
    existingCover.includes("cvr.voratoon.me") ||
    incomingCover.includes("cdn.ikiru.app") ||
    existingCover.includes("cdn.ikiru.app") ||
    isPlaceholderCover(existingCover);

  if (shouldRefreshCover && incomingCover) return incomingCover;
  return !isPlaceholderCover(existingCover) ? existingCover : incomingCover;
}

function findMatchingSlug(sample, byNorm) {
  const isNovel = String(sample.type || "").toLowerCase() === "novel";
  const lang = getLangKey(sample.language);
  const baseNorm = isNovel
    ? sample.normalizedTitle || normalizeNovelBaseTitle(stripVerSuffixForDedup(sample.title))
    : sample.normalizedTitle || normalizeTitle(sample.title);

  const candidates = [
    baseNorm,
    isNovel
      ? normalizeNovelBaseTitle(stripVerSuffixForDedup(sample.title))
      : normalizeTitle(sample.title),
    ...(Array.isArray(sample.altTitles)
      ? sample.altTitles.map((t) =>
          isNovel ? normalizeNovelBaseTitle(stripVerSuffixForDedup(t)) : normalizeTitle(t)
        )
      : []),
  ].filter(Boolean);

  for (const key of candidates) {
    const lookup = isNovel ? `${key}::${lang}` : key;
    if (byNorm.has(lookup)) return byNorm.get(lookup);
  }
  return sample.slug || (isNovel ? slugify(stripNovelSuffixes(sample.title)) : slugify(sample.title));
}

function seriesMetadataUnchanged(existingSeries, nextPayload) {
  if (!existingSeries) return false;
  if (existingSeries.title !== nextPayload.title) return false;
  if (existingSeries.language !== nextPayload.language) return false;
  if ((existingSeries.cover || "") !== (nextPayload.cover || "")) return false;
  if ((existingSeries.status || "") !== (nextPayload.status || "")) return false;
  if ((existingSeries.synopsis || "") !== (nextPayload.synopsis || "")) return false;
  if ((existingSeries.author || "") !== (nextPayload.author || "")) return false;
  if ((existingSeries.artist || "") !== (nextPayload.artist || "")) return false;
  if (JSON.stringify(existingSeries.genres || []) !== JSON.stringify(nextPayload.genres || [])) return false;
  if (JSON.stringify(existingSeries.volumes || []) !== JSON.stringify(nextPayload.volumes || [])) return false;
  return true;
}

/**
 * Deduplikasi lintas sumber (MangaDex, Shinigami, Komiku, Voratoon, Blogger) & batch upsert:
 * - Komik: mencocokkan berdasarkan `normalizedTitle` atau irisan `altTitles`
 * - Novel: mencocokkan berdasarkan kombinasi `(normalizedTitle, language)` agar INA & ENG tidak menimpa
 * - Mendukung record indeks statis (`isSeedIndex: true`) dengan hierarki `volumes[]` lengkap
 * - Menghormati `manualOverride` / `lockedFields` agar field terkunci tidak tertimpa
 */
export async function upsertUpdates(items) {
  let saved = 0;
  let skipped = 0;

  const dedupIndex = await buildDeduplicationIndex();
  const bySlug = new Map();

  for (const item of items) {
    const sourceKey = (item.source || slugify(item.sourceName || "unknown")).toLowerCase();
    const isNovel = String(item.type || "").toLowerCase() === "novel";
    const lang = getLangKey(item.language);
    const matchedSlug = findMatchingSlug(item, dedupIndex);
    const norm = isNovel
      ? item.normalizedTitle || normalizeNovelBaseTitle(stripVerSuffixForDedup(item.title))
      : item.normalizedTitle || normalizeTitle(item.title);
    if (norm) {
      const idxKey = isNovel ? `${norm}::${lang}` : norm;
      if (!dedupIndex.has(idxKey)) dedupIndex.set(idxKey, matchedSlug);
    }

    if (!bySlug.has(matchedSlug)) bySlug.set(matchedSlug, []);
    bySlug.get(matchedSlug).push({
      ...item,
      slug: matchedSlug,
      source: sourceKey,
      normalizedTitle: norm,
    });
  }

  for (const [slug, group] of bySlug.entries()) {
    const seedItem = group.find((g) => g.isSeedIndex);
    const chapterItems = group.filter((g) => !g.isSeedIndex);
    const sample = seedItem || group[0];

    if (!firestore) {
      logger.info("db:dry-run", `Siap index: ${sample.title} (${sample.type}, ${sample.language || "INA"})`, {
        source: sample.source,
        slug,
        normalizedTitle: sample.normalizedTitle,
        isSeedIndex: Boolean(seedItem),
        volumes: seedItem?.volumes?.length ?? 0,
        chapters: chapterItems.length,
        hasCover: Boolean(sample.cover || sample.coverUrl),
        genres: sample.genres?.length ?? 0,
      });
      saved += chapterItems.length + (seedItem ? 1 : 0);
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

    for (const item of chapterItems) {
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
      if (item.volumeNumber !== undefined) {
        chapterPayload.volumeNumber = Number(item.volumeNumber);
        chapterPayload.volumeTitle =
          item.volumeTitle || (Number(item.volumeNumber) > 0 ? `Volume ${item.volumeNumber}` : "Tanpa Volume");
      } else if (String(item.type || "").toLowerCase() === "novel") {
        const vInfo = extractVolumeInfo(`${item.title} ${item.chapterTitle}`);
        chapterPayload.volumeNumber = vInfo.volumeNumber;
        chapterPayload.volumeTitle = vInfo.volumeTitle;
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
      const item = chapterItems[i];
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

    const bestCover =
      isFieldLocked(existingSeries, "cover") || isFieldLocked(existingSeries, "coverUrl")
        ? existingSeries?.cover || existingSeries?.coverUrl || ""
        : pickBestCover(group, existingSeries);

    const finalTitle = isFieldLocked(existingSeries, "title")
      ? existingSeries?.title || sample.title || slug
      : seedItem
      ? seedItem.title
      : existingSeries?.title || sample.title || slug;

    const isNovelSeries =
      String(sample.forceMetadataSync ? sample.type : existingSeries?.type || sample.type || "").toLowerCase() ===
      "novel";

    // Gabungkan volume seed (jika ada) + chapter dari feed post
    const baseVolumes = seedItem?.volumes || existingSeries?.volumes || [];
    const volumesPayload = isNovelSeries
      ? buildNovelVolumesHierarchy(
          baseVolumes,
          pendingWrites.map((w) => w.chapterPayload)
        )
      : undefined;

    const seriesPayload = {
      id: slug,
      slug,
      title: finalTitle,
      normalizedTitle:
        existingSeries?.normalizedTitle ||
        sample.normalizedTitle ||
        (isNovelSeries ? normalizeNovelBaseTitle(finalTitle) : normalizeTitle(finalTitle)),
      altTitles: mergedAltTitles,
      type: sample.forceMetadataSync
        ? sample.type || existingSeries?.type || "Manga"
        : existingSeries?.type || sample.type || "Manga",
      language: sample.forceMetadataSync
        ? sample.language || existingSeries?.language || "INA"
        : existingSeries?.language || sample.language || "INA",
      status: seedItem?.status || existingSeries?.status || sample.status || "Ongoing",
      author: seedItem?.author || existingSeries?.author || sample.author || "Unknown",
      artist: seedItem?.artist || existingSeries?.artist || sample.artist || "",
      ...(seedItem?.translator || existingSeries?.translator
        ? { translator: seedItem?.translator || existingSeries?.translator }
        : {}),
      ...(seedItem?.sourceLabel || existingSeries?.sourceLabel
        ? { sourceLabel: seedItem?.sourceLabel || existingSeries?.sourceLabel }
        : {}),
      ...(seedItem?.sourceUrl || existingSeries?.sourceUrl
        ? { sourceUrl: seedItem?.sourceUrl || existingSeries?.sourceUrl }
        : {}),
      rating: existingSeries?.rating ?? 4.7,
      genres:
        seedItem?.genres?.length > 0
          ? seedItem.genres
          : existingSeries?.genres?.length > 0
          ? existingSeries.genres
          : sample.genres || [],
      synopsis:
        seedItem?.synopsis || existingSeries?.synopsis || sample.synopsis || "",
      cover: bestCover,
      coverUrl: bestCover,
      updatedAt: newestReleasedAt,
      source: existingSeries?.source || sample.source || "unknown",
      sourceName: existingSeries?.sourceName || sample.sourceName,
      ...(sample.mangadexId ? { mangadexId: sample.mangadexId } : {}),
      latestChapters,
      ...(volumesPayload ? { volumes: volumesPayload } : {}),
    };

    const shouldWriteSeries =
      ops > 0 || !seriesMetadataUnchanged(existingSeriesSnap.exists ? existingSeries : null, seriesPayload);

    if (shouldWriteSeries) {
      batch.set(seriesRef, seriesPayload, { merge: true });
      ops++;
      if (seedItem) saved++;
    } else if (seedItem) {
      skipped++;
    }

    if (ops > 0) await batch.commit();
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
