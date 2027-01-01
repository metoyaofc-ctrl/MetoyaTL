"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { fetchAllSeries } from "@/lib/catalog";
import { SeriesCard } from "@/components/SeriesCard";
import type { Series } from "@/types";

interface LatestUpdatesSectionProps {
  initialItems: Series[];
}

export function LatestUpdatesSection({ initialItems }: LatestUpdatesSectionProps) {
  const [items, setItems] = useState<Series[]>(initialItems);
  const [source, setSource] = useState<"firestore" | "mock">("mock");

  useEffect(() => {
    let active = true;
    fetchAllSeries(24).then((res) => {
      if (active) {
        setItems(res.items);
        setSource(res.source);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <section>
      <div className="mb-5 flex items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">Update Terbaru</h2>
            {source === "firestore" && (
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-500">
                Live DB
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Rilis terbaru dari Manga, Manhwa, Manhua, dan Novel
          </p>
        </div>
        <Link
          href="/comics"
          className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline dark:text-brand-400"
        >
          Lihat Direktori
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
        {items.map((series) => (
          <SeriesCard key={series.id} series={series} />
        ))}
      </div>
    </section>
  );
}
