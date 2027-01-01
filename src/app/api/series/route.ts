import { NextRequest, NextResponse } from "next/server";
import { getAdminFirestore } from "@/lib/firebase-admin";
import { fetchAllSeries, normalizeSeriesDocument } from "@/lib/catalog";
import { getSortedLatestUpdates } from "@/lib/mock-data";
import type { Series } from "@/types";

export const revalidate = 300;

const DEFAULT_PAGE_SIZE = 200;
const MAX_PAGE_SIZE = 500;

/**
 * Cached paginated catalog endpoint (default 200 item per halaman, maks 500).
 * Kompatibel dengan dokumen lama (tanpa `updatedAt`/`normalizedTitle`/`latestChapters`)
 * maupun dokumen baru tanpa kartu kembar.
 */
export async function GET(request: NextRequest) {
  const rawLimit = Number(request.nextUrl.searchParams.get("limit") || DEFAULT_PAGE_SIZE);
  const pageSize = Number.isFinite(rawLimit)
    ? Math.min(Math.max(rawLimit, 1), MAX_PAGE_SIZE)
    : DEFAULT_PAGE_SIZE;
  const afterId = request.nextUrl.searchParams.get("after")?.trim() || "";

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

      // Fallback tanpa orderBy agar dokumen lama tanpa `updatedAt` tetap tampil
      if (snap.empty && !afterId) {
        snap = await adminDb.collection("series").limit(pageSize + 1).get();
      }

      if (snap.empty && !afterId) {
        return NextResponse.json(
          { items: getSortedLatestUpdates(), source: "mock", nextCursor: null, hasMore: false },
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
      const nextCursor = hasMore ? pageDocs[pageDocs.length - 1]?.id || null : null;

      return NextResponse.json(
        { items, source: "firestore", nextCursor, hasMore },
        { headers: cacheHeaders }
      );
    } catch (err) {
      console.warn("Admin query /api/series gagal, fallback ke client SDK:", err);
    }
  }

  const res = await fetchAllSeries(pageSize, { skipApiCache: true, after: afterId || undefined });
  return NextResponse.json(res, { headers: cacheHeaders });
}
