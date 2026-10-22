import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "議會工作台｜會議回報、六寶與電子簽核",
  description: "校級會議資訊公開、代表填報與出席統計、會議六寶、影音紀錄、人事資料及電子簽核。",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-Hant">
      <body className="antialiased">{children}</body>
    </html>
  );
}
