"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Filter, Check, X, RotateCcw, Search } from "lucide-react";
import { fetchAllSeries, getGenresFromSeries } from "@/lib/catalog";
import { getSeriesByType } from "@/lib/mock-data";
import { SeriesCard } from "@/components/SeriesCard";
import type { ComicType, FilterState, Series } from "@/types";
import { cn } from "@/lib/utils";

const COMIC_TYPES: ComicType[] = ["Manga", "Manhwa", "Manhua"];

function nextFilterState(current: FilterState): FilterState {
  if (current === "neutral") return "include";
  if (current === "include") return "exclude";
  return "neutral";
}

export default function ComicsDirectoryPage() {
  const [allComics, setAllComics] = useState<Series[]>(() => getSeriesByType(COMIC_TYPES));

  useEffect(() => {
    let active = true;
    fetchAllSeries(60).then(({ items }) => {
      if (active) {
        setAllComics(items.filter((s) => COMIC_TYPES.includes(s.type as ComicType)));
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const allGenres = useMemo(() => getGenresFromSeries(allComics), [allComics]);
  const [typeFilters, setTypeFilters] = useState<Record<ComicType, FilterState>>({
    Manga: "neutral",
    Manhwa: "neutral",
    Manhua: "neutral",
  });
  const [selectedGenre, setSelectedGenre] = useState<string>("ALL");
  const [searchText, setSearchText] = useState("");

  const includedTypes = COMIC_TYPES.filter((t) => typeFilters[t] === "include");
  const excludedTypes = COMIC_TYPES.filter((t) => typeFilters[t] === "exclude");

  const filtered = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return allComics.filter((item) => {
      const t = item.type as ComicType;
      if (includedTypes.length > 0 && !includedTypes.includes(t)) return false;
      if (excludedTypes.includes(t)) return false;
      if (selectedGenre !== "ALL" && !item.genres.includes(selectedGenre)) return false;
      if (q && !item.title.toLowerCase().includes(q) && !item.altTitles.some((a) => a.toLowerCase().includes(q))) return false;
      return true;
    });
  }, [allComics, includedTypes, excludedTypes, selectedGenre, searchText]);

  const toggleType = (type: ComicType) => {
    setTypeFilters((prev) => ({ ...prev, [type]: nextFilterState(prev[type]) }));
  };

  const resetFilters = () => {
    setTypeFilters({ Manga: "neutral", Manhwa: "neutral", Manhua: "neutral" });
    setSelectedGenre("ALL");
    setSearchText("");
  };

  const hasActiveFilters =
    includedTypes.length > 0 || excludedTypes.length > 0 || selectedGenre !== "ALL" || searchText.trim() !== "";

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">List Komik</h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Direktori gabungan Manga, Manhwa, dan Manhua dengan filter Include/Exclude tipe.
        </p>
      </div>

      <div className="mb-6 space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 dark:border-surface-border dark:bg-surface-card">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
          <div>
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <Filter className="h-3.5 w-3.5 text-brand-500" />
              Filter Tipe (Klik untuk Include / Exclude)
            </div>
            <div className="flex flex-wrap gap-2">
              {COMIC_TYPES.map((type) => {
                const state = typeFilters[type];
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => toggleType(type)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-1.5 text-xs font-semibold transition",
                      state === "neutral" && "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-surface-border dark:bg-surface-dark dark:text-slate-300 dark:hover:bg-slate-800",
                      state === "include" && "border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                      state === "exclude" && "border-rose-500/50 bg-rose-500/15 text-rose-700 line-through dark:text-rose-300"
                    )}
                    title="Klik 1x: Include, Klik 2x: Exclude, Klik 3x: Netral"
                  >
                    {state === "include" && <Check className="h-3.5 w-3.5" />}
                    {state === "exclude" && <X className="h-3.5 w-3.5" />}
                    {type}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-[11px] text-slate-400">
              Tip: Klik 1× untuk <strong>Include</strong> (hijau), klik 2× untuk <strong>Exclude</strong> (merah / sembunyikan), klik 3× untuk reset.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="search"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Filter judul..."
                className="rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 outline-none focus:border-brand-500 dark:border-surface-border dark:bg-surface-dark dark:text-white"
              />
            </div>

            <select
              value={selectedGenre}
              onChange={(e) => setSelectedGenre(e.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-brand-500 dark:border-surface-border dark:bg-surface-dark dark:text-white"
            >
              <option value="ALL">Semua Genre</option>
              {allGenres.map((g) => (
                <option key={g} value={g}>{g}</option>
              ))}
            </select>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-surface-border dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset
              </button>
            )}
          </div>
        </div>
      </div>

      <p className="mb-4 text-xs text-slate-500 dark:text-slate-400">
        Menampilkan <strong>{filtered.length}</strong> judul komik
        {includedTypes.length > 0 && ` • Include: ${includedTypes.join(", ")}`}
        {excludedTypes.length > 0 && ` • Exclude: ${excludedTypes.join(", ")}`}
      </p>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 py-16 text-center text-sm text-slate-500 dark:border-surface-border dark:text-slate-400">
          Tidak ada komik yang sesuai dengan filter saat ini.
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
