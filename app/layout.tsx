import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SearchLens SEO — Evidence-Backed Organic Search Analysis",
  description:
    "Connect Google Search Console and Google Analytics 4 to diagnose organic performance and prioritize clear, verifiable SEO actions.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased bg-slate-50 text-slate-900">{children}</body>
    </html>
  );
}
