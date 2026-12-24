import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Geist, League_Gothic } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin", "latin-ext"],
});

const leagueGothic = League_Gothic({
  variable: "--font-league-gothic",
  subsets: ["latin", "latin-ext"],
});

export const metadata: Metadata = {
  title: "6 Degrees of Kevin Bacon",
  description:
    "Connect two film names through shared credits. Three puzzles, twelve guesses each.",
};

export const viewport: Viewport = {
  colorScheme: "dark",
  themeColor: "#0c0c0d",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${leagueGothic.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
