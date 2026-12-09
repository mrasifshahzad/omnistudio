import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://omnistudio.tech"),
  title: "OmniStudio",
  description: "Generate images and cinematic videos with consistent characters, in bulk.",
  openGraph: { title: "OmniStudio", url: "/", siteName: "OmniStudio", type: "website" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
