"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ChevronLeft, ChevronRight, ArrowLeft, Loader2 } from "lucide-react";
import { fetchSeriesBySlug } from "@/lib/catalog";
import { getSeriesBySlug } from "@/lib/mock-data";
import { useAuth } from "@/contexts/AuthContext";
import { recordHistoryItem } from "@/lib/store";
import { ReaderToolbar } from "@/components/ReaderToolbar";
import { AutoNextBar } from "@/components/AutoNextBar";
import { CommentsSection } from "@/components/CommentsSection";
import { resolveImageSrc } from "@/lib/utils";
import type { Series } from "@/types";

export default function ReaderPage() {
  const params = useParams<{ slug: string; chapter: string }>();
  const slug = params?.slug ?? "";
  const chapterNum = Number(params?.chapter);

  const { user } = useAuth();
  const [series, setSeries] = useState<Series | null>(() => getSeriesBySlug(slug) ?? null);
  const [loadingSeries, setLoadingSeries] = useState(() => !getSeriesBySlug(slug));

  const [pages, setPages] = useState<string[]>([]);
  const [loadingPages, setLoadingPages] = useState(false);
  const [pagesError, setPagesError] = useState<string | null>(null);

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

  const sortedAsc = useMemo(() => {
    if (!series) return [];
    return [...series.chapters].sort((a, b) => a.number - b.number);
  }, [series]);

  const currentIdx = sortedAsc.findIndex((c) => c.number === chapterNum);
  const currentChapter = currentIdx >= 0 ? sortedAsc[currentIdx] : null;
  const prevChapter = currentIdx > 0 ? sortedAsc[currentIdx - 1] : null;
  const nextChapter = currentIdx >= 0 && currentIdx < sortedAsc.length - 1 ? sortedAsc[currentIdx + 1] : null;

  // Simpan riwayat bacaan
  useEffect(() => {
    if (!user || !series || !currentChapter) return;
    recordHistoryItem(user.uid, {
      seriesId: series.id,
      slug: series.slug,
      title: series.title,
      type: series.type,
      coverUrl: series.coverUrl,
      chapterNumber: currentChapter.number,
      chapterTitle: currentChapter.title,
      readAt: new Date().toISOString(),
    }).catch((err) => {
      console.error("Gagal menyimpan history bacaan:", err);
    });
  }, [user, series, currentChapter]);

  // Ambil daftar halaman komik: langsung dari statis bila non-MangaDex,
  // atau on-demand via /api/chapter/[id]/pages untuk chapter MangaDex / cache kedaluwarsa.
  useEffect(() => {
    if (!series || !currentChapter || series.type === "Novel") {
      setPages([]);
      setPagesError(null);
      return;
    }

    const staticImages = currentChapter.images ?? [];
    const mdId = currentChapter.mangadexChapterId;

    // Jika bukan MangaDex dan sudah punya gambar statis di Firestore / mock data
    if (!mdId && staticImages.length > 0) {
      setPages(staticImages);
      setPagesError(null);
      setLoadingPages(false);
      return;
    }

    // Jika MangaDex dan cache client masih segar (< 12 menit), pakai langsung
    if (mdId && staticImages.length > 0 && currentChapter.pagesFetchedAt) {
      const ageMs = Date.now() - Date.parse(currentChapter.pagesFetchedAt);
      if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 12 * 60 * 1000) {
        setPages(staticImages);
        setPagesError(null);
        setLoadingPages(false);
        return;
      }
    }

    // Panggil endpoint API on-demand
    let active = true;
    const targetId = mdId || currentChapter.id;
    const qs = new URLSearchParams({
      slug: series.slug,
      chapter: String(currentChapter.number),
    });

    setLoadingPages(true);
    setPagesError(null);
    setPages([]);

    fetch(`/api/chapter/${encodeURIComponent(targetId)}/pages?${qs.toString()}`)
      .then(async (res) => {
        const data = (await res.json()) as { images?: string[]; error?: string };
        if (!res.ok || !Array.isArray(data.images) || data.images.length === 0) {
          throw new Error(data.error || "Gagal memuat halaman chapter.");
        }
        if (active) setPages(data.images);
      })
      .catch((err) => {
        if (active) {
          setPagesError(
            err instanceof Error ? err.message : "Gagal memuat halaman chapter."
          );
        }
      })
      .finally(() => {
        if (active) setLoadingPages(false);
      });

    return () => {
      active = false;
    };
  }, [series, currentChapter]);

  if (loadingSeries) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-24 text-center text-sm text-slate-400">
        Memuat chapter...
      </div>
    );
  }

  if (!series || !currentChapter) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-24 text-center">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Chapter tidak ditemukan</h1>
        <Link href={series ? `/series/${series.slug}` : "/"} className="mt-6 inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-500">
          <ArrowLeft className="h-4 w-4" />
          Kembali
        </Link>
      </div>
    );
  }

  const isNovel = series.type === "Novel";
  const nextUrl = nextChapter ? `/read/${series.slug}/${nextChapter.number}` : null;

  return (
    <div className="min-h-screen bg-surface-light dark:bg-surface-dark">
      <ReaderToolbar
        slug={series.slug}
        seriesTitle={series.title}
        chapters={series.chapters}
        currentChapter={currentChapter.number}
        prevChapter={prevChapter}
        nextChapter={nextChapter}
      />

      <div className="mx-auto max-w-3xl px-4 pb-4 pt-8 text-center">
        <p className="text-xs font-semibold uppercase tracking-widest text-brand-500">{series.title}</p>
        <h1 className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl dark:text-white">
          Chapter {currentChapter.number}: {currentChapter.title}
        </h1>
      </div>

      {isNovel ? (
        <article className="mx-auto max-w-2xl px-5 pb-10 pt-2 sm:px-8">
          <div className="novel-prose text-slate-800 dark:text-slate-200">
            {(currentChapter.content ?? []).map((para, idx) => {
              const isDialog = para.trim().startsWith('"') || para.trim().startsWith("“");
              return (
                <p key={idx} className={isDialog ? "novel-dialog" : undefined}>
                  {para}
                </p>
              );
            })}
          </div>
        </article>
      ) : (
        <div className="mx-auto max-w-3xl px-0 pb-8 sm:px-4">
          {loadingPages ? (
            <div className="flex flex-col items-center justify-center gap-3 py-20 text-sm text-slate-400">
              <Loader2 className="h-6 w-6 animate-spin text-brand-500" />
              Memuat halaman chapter secara on-demand...
            </div>
          ) : pagesError ? (
            <div className="mx-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-center text-sm text-rose-600 dark:text-rose-300">
              {pagesError}
            </div>
          ) : (
            <div className="flex flex-col items-center overflow-hidden sm:rounded-xl">
              {pages.map((imgSrc, idx) => (
                <img
                  key={idx}
                  src={resolveImageSrc(imgSrc)}
                  alt={`${series.title} Chapter ${currentChapter.number} Halaman ${idx + 1}`}
                  loading="lazy"
                  decoding="async"
                  className="w-full max-w-3xl select-none object-contain"
                />
              ))}
            </div>
          )}
        </div>
      )}

      <div className="mx-auto max-w-3xl space-y-6 px-4 pb-16">
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-surface-border dark:bg-surface-card">
          {prevChapter ? (
            <Link href={`/read/${series.slug}/${prevChapter.number}`} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-surface-border dark:text-slate-200 dark:hover:bg-slate-800">
              <ChevronLeft className="h-4 w-4" />
              Prev (Ch. {prevChapter.number})
            </Link>
          ) : (
            <span className="text-xs text-slate-400">Ini chapter pertama</span>
          )}

          {nextChapter ? (
            <Link href={`/read/${series.slug}/${nextChapter.number}`} className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-500">
              Next (Ch. {nextChapter.number})
              <ChevronRight className="h-4 w-4" />
            </Link>
          ) : (
            <span className="text-xs text-slate-400">Chapter terbaru</span>
          )}
        </div>

        <CommentsSection
          seriesSlug={series.slug}
          chapterNumber={currentChapter.number}
          title={`Komentar Chapter ${currentChapter.number}`}
        />

        <AutoNextBar nextUrl={nextUrl} nextChapterNumber={nextChapter?.number} />
      </div>
    </div>
  );
}
