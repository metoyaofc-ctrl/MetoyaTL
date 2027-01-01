import React from "react";
import Link from "next/link";
import { Flame, ArrowRight, BookOpen, ScrollText } from "lucide-react";
import { getSortedLatestUpdates } from "@/lib/mock-data";
import { SeriesCard } from "@/components/SeriesCard";

export default function HomePage() {
  const latestUpdates = getSortedLatestUpdates();

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <section className="mb-10 flex flex-col justify-between gap-6 rounded-2xl border border-slate-200 bg-gradient-to-br from-white via-slate-50 to-indigo-50/70 p-6 sm:flex-row sm:items-center sm:p-8 dark:border-surface-border dark:from-surface-card dark:via-surface-card dark:to-indigo-950/30">
        <div className="max-w-xl">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-500/30 bg-brand-500/10 px-3 py-1 text-xs font-semibold text-brand-600 dark:text-brand-300">
            <Flame className="h-3.5 w-3.5" />
            Ringan, Cepat &amp; Nyaman di Mata
          </span>
          <h1 className="mt-3 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
            Baca Manga, Manhwa, Manhua &amp; Novel Favoritmu
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            Dioptimalkan dengan dark mode default, lazy loading gambar, filter include/exclude tipe komik, serta auto-next chapter yang tersimpan otomatis.
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5 sm:shrink-0">
          <Link href="/comics" className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-500">
            <BookOpen className="h-4 w-4" />
            List Komik
          </Link>
          <Link href="/novels" className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 transition hover:bg-slate-50 dark:border-surface-border dark:bg-surface-dark dark:text-slate-100 dark:hover:bg-slate-800">
            <ScrollText className="h-4 w-4 text-teal-500" />
            List Novel
          </Link>
        </div>
      </section>

      <section>
        <div className="mb-5 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">Update Terbaru</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">Rilis terbaru dari Manga, Manhwa, Manhua, dan Novel</p>
          </div>
          <Link href="/comics" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline dark:text-brand-400">
            Lihat Direktori
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
          {latestUpdates.map((series) => (
            <SeriesCard key={series.id} series={series} />
          ))}
        </div>
      </section>
    </div>
  );
}
