import "dotenv/config";
import fs from "node:fs";
import admin from "firebase-admin";
import { logger } from "./logger.js";
import {
  extractVolumeInfo,
  isPlaceholderCover,
  normalizeNovelBaseTitle,
  slugify,
  stripNovelSuffixes,
} from "./utils.js";

/**
 * Migrasi / perapian data Novel di Firestore:
 * Menggabungkan dokumen novel duplikat yang terpecah per volume ("V1", "V2", "Volume X", dll.)
 * atau per chapter menjadi SATU dokumen induk per judul dengan hierarki `volumes[]`.
 *
 * Pemakaian:
 *   node migrate-novels.js --dry-run   # simulasi aman (default)
 *   node migrate-novels.js --apply     # terapkan perubahan ke Firestore
 */
const args = process.argv.slice(2);
const APPLY = args.includes("--apply") && !args.includes("--dry-run");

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

if (!process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
  logger.error(
    "migrate-novels",
    "FIREBASE_SERVICE_ACCOUNT_JSON atau GOOGLE_APPLICATION_CREDENTIALS wajib diset."
  );
  process.exit(1);
}

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON)),
  });
}

const db = admin.firestore();

function isNovelDoc(data = {}) {
  const t = String(data.type || "").trim().toLowerCase();
  return t === "novel" || t === "ln" || t === "wn" || t.includes("novel") || t.includes("ln/wn");
}

async function main() {
  logger.info(
    "migrate-novels",
    `Memulai pemindaian dokumen novel (mode=${APPLY ? "APPLY" : "DRY-RUN"})...`
  );

  const snap = await db.collection("series").get();
  const novelDocs = [];

  for (const doc of snap.docs) {
    const data = doc.data() || {};
    if (isNovelDoc(data)) {
      novelDocs.push({ id: doc.id, ref: doc.ref, data });
    }
  }

  logger.info("migrate-novels", `Ditemukan ${novelDocs.length} dokumen novel mentah.`);

  const groups = new Map();
  for (const item of novelDocs) {
    const rawTitle = item.data.title || item.id;
    const baseTitle = stripNovelSuffixes(rawTitle);
    const normBase = normalizeNovelBaseTitle(rawTitle);
    if (!normBase) continue;
    if (!groups.has(normBase)) {
      groups.set(normBase, {
        normBase,
        baseTitle,
        canonicalSlug: slugify(baseTitle),
        docs: [],
      });
    }
    groups.get(normBase).docs.push(item);
  }

  let mergedGroups = 0;
  let duplicatesRemoved = 0;
  let chaptersMigrated = 0;

  for (const group of groups.values()) {
    const { canonicalSlug, baseTitle, normBase, docs } = group;
    if (docs.length === 1 && docs[0].id === canonicalSlug && Array.isArray(docs[0].data.volumes)) {
      continue;
    }

    mergedGroups++;
    const volMap = new Map();
    const allChaptersList = [];
    let bestCover = "";
    let bestCoverFromVol1 = false;
    let newestUpdatedAt = new Date(0).toISOString();
    const altTitles = new Set();
    const genres = new Set();
    let synopsis = "";
    let author = "Unknown";
    let status = "Ongoing";
    let language = "INA";
    let source = "blogger";
    let sourceName = "Metoya Blog";

    for (const d of docs) {
      const data = d.data;
      const docTitle = data.title || d.id;
      if (docTitle !== baseTitle) altTitles.add(docTitle);
      if (Array.isArray(data.altTitles)) {
        data.altTitles.forEach((a) => a && altTitles.add(a));
      }
      if (Array.isArray(data.genres)) {
        data.genres.forEach((g) => g && genres.add(g));
      }
      if (!synopsis && data.synopsis) synopsis = data.synopsis;
      if (author === "Unknown" && data.author) author = data.author;
      if (data.status) status = data.status;
      if (data.language) language = data.language;
      if (data.source) source = data.source;
      if (data.sourceName) sourceName = data.sourceName;

      if (data.updatedAt && new Date(data.updatedAt).getTime() > new Date(newestUpdatedAt).getTime()) {
        newestUpdatedAt = data.updatedAt;
      }

      const docVolInfo = extractVolumeInfo(docTitle);
      const cover = data.cover || data.coverUrl || "";
      if (!isPlaceholderCover(cover)) {
        if (docVolInfo.volumeNumber === 1) {
          bestCover = cover;
          bestCoverFromVol1 = true;
        } else if (!bestCover && !bestCoverFromVol1) {
          bestCover = cover;
        }
      }

      const chSnap = await d.ref.collection("chapters").get();
      for (const cDoc of chSnap.docs) {
        const c = cDoc.data() || {};
        const chVol =
          c.volumeNumber !== undefined
            ? {
                volumeNumber: Number(c.volumeNumber),
                volumeTitle:
                  c.volumeTitle ||
                  (Number(c.volumeNumber) > 0 ? `Volume ${c.volumeNumber}` : "Tanpa Volume"),
              }
            : extractVolumeInfo(`${docTitle} ${c.title || ""}`);

        const vNum = Number.isFinite(chVol.volumeNumber) ? chVol.volumeNumber : docVolInfo.volumeNumber;
        const vTitle = vNum > 0 ? `Volume ${vNum}` : "Tanpa Volume";

        if (!volMap.has(vNum)) {
          volMap.set(vNum, { number: vNum, title: vTitle, order: vNum, chapters: new Map() });
        }

        const cNum = Number(c.number ?? 0);
        const cKey = `${c.source || source}::${cNum}`;
        const fullChapter = {
          ...c,
          id: c.id || cDoc.id,
          number: cNum,
          title: c.title || `Chapter ${cNum}`,
          volumeNumber: vNum,
          volumeTitle: vTitle,
          order: cNum,
          releasedAt: c.releasedAt || data.updatedAt || new Date().toISOString(),
        };

        volMap.get(vNum).chapters.set(cKey, {
          id: fullChapter.id,
          number: fullChapter.number,
          title: fullChapter.title,
          slug: fullChapter.slug || fullChapter.id,
          source: fullChapter.source || source,
          sourceName: fullChapter.sourceName || sourceName,
          sourceUrl: fullChapter.sourceUrl || "",
          order: fullChapter.number,
          releasedAt: fullChapter.releasedAt,
        });

        allChaptersList.push({ docId: cDoc.id, payload: fullChapter });
      }
    }

    const volumes = Array.from(volMap.values())
      .sort((a, b) => a.order - b.order)
      .map((v) => ({
        number: v.number,
        title: v.title,
        order: v.order,
        chapters: Array.from(v.chapters.values()).sort((a, b) => a.order - b.order),
      }));

    const flatSorted = volumes.flatMap((v) => v.chapters).sort((a, b) => b.order - a.order);
    const latestChapters = flatSorted.slice(0, 3);

    logger.info(
      "migrate-novels",
      `[${APPLY ? "APPLY" : "DRY-RUN"}] "${baseTitle}" -> slug="${canonicalSlug}" | gabung ${docs.length} dokumen -> ${volumes.length} volume, ${allChaptersList.length} chapter.`,
      {
        oldDocIds: docs.map((d) => d.id),
        hasCover: Boolean(bestCover),
        vol1Cover: bestCoverFromVol1,
      }
    );

    if (APPLY) {
      const targetRef = db.collection("series").doc(canonicalSlug);
      await targetRef.set(
        {
          id: canonicalSlug,
          slug: canonicalSlug,
          title: baseTitle,
          normalizedTitle: normBase,
          altTitles: Array.from(altTitles),
          type: "Novel",
          language,
          status,
          author,
          genres: Array.from(genres),
          synopsis,
          cover: bestCover,
          coverUrl: bestCover,
          source,
          sourceName,
          updatedAt: newestUpdatedAt,
          volumes,
          latestChapters,
        },
        { merge: true }
      );

      let batch = db.batch();
      let ops = 0;
      for (const ch of allChaptersList) {
        const chRef = targetRef.collection("chapters").doc(ch.docId);
        batch.set(chRef, ch.payload, { merge: true });
        ops++;
        chaptersMigrated++;
        if (ops >= 400) {
          await batch.commit();
          batch = db.batch();
          ops = 0;
        }
      }
      if (ops > 0) await batch.commit();

      for (const d of docs) {
        if (d.id === canonicalSlug) continue;
        // Hapus subkoleksi lama lalu dokumen duplikat
        const oldChSnap = await d.ref.collection("chapters").get();
        let delBatch = db.batch();
        let delOps = 0;
        for (const oldCh of oldChSnap.docs) {
          delBatch.delete(oldCh.ref);
          delOps++;
          if (delOps >= 400) {
            await delBatch.commit();
            delBatch = db.batch();
            delOps = 0;
          }
        }
        delBatch.delete(d.ref);
        await delBatch.commit();
        duplicatesRemoved++;
      }
    }
  }

  logger.info("migrate-novels", "Migrasi novel selesai.", {
    mode: APPLY ? "APPLY" : "DRY-RUN",
    totalNovelDocsScanned: novelDocs.length,
    uniqueGroups: groups.size,
    mergedGroups,
    chaptersMigrated,
    duplicatesRemoved,
  });
}

await main();
