"use client";

import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Filter, Check, X, RotateCcw, Search } from "lucide-react";
import {
  DEFAULT_CATALOG_PAGE_SIZE,
  FULL_CATALOG_FETCH_LIMIT,
  fetchAllSeries,
  getGenresFromSeries,
  normalizeSearchText,
} from "@/lib/catalog";
import { getSeriesByType } from "@/lib/mock-data";
import { SeriesCard } from "@/components/SeriesCard";
import { Pagination } from "@/components/Pagination";
import type { ComicType, FilterState, Series } from "@/types";
import { cn } from "@/lib/utils";

const COMIC_TYPES: ComicType[] = ["Manga", "Manhwa", "Manhua"];
const PAGE_SIZE = DEFAULT_CATALOG_PAGE_SIZE; // 60 (6 kolom × 10 baris)

function nextFilterState(current: FilterState): FilterState {
  if (current === "neutral") return "include";
  if (current === "include") return "exclude";
  return "neutral";
}

function ComicsDirectoryContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const listTopRef = useRef<HTMLDivElement>(null);

  const [allComics, setAllComics] = useState<Series[]>(() => getSeriesByType(COMIC_TYPES));
  const [typeFilters, setTypeFilters] = useState<Record<ComicType, FilterState>>({
    Manga: "neutral",
    Manhwa: "neutral",
    Manhua: "neutral",
  });
  const [selectedGenre, setSelectedGenre] = useState<string>("ALL");
  const [searchText, setSearchText] = useState("");
  const [sortBy, setSortBy] = useState<"latest" | "title">("latest");

  const urlPage = Math.max(1, Number(searchParams.get("page")) || 1);

  useEffect(() => {
    let active = true;
    fetchAllSeries(FULL_CATALOG_FETCH_LIMIT, { type: "comic" }).then((res) => {
      if (active) {
        setAllComics(res.items.filter((s) => COMIC_TYPES.includes(s.type as ComicType)));
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const setPageInUrl = (page: number, shouldScroll = false) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("page", String(Math.max(1, page)));
    router.push(`${pathname}?${params.toString()}`, { scroll: false });
    if (shouldScroll) {
      listTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const resetToFirstPage = () => {
    if (urlPage !== 1) {
      const params = new URLSearchParams(searchParams.toString());
      params.set("page", "1");
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    }
  };

  const allGenres = useMemo(() => getGenresFromSeries(allComics), [allComics]);
  const includedTypes = COMIC_TYPES.filter((t) => typeFilters[t] === "include");
  const excludedTypes = COMIC_TYPES.filter((t) => typeFilters[t] === "exclude");

  const filtered = useMemo(() => {
    const normQ = normalizeSearchText(searchText);
    const list = allComics.filter((item) => {
      const t = item.type as ComicType;
      if (includedTypes.length > 0 && !includedTypes.includes(t)) return false;
      if (excludedTypes.includes(t)) return false;
      if (selectedGenre !== "ALL" && !item.genres.includes(selectedGenre)) return false;
      if (normQ) {
        const hay = [item.title, item.normalizedTitle || "", item.slug, ...(item.altTitles || [])]
          .map(normalizeSearchText);
        if (!hay.some((h) => h.includes(normQ))) return false;
      }
      return true;
    });

    if (sortBy === "title") {
      return [...list].sort((a, b) => a.title.localeCompare(b.title));
    }
    return [...list].sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  }, [allComics, includedTypes, excludedTypes, selectedGenre, searchText, sortBy]);

  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const currentPage = Math.min(urlPage, totalPages);
  const startIdx = (currentPage - 1) * PAGE_SIZE;
  const endIdx = Math.min(startIdx + PAGE_SIZE, totalItems);
  const pageItems = filtered.slice(startIdx, endIdx);

  const toggleType = (type: ComicType) => {
    setTypeFilters((prev) => ({ ...prev, [type]: nextFilterState(prev[type]) }));
    resetToFirstPage();
  };

  const resetFilters = () => {
    setTypeFilters({ Manga: "neutral", Manhwa: "neutral", Manhua: "neutral" });
    setSelectedGenre("ALL");
    setSearchText("");
    setSortBy("latest");
    resetToFirstPage();
  };

  const hasActiveFilters =
    includedTypes.length > 0 ||
    excludedTypes.length > 0 ||
    selectedGenre !== "ALL" ||
    searchText.trim() !== "" ||
    sortBy !== "latest";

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
                onChange={(e) => {
                  setSearchText(e.target.value);
                  resetToFirstPage();
                }}
                placeholder="Filter judul..."
                className="rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 outline-none focus:border-brand-500 dark:border-surface-border dark:bg-surface-dark dark:text-white"
              />
            </div>

            <select
              value={selectedGenre}
              onChange={(e) => {
                setSelectedGenre(e.target.value);
                resetToFirstPage();
              }}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-brand-500 dark:border-surface-border dark:bg-surface-dark dark:text-white"
            >
              <option value="ALL">Semua Genre</option>
              {allGenres.map((g) => (
                <option key={g} value={g}>{g}</option>
              ))}
            </select>

            <select
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value as "latest" | "title");
                resetToFirstPage();
              }}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-brand-500 dark:border-surface-border dark:bg-surface-dark dark:text-white"
            >
              <option value="latest">Urut: Terbaru</option>
              <option value="title">Urut: Judul (A–Z)</option>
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

      <div ref={listTopRef} className="mb-4 scroll-mt-20">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {totalItems === 0 ? (
            "Menampilkan 0 judul komik"
          ) : (
            <>
              Menampilkan <strong>{startIdx + 1}–{endIdx}</strong> dari{" "}
              <strong>{totalItems}</strong> judul komik
            </>
          )}
          {includedTypes.length > 0 && ` • Include: ${includedTypes.join(", ")}`}
          {excludedTypes.length > 0 && ` • Exclude: ${excludedTypes.join(", ")}`}
        </p>
      </div>

      {pageItems.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 py-16 text-center text-sm text-slate-500 dark:border-surface-border dark:text-slate-400">
          Tidak ada komik yang sesuai dengan filter saat ini.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {pageItems.map((series) => (
              <SeriesCard key={series.id} series={series} />
            ))}
          </div>

          <Pagination
            currentPage={currentPage}
            totalPages={totalPages}
            onPageChange={(p) => setPageInUrl(p, true)}
          />
        </>
      )}
    </div>
  );
}

export default function ComicsDirectoryPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-7xl px-4 py-16 text-center text-sm text-slate-400">
          Memuat daftar komik...
        </div>
      }
    >
      <ComicsDirectoryContent />
    </Suspense>
  );
}
