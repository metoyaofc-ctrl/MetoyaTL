export type SeriesType = "Manga" | "Manhwa" | "Manhua" | "Novel";

export type ComicType = "Manga" | "Manhwa" | "Manhua";

export type SeriesStatus = "Ongoing" | "Completed" | "Hiatus";

export interface ChapterSummary {
  id: string;
  number: number;
  title: string;
  releasedAt: string;
  images?: string[];
  content?: string[];
  contentHtml?: string;
  source?: string;
  sourceName?: string;
  mangadexChapterId?: string;
  pagesFetchedAt?: string;
  language?: "INA" | "ENG";
  volumeNumber?: number;
  volumeTitle?: string;
  order?: number;
  slug?: string;
}

export interface VolumeGroup {
  number: number;
  title: string;
  order: number;
  chapters: ChapterSummary[];
}

export interface Series {
  id: string;
  slug: string;
  title: string;
  normalizedTitle?: string;
  altTitles: string[];
  type: SeriesType;
  language?: "INA" | "ENG";
  status: SeriesStatus;
  author: string;
  artist?: string;
  rating: number;
  genres: string[];
  synopsis: string;
  cover?: string;
  coverUrl: string;
  source?: string;
  sourceName?: string;
  updatedAt: string;
  chapters: ChapterSummary[];
  volumes?: VolumeGroup[];
}

export interface BookmarkItem {
  seriesId: string;
  slug: string;
  title: string;
  type: SeriesType;
  coverUrl: string;
  addedAt: string;
}

export interface HistoryItem {
  seriesId: string;
  slug: string;
  title: string;
  type: SeriesType;
  coverUrl: string;
  chapterNumber: number;
  chapterTitle: string;
  lastScrollY?: number;
  readAt: string;
}

export interface CommentItem {
  id: string;
  threadKey?: string;
  seriesSlug: string;
  chapterNumber?: number | null;
  uid?: string;
  userId: string;
  userName: string;
  userAvatar?: string;
  content: string;
  createdAt: string;
}

export type AutoNextSetting = "instant" | "3" | "5" | "off";

export type FilterState = "neutral" | "include" | "exclude";
