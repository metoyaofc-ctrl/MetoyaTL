import { NextRequest, NextResponse } from "next/server";
import { getAdminFirestore } from "@/lib/firebase-admin";
import {
  fetchAllSeries,
  isNovelSeries,
  mergeDuplicateNovels,
  normalizeSeriesDocument,
} from "@/lib/catalog";
import { getSortedLatestUpdates } from "@/lib/mock-data";
import type { Series } from "@/types";

export const revalidate = 300;

const DEFAULT_PAGE_SIZE = 1000;
const MAX_PAGE_SIZE = 1000;

/**
 * Cached paginated catalog endpoint (default 200 item per halaman, maks 500).
 * - Kompatibel dengan dokumen lama & baru (case-insensitive `type`: Novel/novel/LN/WN)
 * - Selalu menggabungkan dokumen `Novel` / `Metoya Blog` agar tidak terpotong oleh
 *   limit atau pengurutan `updatedAt` milik MangaDex
 * - Mendukung query param `?type=all|comic|novel`
 */
export async function GET(request: NextRequest) {
  const rawLimit = Number(request.nextUrl.searchParams.get("limit") || DEFAULT_PAGE_SIZE);
  const pageSize = Number.isFinite(rawLimit)
    ? Math.min(Math.max(rawLimit, 1), MAX_PAGE_SIZE)
    : DEFAULT_PAGE_SIZE;
  const afterId = request.nextUrl.searchParams.get("after")?.trim() || "";
  const typeParam = (request.nextUrl.searchParams.get("type") || "all").toLowerCase() as
    | "all"
    | "comic"
    | "novel";

  const cacheHeaders = {
    "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600",
  };

  const adminDb = getAdminFirestore();
  if (adminDb) {
    try {
      let q = adminDb
        .collection("series")
        .orderBy("updatedAt", "desc")
        .limit(pageSize + 1);

      if (afterId) {
        const afterSnap = await adminDb.collection("series").doc(afterId).get();
        if (afterSnap.exists) {
          q = q.startAfter(afterSnap);
        }
      }

      let snap = await q.get();

      if (snap.empty && !afterId) {
        snap = await adminDb.collection("series").limit(pageSize + 1).get();
      }

      // Ambil juga seluruh seri Novel & Metoya Blog agar tidak terpotong oleh limit MangaDex
      const extraDocs: Array<{ id: string; data: Record<string, unknown> }> = [];
      if (!afterId && (typeParam === "novel" || typeParam === "all")) {
        const [novelRes, bloggerNameRes, bloggerSrcRes] = await Promise.allSettled([
          adminDb
            .collection("series")
            .where("type", "in", ["Novel", "novel", "LN", "WN"])
            .limit(200)
            .get(),
          adminDb
            .collection("series")
            .where("sourceName", "==", "Metoya Blog")
            .limit(200)
            .get(),
          adminDb
            .collection("series")
            .where("source", "==", "blogger")
            .limit(200)
            .get(),
        ]);

        for (const r of [novelRes, bloggerNameRes, bloggerSrcRes]) {
          if (r.status === "fulfilled") {
            for (const d of r.value.docs) {
              extraDocs.push({ id: d.id, data: d.data() as Record<string, unknown> });
            }
          }
        }
      }

      if (snap.empty && extraDocs.length === 0 && !afterId) {
        const fallback = getSortedLatestUpdates();
        const filteredMock =
          typeParam === "novel"
            ? fallback.filter((s) => isNovelSeries(s))
            : typeParam === "comic"
            ? fallback.filter((s) => !isNovelSeries(s))
            : fallback;
        return NextResponse.json(
          { items: filteredMock, source: "mock", nextCursor: null, hasMore: false },
          { headers: cacheHeaders }
        );
      }

      const hasMore = snap.docs.length > pageSize;
      const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
      const seen = new Set<string>();
      const items: Series[] = [];

      for (const d of pageDocs) {
        const normalized = normalizeSeriesDocument(d.id, d.data() as Record<string, unknown>);
        if (seen.has(normalized.slug)) continue;
        seen.add(normalized.slug);
        items.push(normalized);
      }

      for (const extra of extraDocs) {
        const normalized = normalizeSeriesDocument(extra.id, extra.data);
        if (seen.has(normalized.slug)) continue;
        seen.add(normalized.slug);
        items.push(normalized);
      }

      const filtered =
        typeParam === "novel"
          ? mergeDuplicateNovels(items)
          : typeParam === "comic"
          ? items.filter((s) => !isNovelSeries(s))
          : items;

      filtered.sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      );

      const nextCursor = hasMore ? pageDocs[pageDocs.length - 1]?.id || null : null;

      return NextResponse.json(
        { items: filtered, source: "firestore", nextCursor, hasMore },
        { headers: cacheHeaders }
      );
    } catch (err) {
      console.warn("Admin query /api/series gagal, fallback ke client SDK:", err);
    }
  }

  const res = await fetchAllSeries(pageSize, {
    skipApiCache: true,
    after: afterId || undefined,
    type: typeParam,
  });
  return NextResponse.json(res, { headers: cacheHeaders });
}
