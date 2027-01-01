import type { SeriesType } from "@/types";

export function formatRelativeTime(isoDate: string): string {
  const diffMs = Date.now() - new Date(isoDate).getTime();
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return "Baru saja";
  if (minutes < 60) return `${minutes} mnt lalu`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} jam lalu`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} hari lalu`;
  const months = Math.floor(days / 30);
  return `${months} bln lalu`;
}

/**
 * Badge tipe berkontras tinggi (latar gelap semi-pekat + teks putih)
 * agar tetap sangat jelas terbaca di atas cover berwarna putih atau terang.
 */
export function getTypeBadgeClasses(type: SeriesType): string {
  switch (type) {
    case "Manga":
      return "bg-slate-950/85 text-white border-white/15 ring-1 ring-inset ring-rose-400/50";
    case "Manhwa":
      return "bg-slate-950/85 text-white border-white/15 ring-1 ring-inset ring-indigo-400/50";
    case "Manhua":
      return "bg-slate-950/85 text-white border-white/15 ring-1 ring-inset ring-amber-400/50";
    case "Novel":
      return "bg-slate-950/85 text-white border-white/15 ring-1 ring-inset ring-teal-400/50";
  }
}

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

export function resolveImageSrc(url: string): string {
  if (!url) return "";
  if (url.startsWith("data:") || url.startsWith("/")) return url;
  const params = new URLSearchParams({ url });
  return `/api/image-proxy?${params.toString()}`;
}
