"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Home, Info, ChevronLeft, ChevronRight, Settings } from "lucide-react";
import type { ChapterSummary } from "@/types";
import { ReaderSettingsModal } from "@/components/ReaderSettingsModal";

interface ReaderToolbarProps {
  slug: string;
  seriesTitle: string;
  chapters: ChapterSummary[];
  currentChapter: number;
  prevChapter: ChapterSummary | null;
  nextChapter: ChapterSummary | null;
}

export function ReaderToolbar({
  slug,
  seriesTitle,
  chapters,
  currentChapter,
  prevChapter,
  nextChapter,
}: ReaderToolbarProps) {
  const router = useRouter();
  const [settingsOpen, setSettingsOpen] = useState(false);

  const sortedChapters = [...chapters].sort((a, b) => b.number - a.number);

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/90 backdrop-blur-md dark:border-surface-border dark:bg-surface-dark/90">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-2 px-3 sm:px-4">
          <div className="flex items-center gap-1.5">
            <Link
              href="/"
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-surface-border dark:text-slate-200 dark:hover:bg-slate-800"
              title="Kembali ke Home"
            >
              <Home className="h-4 w-4" />
              <span className="hidden sm:inline">Home</span>
            </Link>
            <Link
              href={`/series/${slug}`}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-surface-border dark:text-slate-200 dark:hover:bg-slate-800"
              title={`Info Judul: ${seriesTitle}`}
            >
              <Info className="h-4 w-4" />
              <span className="hidden sm:inline">Info Judul</span>
            </Link>
          </div>

          <div className="flex min-w-0 items-center gap-1.5">
            {prevChapter ? (
              <Link
                href={`/read/${slug}/${prevChapter.number}`}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-700 transition hover:bg-slate-100 dark:border-surface-border dark:text-slate-200 dark:hover:bg-slate-800"
                title={`Chapter ${prevChapter.number}`}
              >
                <ChevronLeft className="h-4 w-4" />
              </Link>
            ) : (
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-300 dark:border-surface-border dark:text-slate-700">
                <ChevronLeft className="h-4 w-4" />
              </span>
            )}

            <select
              value={currentChapter}
              onChange={(e) => router.push(`/read/${slug}/${e.target.value}`)}
              aria-label="Pilih Chapter"
              className="max-w-[140px] rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs font-semibold text-slate-900 outline-none focus:border-brand-500 sm:max-w-[200px] dark:border-surface-border dark:bg-surface-card dark:text-white"
            >
              {sortedChapters.map((ch) => (
                <option key={ch.id} value={ch.number}>
                  Ch. {ch.number} — {ch.title}
                </option>
              ))}
            </select>

            {nextChapter ? (
              <Link
                href={`/read/${slug}/${nextChapter.number}`}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-700 transition hover:bg-slate-100 dark:border-surface-border dark:text-slate-200 dark:hover:bg-slate-800"
                title={`Chapter ${nextChapter.number}`}
              >
                <ChevronRight className="h-4 w-4" />
              </Link>
            ) : (
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-300 dark:border-surface-border dark:text-slate-700">
                <ChevronRight className="h-4 w-4" />
              </span>
            )}
          </div>

          <button
            onClick={() => setSettingsOpen(true)}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-surface-border dark:text-slate-200 dark:hover:bg-slate-800"
            title="Pengaturan Baca"
          >
            <Settings className="h-4 w-4" />
            <span className="hidden sm:inline">Settings</span>
          </button>
        </div>
      </header>

      <ReaderSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </>
  );
}
