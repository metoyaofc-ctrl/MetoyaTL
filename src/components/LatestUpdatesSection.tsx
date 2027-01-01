"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { FULL_CATALOG_FETCH_LIMIT, fetchAllSeries, isNovelSeries } from "@/lib/catalog";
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

  useEffect(() => {
    let active = true;
    fetchAllSeries(FULL_CATALOG_FETCH_LIMIT).then((res) => {
      if (active) {
        setItems(res.items);
        setSource(res.source);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const visibleItems = items
    .filter((s) => {
      const novel = isNovelSeries(s);
      if (typeTab === "comic" && novel) return false;
      if (typeTab === "novel" && !novel) return false;
      if (langFilter !== "ALL" && (s.language || "INA").toUpperCase() !== langFilter) return false;
      return true;
    })
    .slice(0, 24);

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

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
        {visibleItems.map((series) => (
          <SeriesCard key={series.id} series={series} />
        ))}
      </div>
    </section>
  );
}
