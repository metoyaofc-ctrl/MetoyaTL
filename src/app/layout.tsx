import type { Metadata } from "next";
import { Inter, Lora } from "next/font/google";
import { Providers } from "@/components/Providers";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const lora = Lora({ subsets: ["latin"], variable: "--font-lora", display: "swap" });

export const metadata: Metadata = {
  title: "metoyatl — Baca Manga, Manhwa, Manhua & Novel",
  description:
    "Platform baca Manga, Manhwa, Manhua, dan Novel modern yang ringan, cepat, responsif, dan nyaman di mata.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="id" className="dark" suppressHydrationWarning>
      <body className={`${inter.variable} ${lora.variable} font-sans`}>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
