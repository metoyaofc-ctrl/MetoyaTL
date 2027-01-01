"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  Bookmark,
  BookmarkCheck,
  ArrowUpDown,
  BookOpen,
  Star,
  Clock,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Layers,
} from "lucide-react";
import { fetchSeriesBySlug, groupChaptersIntoVolumes } from "@/lib/catalog";
import { getSeriesBySlug } from "@/lib/mock-data";
import { useAuth } from "@/contexts/AuthContext";
import { fetchBookmarks, formatFirestoreError, toggleBookmarkItem } from "@/lib/store";
import { CommentsSection } from "@/components/CommentsSection";
import { cn, formatRelativeTime, getTypeBadgeClasses, resolveImageSrc } from "@/lib/utils";
import type { Series, VolumeGroup } from "@/types";

export default function NovelDetailPage() {
  const params = useParams<{ slug: string }>();
  const slug = params?.slug ?? "";

  const [series, setSeries] = useState<Series | null>(() => getSeriesBySlug(slug) ?? null);
  const [loadingSeries, setLoadingSeries] = useState(() => !getSeriesBySlug(slug));
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc");
  const [openVolumes, setOpenVolumes] = useState<Record<number, boolean>>({});
  const [isBookmarked, setIsBookmarked] = useState(false);
  const [bookmarkBusy, setBookmarkBusy] = useState(false);
  const [bookmarkError, setBookmarkError] = useState<string | null>(null);

  const { user, openAuthModal } = useAuth();

  useEffect(() => {
    let active = true;
    fetchSeriesBySlug(slug)
      .then((data) => {
        if (active) setSeries(data);
      })
      .finally(() => {
        if (active) setLoadingSeries(false);
      });
    return () => {
      active = false;
    };
  }, [slug]);

  useEffect(() => {
    if (!user || !series) {
      setIsBookmarked(false);
      setBookmarkError(null);
      return;
    }
    let active = true;
    fetchBookmarks(user.uid)
      .then((list) => {
        if (active) {
          setIsBookmarked(list.some((b) => b.seriesId === series.id));
          setBookmarkError(null);
        }
      })
      .catch((err) => {
        if (active) setBookmarkError(formatFirestoreError(err));
      });
    return () => {
      active = false;
    };
  }, [user, series]);

  const volumes = useMemo<VolumeGroup[]>(() => {
    if (!series) return [];
    const grouped =
      series.volumes && series.volumes.length > 0
        ? series.volumes
        : groupChaptersIntoVolumes(series.title, series.chapters);

    const sortedVols = [...grouped].sort((a, b) =>
      sortOrder === "asc" ? a.order - b.order : b.order - a.order
    );

    return sortedVols.map((v) => ({
      ...v,
      chapters: [...v.chapters].sort((a, b) =>
        sortOrder === "asc"
          ? (a.order ?? a.number) - (b.order ?? b.number)
          : (b.order ?? b.number) - (a.order ?? a.number)
      ),
    }));
  }, [series, sortOrder]);

  // Buka volume pertama secara default
  useEffect(() => {
    if (volumes.length === 0) return;
    setOpenVolumes((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      const initial: Record<number, boolean> = {};
      volumes.forEach((v, idx) => {
        initial[v.number] = idx === 0;
      });
      return initial;
    });
  }, [volumes]);

  const toggleVolume = (volNum: number) => {
    setOpenVolumes((prev) => ({ ...prev, [volNum]: !prev[volNum] }));
  };

  if (loadingSeries) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-24 text-center text-sm text-slate-400">
        Memuat detail novel...
      </div>
    );
  }

  if (!series) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-20 text-center">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
          Novel tidak ditemukan
        </h1>
        <Link
          href="/novels"
          className="mt-6 inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-500"
        >
          <ArrowLeft className="h-4 w-4" />
          Kembali ke List Novel
        </Link>
      </div>
    );
  }

  const allChaptersSortedAsc = [...series.chapters].sort((a, b) => a.number - b.number);
  const firstChapter = allChaptersSortedAsc[0];
  const latestChapter = allChaptersSortedAsc[allChaptersSortedAsc.length - 1];

  const handleBookmark = async () => {
    if (!user) {
      openAuthModal();
      return;
    }
    setBookmarkBusy(true);
    setBookmarkError(null);
    try {
      const updated = await toggleBookmarkItem(
        user.uid,
        {
          seriesId: series.id,
          slug: series.slug,
          title: series.title,
          type: series.type,
          coverUrl: series.coverUrl,
          addedAt: new Date().toISOString(),
        },
        isBookmarked
      );
      setIsBookmarked(updated.some((b) => b.seriesId === series.id));
    } catch (err) {
      setBookmarkError(formatFirestoreError(err));
    } finally {
      setBookmarkBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <Link
        href="/novels"
        className="mb-5 inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-brand-500 dark:text-slate-400"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Kembali ke List Novel
      </Link>

      {/* Hero Info Novel */}
      <section className="mb-8 flex flex-col gap-6 rounded-2xl border border-slate-200 bg-white p-5 sm:flex-row sm:p-7 dark:border-surface-border dark:bg-surface-card">
        <div className="mx-auto w-44 shrink-0 sm:mx-0 sm:w-52">
          <div className="relative overflow-hidden rounded-xl border border-slate-200 shadow-md dark:border-surface-border">
            <img
              src={resolveImageSrc(series.coverUrl)}
              alt={series.title}
              className="aspect-[2/3] w-full object-cover"
            />
            <span
              className={cn(
                "absolute left-2 top-2 rounded-md border px-2 py-0.5 text-[11px] font-bold shadow-sm backdrop-blur-sm",
                getTypeBadgeClasses(series.type)
              )}
            >
              {series.type}
            </span>
          </div>
        </div>

        <div className="flex flex-1 flex-col">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              {series.status}
            </span>
            {series.language && (
              <span className="rounded-md bg-teal-500/15 px-2.5 py-0.5 text-xs font-semibold text-teal-600 dark:text-teal-300">
                {series.language}
              </span>
            )}
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-500">
              <Star className="h-3.5 w-3.5 fill-amber-400" />
              {series.rating.toFixed(1)}
            </span>
          </div>

          <h1 className="mt-3 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
            {series.title}
          </h1>

          {series.altTitles.length > 0 && (
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Judul terkait: {series.altTitles.join(" • ")}
            </p>
          )}

          <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
            Penulis: <strong>{series.author}</strong>
            {series.sourceName && (
              <>
                {" "}
                • Sumber: <strong>{series.sourceName}</strong>
              </>
            )}
          </p>

          <div className="mt-4 flex flex-wrap gap-1.5">
            {series.genres.map((genre) => (
              <span
                key={genre}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 dark:border-surface-border dark:bg-surface-dark dark:text-slate-300"
              >
                {genre}
              </span>
            ))}
          </div>

          <p className="mt-4 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
            {series.synopsis}
          </p>

          <div className="mt-6 flex flex-wrap gap-2.5">
            {firstChapter && (
              <Link
                href={`/read/${series.slug}/${firstChapter.number}`}
                className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-500"
              >
                <BookOpen className="h-4 w-4" />
                Mulai Baca Ch. {firstChapter.number}
              </Link>
            )}
            {latestChapter && latestChapter.number !== firstChapter?.number && (
              <Link
                href={`/read/${series.slug}/${latestChapter.number}`}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-800 transition hover:bg-slate-50 dark:border-surface-border dark:text-slate-100 dark:hover:bg-slate-800"
              >
                Terbaru Ch. {latestChapter.number}
              </Link>
            )}
            <button
              type="button"
              onClick={handleBookmark}
              disabled={bookmarkBusy}
              className={cn(
                "inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-semibold transition",
                isBookmarked
                  ? "border-brand-500 bg-brand-500/15 text-brand-600 dark:text-brand-300"
                  : "border-slate-300 text-slate-700 hover:bg-slate-50 dark:border-surface-border dark:text-slate-200 dark:hover:bg-slate-800"
              )}
            >
              {isBookmarked ? (
                <>
                  <BookmarkCheck className="h-4 w-4" />
                  Tersimpan
                </>
              ) : (
                <>
                  <Bookmark className="h-4 w-4" />
                  Bookmark
                </>
              )}
            </button>
          </div>

          {bookmarkError && (
            <p className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-600 dark:text-rose-300">
              {bookmarkError}
            </p>
          )}
        </div>
      </section>

      {/* Daftar Volume (Accordion) & Chapter */}
      <section className="mb-8 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-surface-border dark:bg-surface-card">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900 dark:text-white">
              <Layers className="h-5 w-5 text-teal-500" />
              Daftar Volume &amp; Chapter
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {volumes.length} grup volume • Total {series.chapters.length} chapter
            </p>
          </div>

          <button
            type="button"
            onClick={() => setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"))}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-surface-border dark:bg-surface-dark dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <ArrowUpDown className="h-3.5 w-3.5 text-brand-500" />
            {sortOrder === "asc"
              ? "Urut: Awal ke Terbaru"
              : "Urut: Terbaru ke Awal"}
          </button>
        </div>

        <div className="space-y-3">
          {volumes.map((vol) => {
            const isOpen = Boolean(openVolumes[vol.number]);
            return (
              <div
                key={vol.number}
                className="overflow-hidden rounded-xl border border-slate-200 dark:border-surface-border"
              >
                <button
                  type="button"
                  onClick={() => toggleVolume(vol.number)}
                  className="flex w-full items-center justify-between gap-3 bg-slate-50 px-4 py-3 text-left transition hover:bg-slate-100 dark:bg-surface-dark/80 dark:hover:bg-slate-800"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      {vol.title}
                    </span>
                    <span className="rounded-full bg-brand-500/10 px-2 py-0.5 text-[11px] font-semibold text-brand-600 dark:text-brand-300">
                      {vol.chapters.length} chapter
                    </span>
                  </div>
                  {isOpen ? (
                    <ChevronUp className="h-4 w-4 text-slate-400" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-slate-400" />
                  )}
                </button>

                {isOpen && (
                  <ul className="divide-y divide-slate-100 px-2 dark:divide-surface-border">
                    {vol.chapters.map((ch) => (
                      <li key={ch.id}>
                        <Link
                          href={
                            ch.source
                              ? `/read/${series.slug}/${ch.number}?source=${encodeURIComponent(ch.source)}`
                              : `/read/${series.slug}/${ch.number}`
                          }
                          className="flex items-center justify-between gap-4 rounded-lg px-2.5 py-2.5 transition hover:bg-slate-50 dark:hover:bg-slate-800/60"
                        >
                          <p className="truncate text-sm font-medium text-slate-900 dark:text-white">
                            Chapter {ch.number}{" "}
                            {ch.title && ch.title !== `Chapter ${ch.number}` && (
                              <span className="font-normal text-slate-500 dark:text-slate-400">
                                — {ch.title}
                              </span>
                            )}
                          </p>
                          <div className="flex shrink-0 items-center gap-1 text-xs text-slate-400">
                            <Clock className="h-3.5 w-3.5" />
                            {formatRelativeTime(ch.releasedAt)}
                          </div>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <CommentsSection seriesSlug={series.slug} title="Komentar Novel" />
    </div>
  );
}
