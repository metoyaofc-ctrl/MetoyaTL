"use client";

import React from "react";
import Link from "next/link";
import type { Series } from "@/types";
import { cn, formatRelativeTime, getTypeBadgeClasses, resolveImageSrc } from "@/lib/utils";

interface SeriesCardProps {
  series: Series;
}

export function SeriesCard({ series }: SeriesCardProps) {
  const isNovel = series.type === "Novel";
  const detailHref = isNovel ? `/novel/${series.slug}` : `/series/${series.slug}`;
  const latestChapters = [...series.chapters].sort((a, b) => b.number - a.number).slice(0, 2);

  return (
    <article className="group flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white transition hover:border-brand-500/40 hover:shadow-md dark:border-surface-border dark:bg-surface-card dark:hover:border-brand-500/40">
      <Link href={detailHref} className="relative aspect-[2/3] w-full overflow-hidden bg-slate-900">
        <img
          src={resolveImageSrc(series.coverUrl)}
          alt={series.title}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
        />
        <span
          className={cn(
            "absolute left-2 top-2 rounded-md border px-1.5 py-0.5 text-[10px] font-bold tracking-wide shadow-sm backdrop-blur-sm",
            getTypeBadgeClasses(series.type)
          )}
        >
          {series.type}
        </span>
      </Link>

      <div className="flex flex-1 flex-col p-2.5">
        <Link href={detailHref}>
          <h3 className="line-clamp-2 text-xs font-bold leading-snug text-slate-900 transition group-hover:text-brand-600 sm:text-[13px] dark:text-white dark:group-hover:text-brand-400">
            {series.title}
          </h3>
        </Link>

        {latestChapters.length > 0 && (
          <ul className="mt-2 space-y-1">
            {latestChapters.map((ch) => (
              <li key={ch.id}>
                <Link
                  href={`/read/${series.slug}/${ch.number}`}
                  className="flex items-center justify-between gap-1.5 rounded-md bg-slate-50 px-2 py-1 text-[11px] transition hover:bg-brand-500/10 hover:text-brand-600 dark:bg-slate-800/60 dark:text-slate-200 dark:hover:bg-brand-500/15 dark:hover:text-brand-300"
                >
                  <span className="truncate font-semibold">Ch. {ch.number}</span>
                  <span className="shrink-0 text-[10px] text-slate-400">
                    {formatRelativeTime(ch.releasedAt)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </article>
  );
}
