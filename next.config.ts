import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
    remotePatterns: [
      { protocol: "https", hostname: "uploads.mangadex.org" },
      { protocol: "https", hostname: "**.komiku.id" },
      { protocol: "https", hostname: "**.voratoon.com" },
    ],
  },
};

export default nextConfig;
