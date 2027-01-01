import type { SeriesType } from "@/types";

export function generateCoverSvg(
  title: string,
  subtitle: string,
  c1: string,
  c2: string,
  accent: string,
  badge: SeriesType
): string {
  const safeTitle = escapeXml(title);
  const safeSub = escapeXml(subtitle);
  const words = safeTitle.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const w of words) {
    if ((current + " " + w).trim().length > 14 && current) {
      lines.push(current.trim());
      current = w;
    } else {
      current = (current + " " + w).trim();
    }
  }
  if (current) lines.push(current);

  const lineSvg = lines
    .slice(0, 4)
    .map(
      (line, i) =>
        `<text x="200" y="${290 + i * 38}" text-anchor="middle" fill="#ffffff" font-family="system-ui, -apple-system, sans-serif" font-weight="800" font-size="30" letter-spacing="-0.5">${line}</text>`
    )
    .join("");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 560" width="400" height="560">
    <defs>
      <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${c1}" />
        <stop offset="100%" stop-color="${c2}" />
      </linearGradient>
      <radialGradient id="glow" cx="50%" cy="32%" r="55%">
        <stop offset="0%" stop-color="${accent}" stop-opacity="0.55" />
        <stop offset="100%" stop-color="${c2}" stop-opacity="0" />
      </radialGradient>
    </defs>
    <rect width="400" height="560" fill="url(#bg)" />
    <rect width="400" height="560" fill="url(#glow)" />
    <circle cx="200" cy="180" r="108" fill="none" stroke="${accent}" stroke-opacity="0.35" stroke-width="2" />
    <circle cx="200" cy="180" r="76" fill="${accent}" fill-opacity="0.16" />
    <path d="M200 112 L222 162 L274 166 L234 200 L246 250 L200 222 L154 250 L166 200 L126 166 L178 162 Z" fill="${accent}" fill-opacity="0.45" />
    <rect x="24" y="24" width="352" height="512" rx="18" fill="none" stroke="#ffffff" stroke-opacity="0.14" stroke-width="1.5" />
    <text x="200" y="72" text-anchor="middle" fill="#ffffff" fill-opacity="0.72" font-family="system-ui, sans-serif" font-weight="700" font-size="13" letter-spacing="4">${badge.toUpperCase()} EDITION</text>
    <rect x="0" y="248" width="400" height="220" fill="#000000" fill-opacity="0.28" />
    ${lineSvg}
    <text x="200" y="492" text-anchor="middle" fill="#ffffff" fill-opacity="0.78" font-family="system-ui, sans-serif" font-weight="500" font-size="15">${safeSub}</text>
  </svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function generateComicPageSvg(
  seriesTitle: string,
  chapterNum: number,
  pageNum: number,
  totalPages: number,
  c1: string,
  c2: string,
  accent: string
): string {
  const safeTitle = escapeXml(seriesTitle);
  const sceneLines = [
    "Di antara kabut fajar, bayangan itu berhenti tepat di ujung jembatan batu.",
    "\"Kau terlambat satu langkah,\" bisiknya pelan sambil mengangkat pedang.",
    "Cahaya biru menyala dari segel kuno — menandai awal pertarungan sesungguhnya.",
    "Angin berputar kencang, mengibarkan jubah hitam di tengah reruntuhan.",
    "Babak ini baru saja dimulai. Tidak ada jalan untuk mundur sekarang.",
  ];
  const caption = escapeXml(sceneLines[(pageNum - 1) % sceneLines.length]);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 1120" width="800" height="1120">
    <defs>
      <linearGradient id="pbg" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="${c1}" />
        <stop offset="100%" stop-color="${c2}" />
      </linearGradient>
    </defs>
    <rect width="800" height="1120" fill="#101218" />
    <text x="40" y="44" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="16" font-weight="600">${safeTitle} • Chapter ${chapterNum}</text>
    <text x="760" y="44" text-anchor="end" fill="#64748b" font-family="system-ui, sans-serif" font-size="15">Hal. ${pageNum}/${totalPages}</text>

    <rect x="40" y="72" width="720" height="420" rx="8" fill="url(#pbg)" stroke="#e2e8f0" stroke-width="4" />
    <circle cx="${180 + (pageNum * 73) % 440}" cy="240" r="95" fill="${accent}" fill-opacity="0.32" />
    <path d="M40 420 L210 290 L380 390 L570 250 L760 400 L760 492 L40 492 Z" fill="#090b10" fill-opacity="0.58" />
    <rect x="68" y="98" width="460" height="66" rx="8" fill="#ffffff" fill-opacity="0.94" />
    <text x="86" y="138" fill="#0f172a" font-family="system-ui, sans-serif" font-size="18" font-weight="600">Adegan ${pageNum} — Panel Pembuka</text>

    <rect x="40" y="520" width="346" height="320" rx="8" fill="#1b2030" stroke="#e2e8f0" stroke-width="4" />
    <polygon points="40,840 180,580 386,760 386,840" fill="${accent}" fill-opacity="0.28" />
    <text x="213" y="680" text-anchor="middle" fill="#e2e8f0" font-family="system-ui, sans-serif" font-size="54" font-weight="900" opacity="0.25">WHOOSH</text>

    <rect x="414" y="520" width="346" height="320" rx="8" fill="#181c28" stroke="#e2e8f0" stroke-width="4" />
    <circle cx="587" cy="680" r="88" fill="${accent}" fill-opacity="0.2" stroke="${accent}" stroke-width="3" stroke-dasharray="10 8" />
    <text x="587" y="690" text-anchor="middle" fill="#ffffff" font-family="system-ui, sans-serif" font-size="22" font-weight="700">HALAMAN ${pageNum}</text>

    <rect x="40" y="868" width="720" height="196" rx="8" fill="url(#pbg)" stroke="#e2e8f0" stroke-width="4" />
    <rect x="76" y="914" width="648" height="104" rx="14" fill="#090b10" fill-opacity="0.82" stroke="${accent}" stroke-width="2" />
    <foreignObject x="102" y="932" width="596" height="72">
      <div xmlns="http://www.w3.org/1999/xhtml" style="color:#f8fafc;font-family:system-ui,sans-serif;font-size:20px;line-height:1.45;text-align:center;">
        ${caption}
      </div>
    </foreignObject>
    <text x="400" y="1096" text-anchor="middle" fill="#475569" font-family="system-ui, sans-serif" font-size="14">metoyatl Demo Artwork • Lazy Loaded SVG Panel</text>
  </svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
