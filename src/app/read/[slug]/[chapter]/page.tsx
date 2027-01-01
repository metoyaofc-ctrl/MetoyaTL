"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  ChevronLeft,
  ChevronRight,
  ArrowLeft,
  Loader2,
  Layers,
  Rows3,
  BookOpen,
  Zap,
  Sparkles,
} from "lucide-react";
import { fetchSeriesBySlug, isBloggerSource, isNovelSeries } from "@/lib/catalog";
import { getSeriesBySlug } from "@/lib/mock-data";
import { useAuth } from "@/contexts/AuthContext";
import { recordHistoryItem } from "@/lib/store";
import { ReaderToolbar } from "@/components/ReaderToolbar";
import { AutoNextBar } from "@/components/AutoNextBar";
import { CommentsSection } from "@/components/CommentsSection";
import { cn, resolveImageSrc } from "@/lib/utils";
import type { ChapterSummary, Series } from "@/types";

type ReaderLayout = "longstrip" | "spaced" | "paged";
type QualityMode = "data-saver" | "data";

const QUALITY_KEY = "metoyatl_reader_quality";
const PROGRESS_KEY_PREFIX = "metoyatl_progress_";

function readGuestProgress(slug: string): { chapter: number; scrollY: number } | null {
  try {
    const raw = localStorage.getItem(`${PROGRESS_KEY_PREFIX}${slug}`);
    return raw ? (JSON.parse(raw) as { chapter: number; scrollY: number }) : null;
  } catch {
    return null;
  }
}

function saveGuestProgress(slug: string, chapter: number, scrollY: number) {
  try {
    localStorage.setItem(
      `${PROGRESS_KEY_PREFIX}${slug}`,
      JSON.stringify({ chapter, scrollY, updatedAt: Date.now() })
    );
  } catch {
    // ignore storage errors
  }
}

export default function ReaderPage() {
  const params = useParams<{ slug: string; chapter: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const slug = params?.slug ?? "";
  const chapterNum = Number(params?.chapter);
  const requestedSource = searchParams.get("source")?.toLowerCase() || "";

  const { user } = useAuth();
  const [series, setSeries] = useState<Series | null>(() => getSeriesBySlug(slug) ?? null);
  const [loadingSeries, setLoadingSeries] = useState(() => !getSeriesBySlug(slug));

  const [quality, setQuality] = useState<QualityMode>("data-saver");
  const [layout, setLayout] = useState<ReaderLayout>("longstrip");
  const [pageIndex, setPageIndex] = useState(0);
  const [novelFontSize, setNovelFontSize] = useState<number>(17);
  const [novelLineHeight, setNovelLineHeight] = useState<number>(1.9);

  const [dataPages, setDataPages] = useState<string[]>([]);
  const [saverPages, setSaverPages] = useState<string[]>([]);
  const [failedFallbackIdx, setFailedFallbackIdx] = useState<Record<number, boolean>>({});
  const [loadingPages, setLoadingPages] = useState(false);
  const [pagesError, setPagesError] = useState<string | null>(null);
  const restoredScrollRef = useRef(false);

  // Load preferensi kualitas Data Saver / Original
  useEffect(() => {
    try {
      const saved = localStorage.getItem(QUALITY_KEY);
      if (saved === "data" || saved === "data-saver") setQuality(saved);
      const savedSize = Number(localStorage.getItem("metoyatl_novel_font_size"));
      if (savedSize >= 14 && savedSize <= 26) setNovelFontSize(savedSize);
      const savedLh = Number(localStorage.getItem("metoyatl_novel_line_height"));
      if (savedLh >= 1.4 && savedLh <= 2.4) setNovelLineHeight(savedLh);
    } catch {
      // ignore
    }
  }, []);

  const updateNovelFontSize = (size: number) => {
    const clamped = Math.min(26, Math.max(14, size));
    setNovelFontSize(clamped);
    try {
      localStorage.setItem("metoyatl_novel_font_size", String(clamped));
    } catch {
      // ignore
    }
  };

  const updateNovelLineHeight = (lh: number) => {
    const rounded = Math.round(Math.min(2.4, Math.max(1.4, lh)) * 10) / 10;
    setNovelLineHeight(rounded);
    try {
      localStorage.setItem("metoyatl_novel_line_height", String(rounded));
    } catch {
      // ignore
    }
  };

  const changeQuality = (mode: QualityMode) => {
    setQuality(mode);
    setFailedFallbackIdx({});
    try {
      localStorage.setItem(QUALITY_KEY, mode);
    } catch {
      // ignore
    }
  };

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

  // Mode long strip otomatis untuk Manhwa / Manhua
  useEffect(() => {
    if (!series) return;
    if (series.type === "Manhwa" || series.type === "Manhua") {
      setLayout("longstrip");
    }
  }, [series]);

  // Kumpulkan semua mirror untuk nomor chapter saat ini
  const mirrors = useMemo<ChapterSummary[]>(() => {
    if (!series) return [];
    return series.chapters.filter((c) => c.number === chapterNum);
  }, [series, chapterNum]);

  const currentChapter = useMemo<ChapterSummary | null>(() => {
    if (mirrors.length === 0) return null;
    if (requestedSource) {
      const match = mirrors.find(
        (m) => (m.source || "").toLowerCase() === requestedSource
      );
      if (match) return match;
    }
    return mirrors[0];
  }, [mirrors, requestedSource]);

  // Daftar chapter unik (1 per nomor chapter) untuk dropdown & Prev/Next
  const uniqueChaptersAsc = useMemo<ChapterSummary[]>(() => {
    if (!series) return [];
    const byNum = new Map<number, ChapterSummary>();
    for (const ch of series.chapters) {
      if (!byNum.has(ch.number)) byNum.set(ch.number, ch);
    }
    return Array.from(byNum.values()).sort((a, b) => a.number - b.number);
  }, [series]);

  const currentIdx = uniqueChaptersAsc.findIndex((c) => c.number === chapterNum);
  const prevChapter = currentIdx > 0 ? uniqueChaptersAsc[currentIdx - 1] : null;
  const nextChapter =
    currentIdx >= 0 && currentIdx < uniqueChaptersAsc.length - 1
      ? uniqueChaptersAsc[currentIdx + 1]
      : null;

  // Reset indeks halaman & state scroll saat pindah chapter
  useEffect(() => {
    setPageIndex(0);
    setFailedFallbackIdx({});
    restoredScrollRef.current = false;
  }, [slug, chapterNum, currentChapter?.id]);

  // Sanitasi HTML aman di client untuk merender konten HTML Novel dari Metoya Blog
  const sanitizeNovelHtml = (html: string): string => {
    return html
      .replace(/<\s*(script|style|iframe|object|embed|form|input|button)[^>]*>[\s\S]*?<\/\s*\1\s*>/gi, "")
      .replace(/<\s*(script|style|iframe|object|embed|input|button)[^>]*\/?\s*>/gi, "")
      .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
      .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1="#"');
  };

  // Fetch daftar gambar chapter (lewati MangaDex API untuk Novel / Metoya Blog teks)
  useEffect(() => {
    if (!series || !currentChapter) {
      setDataPages([]);
      setSaverPages([]);
      setPagesError(null);
      return;
    }

    const isTextChapter =
      isNovelSeries(series) ||
      (isBloggerSource(currentChapter.source, currentChapter.sourceName) &&
        Boolean(currentChapter.contentHtml || (currentChapter.content?.length ?? 0) > 0) &&
        !(currentChapter.images?.length ?? 0));

    if (isTextChapter) {
      setDataPages([]);
      setSaverPages([]);
      setPagesError(null);
      setLoadingPages(false);
      return;
    }

    const staticImages = currentChapter.images ?? [];
    const mdId = currentChapter.mangadexChapterId;

    if (!mdId && staticImages.length > 0) {
      setDataPages(staticImages);
      setSaverPages(staticImages);
      setPagesError(null);
      setLoadingPages(false);
      return;
    }

    let active = true;
    const targetId = mdId || currentChapter.id;
    const qs = new URLSearchParams({
      slug: series.slug,
      chapter: String(currentChapter.number),
      chapterDocId: currentChapter.id,
    });

    setLoadingPages(true);
    setPagesError(null);
    setDataPages([]);
    setSaverPages([]);

    fetch(`/api/chapter/${encodeURIComponent(targetId)}/pages?${qs.toString()}`)
      .then(async (res) => {
        const json = (await res.json()) as {
          images?: string[];
          data?: string[];
          dataSaver?: string[];
          error?: string;
        };
        const orig = Array.isArray(json.data) && json.data.length > 0 ? json.data : json.images ?? [];
        const saver =
          Array.isArray(json.dataSaver) && json.dataSaver.length > 0 ? json.dataSaver : orig;
        if (!res.ok || orig.length === 0) {
          throw new Error(json.error || "Gagal memuat halaman chapter.");
        }
        if (active) {
          setDataPages(orig);
          setSaverPages(saver);
        }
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

  const activePages = quality === "data-saver" ? saverPages : dataPages;
  const fallbackPages = quality === "data-saver" ? dataPages : saverPages;

  // Preload 3 gambar berikutnya di latar belakang
  useEffect(() => {
    if (activePages.length === 0 || typeof window === "undefined") return;
    const start = layout === "paged" ? pageIndex + 1 : 0;
    const end = layout === "paged" ? Math.min(start + 3, activePages.length) : Math.min(3, activePages.length);
    for (let i = start; i < end; i++) {
      const img = new window.Image();
      img.src = resolveImageSrc(activePages[i]);
    }
  }, [activePages, layout, pageIndex]);

  // Pulihkan posisi gulir terakhir dari localStorage tamu setelah halaman siap
  useEffect(() => {
    if (restoredScrollRef.current || loadingPages || !series || !currentChapter) return;
    if (series.type !== "Novel" && activePages.length === 0) return;

    restoredScrollRef.current = true;
    const saved = readGuestProgress(series.slug);
    if (saved && saved.chapter === currentChapter.number && saved.scrollY > 120) {
      setTimeout(() => window.scrollTo({ top: saved.scrollY, behavior: "auto" }), 80);
    }
  }, [loadingPages, activePages.length, series, currentChapter]);

  // Simpan chapter & posisi gulir terakhir (throttled) ke localStorage + sync Firestore saat login
  useEffect(() => {
    if (!series || !currentChapter) return;

    const persist = (scrollY: number) => {
      saveGuestProgress(series.slug, currentChapter.number, scrollY);
      if (user) {
        recordHistoryItem(user.uid, {
          seriesId: series.id,
          slug: series.slug,
          title: series.title,
          type: series.type,
          coverUrl: series.coverUrl,
          chapterNumber: currentChapter.number,
          chapterTitle: currentChapter.title,
          lastScrollY: Math.round(scrollY),
          readAt: new Date().toISOString(),
        }).catch(() => {
          // ignore background sync failure
        });
      }
    };

    // Simpan awal saat chapter dibuka
    persist(0);

    let timer: ReturnType<typeof setTimeout> | null = null;
    const onScroll = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        persist(window.scrollY);
      }, 1500);
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (timer) clearTimeout(timer);
    };
  }, [user, series, currentChapter]);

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

  const isNovel =
    isNovelSeries(series) ||
    (isBloggerSource(currentChapter.source, currentChapter.sourceName) &&
      Boolean(currentChapter.contentHtml || (currentChapter.content?.length ?? 0) > 0) &&
      !(currentChapter.images?.length ?? 0));
  const isManga = series.type === "Manga" && !isNovel;
  const nextUrl = nextChapter ? `/read/${series.slug}/${nextChapter.number}` : null;

  const getPageSrc = (idx: number) => {
    const primary = activePages[idx];
    const fb = fallbackPages[idx];
    const chosen = failedFallbackIdx[idx] && fb ? fb : primary;
    return resolveImageSrc(chosen);
  };

  return (
    <div className="min-h-screen bg-surface-light dark:bg-surface-dark">
      {/* Toolbar Navigasi Atas */}
      <ReaderToolbar
        slug={series.slug}
        seriesTitle={series.title}
        chapters={uniqueChaptersAsc}
        currentChapter={currentChapter.number}
        prevChapter={prevChapter}
        nextChapter={nextChapter}
      />

      {/* Header Chapter + Kontrol Kualitas, Layout & Mirror */}
      <div className="mx-auto max-w-3xl px-4 pb-4 pt-6 text-center">
        <p className="text-xs font-semibold uppercase tracking-widest text-brand-500">{series.title}</p>
        <h1 className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl dark:text-white">
          Chapter {currentChapter.number}: {currentChapter.title}
        </h1>

        {!isNovel && (
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {/* Toggle Data Saver / Original */}
            <div className="inline-flex overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-surface-border dark:bg-surface-card">
              <button
                type="button"
                onClick={() => changeQuality("data-saver")}
                className={cn(
                  "inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold transition",
                  quality === "data-saver"
                    ? "bg-brand-600 text-white"
                    : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                )}
              >
                <Zap className="h-3.5 w-3.5" />
                Data Saver
              </button>
              <button
                type="button"
                onClick={() => changeQuality("data")}
                className={cn(
                  "inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold transition",
                  quality === "data"
                    ? "bg-brand-600 text-white"
                    : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                )}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Original
              </button>
            </div>

            {/* Pilihan Layout (khusus Manga; Manhwa/Manhua otomatis long strip) */}
            {isManga && (
              <div className="inline-flex overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-surface-border dark:bg-surface-card">
                <button
                  type="button"
                  onClick={() => setLayout("longstrip")}
                  className={cn(
                    "inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium transition",
                    layout === "longstrip"
                      ? "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300"
                      : "text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                  )}
                  title="Gulir Vertikal Tanpa Celah"
                >
                  <Layers className="h-3.5 w-3.5" />
                  Strip
                </button>
                <button
                  type="button"
                  onClick={() => setLayout("spaced")}
                  className={cn(
                    "inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium transition",
                    layout === "spaced"
                      ? "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300"
                      : "text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                  )}
                  title="Gulir dengan Jarak"
                >
                  <Rows3 className="h-3.5 w-3.5" />
                  Jarak
                </button>
                <button
                  type="button"
                  onClick={() => setLayout("paged")}
                  className={cn(
                    "inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium transition",
                    layout === "paged"
                      ? "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300"
                      : "text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                  )}
                  title="Baca Per Halaman"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  Halaman
                </button>
              </div>
            )}

            {/* Pemilih Mirror / Sumber jika tersedia lebih dari 1 sumber */}
            {mirrors.length > 1 && (
              <select
                value={currentChapter.source || ""}
                onChange={(e) =>
                  router.push(`/read/${series.slug}/${chapterNum}?source=${e.target.value}`)
                }
                aria-label="Pilih Mirror Sumber"
                className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 outline-none focus:border-brand-500 dark:border-surface-border dark:bg-surface-card dark:text-slate-200"
              >
                {mirrors.map((m) => (
                  <option key={m.id} value={m.source || ""}>
                    Mirror: {m.sourceName || m.source || "Default"}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
      </div>

      {/* Konten Baca */}
      {isNovel ? (
        <article className="mx-auto max-w-2xl px-5 pb-10 pt-2 sm:px-8">
          {/* Kontrol Tipografi Novel: Ukuran Font & Jarak Baris */}
          <div className="mb-6 flex flex-wrap items-center justify-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-surface-border dark:bg-surface-card">
            <div className="flex items-center gap-1.5">
              <span className="text-slate-500 dark:text-slate-400">Ukuran Font:</span>
              <button
                type="button"
                onClick={() => updateNovelFontSize(novelFontSize - 1)}
                className="rounded border border-slate-200 px-2 py-0.5 font-bold hover:bg-slate-100 dark:border-surface-border dark:hover:bg-slate-800"
              >
                A-
              </button>
              <span className="w-8 text-center font-semibold">{novelFontSize}px</span>
              <button
                type="button"
                onClick={() => updateNovelFontSize(novelFontSize + 1)}
                className="rounded border border-slate-200 px-2 py-0.5 font-bold hover:bg-slate-100 dark:border-surface-border dark:hover:bg-slate-800"
              >
                A+
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-slate-500 dark:text-slate-400">Jarak Baris:</span>
              <button
                type="button"
                onClick={() => updateNovelLineHeight(novelLineHeight - 0.1)}
                className="rounded border border-slate-200 px-2 py-0.5 font-bold hover:bg-slate-100 dark:border-surface-border dark:hover:bg-slate-800"
              >
                -
              </button>
              <span className="w-8 text-center font-semibold">{novelLineHeight.toFixed(1)}</span>
              <button
                type="button"
                onClick={() => updateNovelLineHeight(novelLineHeight + 0.1)}
                className="rounded border border-slate-200 px-2 py-0.5 font-bold hover:bg-slate-100 dark:border-surface-border dark:hover:bg-slate-800"
              >
                +
              </button>
            </div>
          </div>

          {currentChapter.contentHtml ? (
            <div
              className="novel-prose text-slate-800 dark:text-slate-200"
              style={{ fontSize: `${novelFontSize}px`, lineHeight: novelLineHeight }}
              dangerouslySetInnerHTML={{
                __html: sanitizeNovelHtml(currentChapter.contentHtml),
              }}
            />
          ) : (
            <div
              className="novel-prose text-slate-800 dark:text-slate-200"
              style={{ fontSize: `${novelFontSize}px`, lineHeight: novelLineHeight }}
            >
              {(currentChapter.content ?? []).map((para, idx) => {
                const isDialog = para.trim().startsWith('"') || para.trim().startsWith("“");
                return (
                  <p key={idx} className={isDialog ? "novel-dialog" : undefined}>
                    {para}
                  </p>
                );
              })}
            </div>
          )}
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
          ) : layout === "paged" ? (
            <div className="flex flex-col items-center px-2">
              <img
                src={getPageSrc(pageIndex)}
                alt={`${series.title} Chapter ${currentChapter.number} Halaman ${pageIndex + 1}`}
                onError={() =>
                  setFailedFallbackIdx((prev) => ({ ...prev, [pageIndex]: true }))
                }
                onClick={() =>
                  setPageIndex((p) => Math.min(p + 1, Math.max(0, activePages.length - 1)))
                }
                className="w-full max-w-3xl cursor-pointer select-none rounded-lg object-contain"
              />
              <div className="mt-4 flex items-center gap-3">
                <button
                  type="button"
                  disabled={pageIndex <= 0}
                  onClick={() => setPageIndex((p) => Math.max(0, p - 1))}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold disabled:opacity-40 dark:border-surface-border"
                >
                  Hal. Sebelumnya
                </button>
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {pageIndex + 1} / {activePages.length}
                </span>
                <button
                  type="button"
                  disabled={pageIndex >= activePages.length - 1}
                  onClick={() =>
                    setPageIndex((p) => Math.min(activePages.length - 1, p + 1))
                  }
                  className="rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
                >
                  Hal. Berikutnya
                </button>
              </div>
            </div>
          ) : (
            <div
              className={cn(
                "flex flex-col items-center overflow-hidden sm:rounded-xl",
                layout === "spaced" ? "gap-3 px-2 sm:px-0" : "gap-0"
              )}
            >
              {activePages.map((_, idx) => (
                <img
                  key={`${idx}-${quality}-${failedFallbackIdx[idx] ? "fb" : "ok"}`}
                  src={getPageSrc(idx)}
                  alt={`${series.title} Chapter ${currentChapter.number} Halaman ${idx + 1}`}
                  loading={idx < 3 ? "eager" : "lazy"}
                  decoding="async"
                  onError={() => {
                    if (!failedFallbackIdx[idx] && fallbackPages[idx]) {
                      setFailedFallbackIdx((prev) => ({ ...prev, [idx]: true }));
                    }
                  }}
                  className="block w-full max-w-3xl select-none object-contain"
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Navigasi Bawah: Prev / Dropdown Chapter / Next + Komentar + Auto-Next */}
      <div className="mx-auto max-w-3xl space-y-6 px-4 pb-16">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 dark:border-surface-border dark:bg-surface-card">
          {prevChapter ? (
            <Link
              href={`/read/${series.slug}/${prevChapter.number}`}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 sm:text-sm dark:border-surface-border dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <ChevronLeft className="h-4 w-4" />
              Prev
            </Link>
          ) : (
            <span className="px-2 text-xs text-slate-400">Awal</span>
          )}

          <select
            value={currentChapter.number}
            onChange={(e) => router.push(`/read/${series.slug}/${e.target.value}`)}
            aria-label="Pilih Chapter Bawah"
            className="min-w-[140px] max-w-[220px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-brand-500 dark:border-surface-border dark:bg-surface-dark dark:text-white"
          >
            {[...uniqueChaptersAsc].reverse().map((ch) => (
              <option key={ch.id} value={ch.number}>
                Ch. {ch.number} — {ch.title}
              </option>
            ))}
          </select>

          {nextChapter ? (
            <Link
              href={`/read/${series.slug}/${nextChapter.number}`}
              className="inline-flex items-center gap-1 rounded-xl bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-brand-500 sm:text-sm"
            >
              Next
              <ChevronRight className="h-4 w-4" />
            </Link>
          ) : (
            <span className="px-2 text-xs text-slate-400">Terbaru</span>
          )}
        </div>

        <CommentsSection
          seriesSlug={series.slug}
          source={currentChapter.source || "site"}
          chapterId={currentChapter.id}
          chapterNumber={currentChapter.number}
          title={`Komentar Chapter ${currentChapter.number}`}
        />

        <AutoNextBar nextUrl={nextUrl} nextChapterNumber={nextChapter?.number} />
      </div>
    </div>
  );
}
