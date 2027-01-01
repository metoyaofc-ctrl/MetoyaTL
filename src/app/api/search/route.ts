import { NextRequest, NextResponse } from "next/server";
import { getAdminFirestore } from "@/lib/firebase-admin";
import {
  fetchAllSeries,
  isNovelSeries,
  normalizeSearchText,
  normalizeSeriesDocument,
} from "@/lib/catalog";
import { getSortedLatestUpdates } from "@/lib/mock-data";
import type { Series } from "@/types";

export const revalidate = 300;

const INDEX_TTL_MS = 5 * 60 * 1000; // 5 menit cache indeks di memori server
let cachedIndex: Series[] = [];
let cachedAt = 0;

async function getSearchIndex(): Promise<{ items: Series[]; source: "firestore" | "mock" }> {
  const now = Date.now();
  if (cachedIndex.length > 0 && now - cachedAt < INDEX_TTL_MS) {
    return { items: cachedIndex, source: "firestore" };
  }

  const adminDb = getAdminFirestore();
  if (adminDb) {
    const [allRes, novelRes, bloggerNameRes, bloggerSrcRes] = await Promise.allSettled([
      adminDb.collection("series").limit(500).get(),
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

    const seen = new Set<string>();
    const items: Series[] = [];

    for (const r of [allRes, novelRes, bloggerNameRes, bloggerSrcRes]) {
      if (r.status !== "fulfilled") continue;
      for (const d of r.value.docs) {
        const s = normalizeSeriesDocument(d.id, d.data() as Record<string, unknown>);
        if (seen.has(s.slug)) continue;
        seen.add(s.slug);
        items.push(s);
      }
    }

    if (items.length > 0) {
      cachedIndex = items;
      cachedAt = now;
      return { items, source: "firestore" };
    }
    return { items: getSortedLatestUpdates(), source: "mock" };
  }

  const res = await fetchAllSeries(500, { skipApiCache: true });
  if (res.source === "firestore" && res.items.length > 0) {
    cachedIndex = res.items;
    cachedAt = now;
  }
  return { items: res.items, source: res.source };
}

/**
 * Endpoint pencarian server ter-cache (`revalidate = 300`):
 * - Case-insensitive + normalisasi (hapus tanda baca & spasi ganda)
 * - Pencocokan substring (`includes`) pada title, normalizedTitle, altTitles, slug, author, artist
 * - Selalu menyertakan seri Novel & Metoya Blog (tidak terpotong limit MangaDex)
 */
export async function GET(request: NextRequest) {
  const rawQuery = request.nextUrl.searchParams.get("q") || "";
  const typeFilter = (request.nextUrl.searchParams.get("type") || "ALL").toLowerCase();
  const langFilter = (request.nextUrl.searchParams.get("lang") || "ALL").toUpperCase();
  const normQ = normalizeSearchText(rawQuery);

  const cacheHeaders = {
    "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600",
  };

  try {
    const { items, source } = await getSearchIndex();

    const filtered = items.filter((item) => {
      const isNovel = isNovelSeries(item);
      if (typeFilter === "comic" && isNovel) return false;
      if (typeFilter === "novel" && !isNovel) return false;
      if (langFilter === "INA" && (item.language || "INA").toUpperCase() !== "INA") return false;
      if (langFilter === "ENG" && (item.language || "").toUpperCase() !== "ENG") return false;

      if (!normQ) return true;

      const haystack = [
        item.title,
        item.normalizedTitle || "",
        item.slug,
        item.author || "",
        item.artist || "",
        item.sourceName || "",
        ...(item.altTitles || []),
      ].map((field) => normalizeSearchText(field));

      return haystack.some((text) => text.includes(normQ));
    });

    return NextResponse.json(
      {
        items: filtered.slice(0, 20),
        total: filtered.length,
        source,
      },
      { headers: cacheHeaders }
    );
  } catch (err) {
    const code =
      typeof err === "object" && err !== null && "code" in err
        ? String((err as { code?: unknown }).code)
        : "";
    const isQuota = code === "resource-exhausted" || code === "8";
    return NextResponse.json(
      {
        items: [],
        total: 0,
        error: isQuota
          ? "Kuota baca Firestore sementara habis. Coba lagi beberapa saat."
          : "Gagal memuat indeks pencarian.",
      },
      { status: isQuota ? 429 : 500 }
    );
  }
}
