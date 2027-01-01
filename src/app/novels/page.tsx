"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Search, ScrollText } from "lucide-react";
import { DEFAULT_CATALOG_PAGE_SIZE, fetchAllSeries, isNovelSeries } from "@/lib/catalog";
import { getSeriesByType } from "@/lib/mock-data";
import { SeriesCard } from "@/components/SeriesCard";
import type { Series } from "@/types";

export default function NovelsDirectoryPage() {
  const [allNovels, setAllNovels] = useState<Series[]>(() => getSeriesByType(["Novel"]));

  useEffect(() => {
    let active = true;
    fetchAllSeries(DEFAULT_CATALOG_PAGE_SIZE, { type: "novel" }).then(({ items }) => {
      if (active) {
        const novels = items.filter((s) => isNovelSeries(s));
        if (novels.length > 0) setAllNovels(novels);
      }
    });
    return () => {
      active = false;
    };
  }, []);
  const [query, setQuery] = useState("");
  const [genre, setGenre] = useState("ALL");
  const [langFilter, setLangFilter] = useState<"ALL" | "INA" | "ENG">("ALL");

  const genres = useMemo(
    () => Array.from(new Set(allNovels.flatMap((n) => n.genres))).sort(),
    [allNovels]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allNovels.filter((n) => {
      if (genre !== "ALL" && !n.genres.includes(genre)) return false;
      if (langFilter !== "ALL" && (n.language || "INA") !== langFilter) return false;
      if (q && !n.title.toLowerCase().includes(q) && !n.altTitles.some((a) => a.toLowerCase().includes(q))) return false;
      return true;
    });
  }, [allNovels, query, genre, langFilter]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-teal-500">
            <ScrollText className="h-4 w-4" />
            Direktori Novel
          </div>
          <h1 className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">List Novel</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Koleksi light novel &amp; web novel dengan tipografi rata kanan-kiri yang nyaman dibaca.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari novel..."
              className="rounded-xl border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 outline-none focus:border-brand-500 dark:border-surface-border dark:bg-surface-card dark:text-white"
            />
          </div>
          <select
            value={langFilter}
            onChange={(e) => setLangFilter(e.target.value as "ALL" | "INA" | "ENG")}
            className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-brand-500 dark:border-surface-border dark:bg-surface-card dark:text-white"
          >
            <option value="ALL">Semua Bahasa</option>
            <option value="INA">Bahasa Indonesia (INA)</option>
            <option value="ENG">English (ENG)</option>
          </select>
          <select
            value={genre}
            onChange={(e) => setGenre(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-brand-500 dark:border-surface-border dark:bg-surface-card dark:text-white"
          >
            <option value="ALL">Semua Genre</option>
            {genres.map((g) => (
              <option key={g} value={g}>{g}</option>
            ))}
          </select>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 py-16 text-center text-sm text-slate-500 dark:border-surface-border dark:text-slate-400">
          Tidak ada novel yang cocok dengan pencarian Anda.
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
          {filtered.map((series) => (
            <SeriesCard key={series.id} series={series} />
          ))}
        </div>
      )}
    </div>
  );
}
