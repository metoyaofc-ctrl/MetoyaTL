import type { Series, CommentItem, SeriesType } from "@/types";
import { generateCoverSvg, generateComicPageSvg } from "@/lib/covers";

const now = Date.now();
const min = 60 * 1000;
const hour = 60 * min;
const day = 24 * hour;

function makeComicChapters(
  slug: string,
  title: string,
  numbers: number[],
  offsets: number[],
  c1: string,
  c2: string,
  accent: string,
  sourceName: string
) {
  return numbers.map((num, idx) => ({
    id: `${slug}-ch-${num}`,
    number: num,
    title:
      idx === 0
        ? "Kebangkitan di Ujung Batas"
        : idx === numbers.length - 1
        ? "Gema di Balik Gerbang"
        : `Langkah Ke-${num}`,
    releasedAt: new Date(now - offsets[idx]).toISOString(),
    sourceName,
    images: [1, 2, 3, 4].map((page) =>
      generateComicPageSvg(title, num, page, 4, c1, c2, accent)
    ),
  }));
}

function makeNovelContent(title: string, chapterNum: number): string[] {
  return [
    `Hujan tipis baru saja reda ketika lampu-lampu lentera di sepanjang gang tua itu mulai dinyalakan satu per satu. Aroma tanah basah bercampur dengan bau tinta kering dari sebuah buku bersampul kulit yang tergeletak di atas meja kayu. Bagi siapa pun yang melintas, malam itu tampak seperti malam biasa—namun tidak bagi Raka yang sedang membaca halaman terakhir dalam "${title}".`,
    `"Kau yakin ingin membuka segel itu sekarang?" suara Mira memecah keheningan dari ambang pintu.`,
    `"Kalau kita menunggu sampai fajar, gerbangnya akan tertutup untuk sepuluh tahun ke depan," jawab Raka tanpa menoleh. Jari-jarinya berhenti tepat di garis ukiran perak.`,
    `Mira menghela napas panjang lalu melangkah mendekat. Cahaya lentera memantul di matanya, menampakkan keraguan yang sudah ia simpan sejak mereka meninggalkan ibu kota. Di luar sana, lonceng menara berdentang dua kali—tanda patroli malam sedang berpindah pos.`,
    `"Aku hanya tidak ingin kita mengulangi kesalahan yang sama seperti di Bab ${Math.max(1, chapterNum - 1)}," katanya pelan.`,
    `"Tenang saja. Kali ini kita tidak datang tanpa persiapan."`,
    `Begitu kalimat itu terucap, garis-garis perak di sampul buku mulai berpendar hangat. Ruangan kecil itu seolah kehilangan suara angin; yang tersisa hanya detak jarum jam tua di dinding dan napas keduanya yang terdengar begitu dekat. Lembaran demi lembaran terbuka sendiri, seakan buku tersebut memang telah lama menunggu pemilik yang tepat untuk membacanya kembali.`,
    `Raka membalik satu halaman lagi. Di sudut kertas, tertulis sebuah catatan kecil dengan tinta merah yang nyaris pudar: "Jangan pernah percaya pada bayangan yang tidak bergerak."`,
    `"Lihat ini," bisiknya sambil menunjuk baris tersebut.`,
    `Mira mencondongkan tubuhnya. Seketika itu juga, bayangan lentera di dinding belakang bergetar pelan, padahal tidak ada satu pun hembusan angin yang masuk dari jendela yang tertutup rapat.`,
    `Dari kejauhan, langkah kaki yang tenang namun berat mulai terdengar menaiki tangga kayu. Keduanya saling bertukar pandang—tanpa perlu berkata apa pun, mereka tahu bahwa perjalanan sebenarnya baru saja dimulai di chapter ke-${chapterNum} ini.`,
  ];
}

export const MOCK_SERIES: Series[] = [
  {
    id: "sr-1",
    slug: "chronicle-of-eclipse",
    title: "Chronicle of Eclipse",
    altTitles: ["Gerhana Abadi", "월식의 연대기"],
    type: "Manhwa",
    status: "Ongoing",
    author: "Han Ji-hoon",
    artist: "Studio Noctis",
    rating: 4.9,
    genres: ["Action", "Fantasy", "Adventure", "Supernatural"],
    synopsis:
      "Ketika langit terbelah oleh gerhana abadi, seorang hunter peringkat bawah memperoleh kemampuan membaca alur waktu musuhnya. Ia harus menembus tujuh menara bayangan sebelum dunianya lenyap ditelan kegelapan.",
    coverUrl: generateCoverSvg("Chronicle of Eclipse", "Han Ji-hoon", "#0f172a", "#312e81", "#818cf8", "Manhwa"),
    updatedAt: new Date(now - 22 * min).toISOString(),
    chapters: makeComicChapters(
      "chronicle-of-eclipse",
      "Chronicle of Eclipse",
      [1, 2, 3, 4, 5, 6],
      [12 * day, 9 * day, 6 * day, 3 * day, 14 * hour, 22 * min],
      "#0f172a",
      "#312e81",
      "#818cf8",
      "Voratoon"
    ),
  },
  {
    id: "sr-2",
    slug: "kurogane-no-tsuki",
    title: "Kurogane no Tsuki",
    altTitles: ["Bulan Baja Hitam", "黒鉄の月"],
    type: "Manga",
    status: "Ongoing",
    author: "Takahashi Ren",
    artist: "Takahashi Ren",
    rating: 4.8,
    genres: ["Action", "Historical", "Seinen", "Drama"],
    synopsis:
      "Di era samurai yang mulai runtuh, seorang pandai besi muda mewarisi pedang terlarang yang mampu memotong kutukan. Pertemuan dengan seorang ronin misterius mengubah hidupnya selamanya.",
    coverUrl: generateCoverSvg("Kurogane no Tsuki", "Takahashi Ren", "#18181b", "#7f1d1d", "#f87171", "Manga"),
    updatedAt: new Date(now - 2 * hour).toISOString(),
    chapters: makeComicChapters(
      "kurogane-no-tsuki",
      "Kurogane no Tsuki",
      [1, 2, 3, 4, 5],
      [14 * day, 10 * day, 5 * day, 1 * day, 2 * hour],
      "#18181b",
      "#7f1d1d",
      "#f87171",
      "MangaDex API"
    ),
  },
  {
    id: "sr-3",
    slug: "ashen-library-notes",
    title: "Catatan Perpustakaan Abu",
    altTitles: ["Ashen Library Notes", "灰の図書館"],
    type: "Novel",
    status: "Ongoing",
    author: "Nadia Pratama",
    rating: 4.9,
    genres: ["Mystery", "Fantasy", "Slice of Life", "Drama"],
    synopsis:
      "Setiap buku di perpustakaan tua ini menyimpan satu ingatan yang hilang dari pemiliknya. Raka, seorang pustakawan baru, menemukan sebuah buku kosong yang menuliskan masa depannya sendiri setiap tengah malam.",
    coverUrl: generateCoverSvg("Catatan Perpustakaan Abu", "Nadia Pratama", "#0c141c", "#134e4a", "#2dd4bf", "Novel"),
    updatedAt: new Date(now - 3 * hour).toISOString(),
    chapters: [1, 2, 3, 4, 5].map((num, idx) => ({
      id: `ashen-library-notes-ch-${num}`,
      number: num,
      title: ["Lentera di Gang Tua", "Segel Perak yang Retak", "Tamu Tanpa Bayangan", "Halaman Tujuh Belas", "Lonceng Tengah Malam"][idx],
      releasedAt: new Date(now - [11 * day, 8 * day, 4 * day, 18 * hour, 3 * hour][idx]).toISOString(),
      sourceName: "metoyatl Original",
      content: makeNovelContent("Catatan Perpustakaan Abu", num),
    })),
  },
  {
    id: "sr-4",
    slug: "celestial-alchemy-sect",
    title: "Celestial Alchemy Sect",
    altTitles: ["Sekte Alkimia Langit", "天丹宗"],
    type: "Manhua",
    status: "Ongoing",
    author: "Chen Wei",
    artist: "Jade Ink Studio",
    rating: 4.6,
    genres: ["Action", "Cultivation", "Fantasy", "Comedy"],
    synopsis:
      "Diusir dari sekte utama karena dianggap tidak berbakat, Lin Feng justru menemukan tungku alkimia purba di jurang terlarang. Kini setiap pil buatannya mengguncang dunia kultivasi.",
    coverUrl: generateCoverSvg("Celestial Alchemy Sect", "Chen Wei", "#1e1b2e", "#78350f", "#fbbf24", "Manhua"),
    updatedAt: new Date(now - 5 * hour).toISOString(),
    chapters: makeComicChapters(
      "celestial-alchemy-sect",
      "Celestial Alchemy Sect",
      [1, 2, 3, 4],
      [9 * day, 6 * day, 2 * day, 5 * hour],
      "#1e1b2e",
      "#78350f",
      "#fbbf24",
      "Komiku"
    ),
  },
  {
    id: "sr-5",
    slug: "architect-of-dawn",
    title: "Architect of Dawn",
    altTitles: ["Arsitek Fajar", "새벽의 건축가"],
    type: "Manhwa",
    status: "Ongoing",
    author: "Park Seo-jun",
    artist: "BlueGrid",
    rating: 4.8,
    genres: ["Fantasy", "Isekai", "Comedy", "Adventure"],
    synopsis:
      "Seorang insinyur sipil terbangun di dunia fantasi sebagai bangsawan bangkrut. Alih-alih menjadi pahlawan pedang, ia memilih membangun saluran air, jembatan, dan benteng anti-monster.",
    coverUrl: generateCoverSvg("Architect of Dawn", "Park Seo-jun", "#0b1120", "#1e3a8a", "#38bdf8", "Manhwa"),
    updatedAt: new Date(now - 9 * hour).toISOString(),
    chapters: makeComicChapters(
      "architect-of-dawn",
      "Architect of Dawn",
      [1, 2, 3, 4],
      [8 * day, 5 * day, 2 * day, 9 * hour],
      "#0b1120",
      "#1e3a8a",
      "#38bdf8",
      "Voratoon"
    ),
  },
  {
    id: "sr-6",
    slug: "whispering-rain-kyoto",
    title: "Hujan Pelan di Kyoto",
    altTitles: ["Whispering Rain in Kyoto"],
    type: "Novel",
    status: "Completed",
    author: "Bima Santoso",
    rating: 4.7,
    genres: ["Romance", "Slice of Life", "Drama"],
    synopsis:
      "Dua orang asing yang selalu bertemu di kedai teh yang sama setiap musim hujan. Lewat surat-surat singkat yang ditinggalkan di balik cangkir keramik, keduanya perlahan membuka cerita masing-masing.",
    coverUrl: generateCoverSvg("Hujan Pelan di Kyoto", "Bima Santoso", "#1c1917", "#4c1d95", "#c084fc", "Novel"),
    updatedAt: new Date(now - 1 * day).toISOString(),
    chapters: [1, 2, 3, 4].map((num, idx) => ({
      id: `whispering-rain-kyoto-ch-${num}`,
      number: num,
      title: ["Kedai Teh di Sudut Jalan", "Payung Berwarna Biru Tua", "Surat Tanpa Nama", "Musim Panas yang Datang"][idx],
      releasedAt: new Date(now - [15 * day, 10 * day, 4 * day, 1 * day][idx]).toISOString(),
      sourceName: "metoyatl Original",
      content: makeNovelContent("Hujan Pelan di Kyoto", num),
    })),
  },
  {
    id: "sr-7",
    slug: "starlight-messenger",
    title: "Starlight Messenger",
    altTitles: ["Kurir Cahaya Bintang", "星光の使者"],
    type: "Manga",
    status: "Ongoing",
    author: "Aoi Sato",
    artist: "Aoi Sato",
    rating: 4.7,
    genres: ["Sci-Fi", "Adventure", "Slice of Life"],
    synopsis:
      "Di dunia pulau-pulau melayang, seorang kurir muda mengantar paket antar-awan menggunakan pesawat tua milik kakeknya demi mencari kota yang hilang dari peta.",
    coverUrl: generateCoverSvg("Starlight Messenger", "Aoi Sato", "#0f172a", "#164e63", "#67e8f9", "Manga"),
    updatedAt: new Date(now - 1.5 * day).toISOString(),
    chapters: makeComicChapters(
      "starlight-messenger",
      "Starlight Messenger",
      [1, 2, 3],
      [12 * day, 6 * day, 1.5 * day],
      "#0f172a",
      "#164e63",
      "#67e8f9",
      "MangaDex API"
    ),
  },
  {
    id: "sr-8",
    slug: "immortal-blade-echo",
    title: "Immortal Blade Echo",
    altTitles: ["Gema Pedang Abadi", "仙剑回响"],
    type: "Manhua",
    status: "Ongoing",
    author: "Zhao Ming",
    artist: "CloudBrush",
    rating: 4.5,
    genres: ["Action", "Martial Arts", "Fantasy"],
    synopsis:
      "Setelah seribu tahun tersegel di dalam batu nisan, pendekar pedang legendaris terbangun di tubuh seorang murid biasa. Ia memulai ulang perjalanannya dari desa terpencil.",
    coverUrl: generateCoverSvg("Immortal Blade Echo", "Zhao Ming", "#111827", "#064e3b", "#34d399", "Manhua"),
    updatedAt: new Date(now - 2 * day).toISOString(),
    chapters: makeComicChapters(
      "immortal-blade-echo",
      "Immortal Blade Echo",
      [1, 2, 3],
      [11 * day, 6 * day, 2 * day],
      "#111827",
      "#064e3b",
      "#34d399",
      "Komiku"
    ),
  },
];

export const ALL_GENRES = Array.from(new Set(MOCK_SERIES.flatMap((s) => s.genres))).sort();

export const INITIAL_COMMENTS: CommentItem[] = [
  {
    id: "cm-1",
    seriesSlug: "chronicle-of-eclipse",
    chapterNumber: null,
    userId: "demo-1",
    userName: "Rizky Pratama",
    content: "Panel pertarungan di chapter terbaru benar-benar rapi dan tempo ceritanya enak banget diikuti!",
    createdAt: new Date(now - 45 * min).toISOString(),
  },
  {
    id: "cm-2",
    seriesSlug: "chronicle-of-eclipse",
    chapterNumber: 6,
    userId: "demo-2",
    userName: "Siti Rahma",
    content: "Cliffhanger-nya bikin tidak sabar menunggu chapter 7 minggu depan.",
    createdAt: new Date(now - 18 * min).toISOString(),
  },
  {
    id: "cm-3",
    seriesSlug: "ashen-library-notes",
    chapterNumber: null,
    userId: "demo-3",
    userName: "Dimas Arya",
    content: "Tipografi novelnya nyaman sekali di mata saat baca pakai dark mode malam-malam.",
    createdAt: new Date(now - 2 * hour).toISOString(),
  },
];

export function getSeriesBySlug(slug: string): Series | undefined {
  return MOCK_SERIES.find((s) => s.slug === slug);
}

export function getSortedLatestUpdates(): Series[] {
  return [...MOCK_SERIES].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
}

export function getSeriesByType(types: SeriesType[]): Series[] {
  return getSortedLatestUpdates().filter((s) => types.includes(s.type));
}
