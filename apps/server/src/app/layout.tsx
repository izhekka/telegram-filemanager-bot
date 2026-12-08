import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Telegram Media Archiver",
  description: "Serverless catalog API — see /api/files and /api/config.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
