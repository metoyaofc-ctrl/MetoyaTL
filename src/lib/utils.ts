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

export function getTypeBadgeClasses(type: SeriesType): string {
  switch (type) {
    case "Manga":
      return "bg-rose-500/15 text-rose-400 border-rose-500/30";
    case "Manhwa":
      return "bg-indigo-500/15 text-indigo-400 border-indigo-500/30";
    case "Manhua":
      return "bg-amber-500/15 text-amber-400 border-amber-500/30";
    case "Novel":
      return "bg-teal-500/15 text-teal-400 border-teal-500/30";
  }
}

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

export function resolveImageSrc(url: string, referer?: string): string {
  if (!url) return "";
  if (url.startsWith("data:") || url.startsWith("/")) return url;
  const params = new URLSearchParams({ url });
  if (referer) params.set("referer", referer);
  return `/api/image-proxy?${params.toString()}`;
}
