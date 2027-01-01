"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Loader2 } from "lucide-react";
import { DEFAULT_CATALOG_PAGE_SIZE, fetchAllSeries, isNovelSeries } from "@/lib/catalog";
import { SeriesCard } from "@/components/SeriesCard";
import type { Series } from "@/types";

interface LatestUpdatesSectionProps {
  initialItems: Series[];
}

export function LatestUpdatesSection({ initialItems }: LatestUpdatesSectionProps) {
  const [items, setItems] = useState<Series[]>(initialItems);
  const [source, setSource] = useState<"firestore" | "mock">("mock");
  const [typeTab, setTypeTab] = useState<"all" | "comic" | "novel">("all");
  const [langFilter, setLangFilter] = useState<"ALL" | "INA" | "ENG">("ALL");
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    let active = true;
    fetchAllSeries(DEFAULT_CATALOG_PAGE_SIZE).then((res) => {
      if (active) {
        setItems(res.items);
        setSource(res.source);
        setNextCursor(res.nextCursor);
        setHasMore(res.hasMore);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await fetchAllSeries(DEFAULT_CATALOG_PAGE_SIZE, {
        after: nextCursor,
      });
      setItems((prev) => {
        const seen = new Set(prev.map((s) => s.id));
        return [...prev, ...res.items.filter((s) => !seen.has(s.id))];
      });
      setNextCursor(res.nextCursor);
      setHasMore(res.hasMore);
    } finally {
      setLoadingMore(false);
    }
  };

  const visibleItems = items.filter((s) => {
    const novel = isNovelSeries(s);
    if (typeTab === "comic" && novel) return false;
    if (typeTab === "novel" && !novel) return false;
    if (langFilter !== "ALL" && (s.language || "INA").toUpperCase() !== langFilter) return false;
    return true;
  });

  return (
    <section>
      <div className="mb-5 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">Update Terbaru</h2>
            {source === "firestore" && (
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-500">
                Live DB ({items.length})
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Rilis terbaru dari Manga, Manhwa, Manhua, dan Novel
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-surface-border dark:bg-surface-card">
            {(["all", "comic", "novel"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setTypeTab(tab)}
                className={`px-3 py-1.5 text-xs font-semibold transition ${
                  typeTab === tab
                    ? "bg-brand-600 text-white"
                    : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                }`}
              >
                {tab === "all" ? "Semua" : tab === "comic" ? "Komik" : "Novel"}
              </button>
            ))}
          </div>
          <div className="inline-flex overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-surface-border dark:bg-surface-card">
            {(["ALL", "INA", "ENG"] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => setLangFilter(lang)}
                className={`px-2.5 py-1.5 text-xs font-semibold transition ${
                  langFilter === lang
                    ? "bg-emerald-600 text-white"
                    : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                }`}
              >
                {lang === "ALL" ? "All" : lang}
              </button>
            ))}
          </div>
          <Link
            href="/comics"
            className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline dark:text-brand-400"
          >
            Lihat Direktori
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
        {visibleItems.map((series) => (
          <SeriesCard key={series.id} series={series} />
        ))}
      </div>

      {hasMore && (
        <div className="mt-8 text-center">
          <button
            type="button"
            onClick={handleLoadMore}
            disabled={loadingMore}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 transition hover:bg-slate-50 disabled:opacity-60 dark:border-surface-border dark:bg-surface-card dark:text-white dark:hover:bg-slate-800"
          >
            {loadingMore && <Loader2 className="h-4 w-4 animate-spin" />}
            {loadingMore ? "Memuat..." : "Muat Lebih Banyak"}
          </button>
        </div>
      )}
    </section>
  );
}
