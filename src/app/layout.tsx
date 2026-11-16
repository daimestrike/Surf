import type { Metadata } from "next";
import { Inter, Playfair_Display } from "next/font/google";
import "./globals.css";
import { themeBootScript } from "@/lib/themes";

const inter = Inter({ subsets: ["latin", "cyrillic"], variable: "--font-inter" });
const playfair = Playfair_Display({
  subsets: ["latin", "cyrillic"],
  variable: "--font-playfair",
  style: ["normal", "italic"],
  weight: ["400", "700", "900"],
});

export const metadata: Metadata = {
  title: "WBSurf Admin",
  description: "Панель управления бизнес-клубом",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru" className="h-full" suppressHydrationWarning>
      <head>
        {/* Ставит выбранный фон до первой отрисовки — иначе панель моргает фоном по умолчанию.
            Скрипт меняет атрибуты <html> до гидрации — отсюда suppressHydrationWarning */}
        <script dangerouslySetInnerHTML={{ __html: themeBootScript() }} />
      </head>
      <body className={`${inter.variable} ${playfair.variable} ${inter.className} h-full bg-gray-50 antialiased`}>{children}</body>
    </html>
  );
}
