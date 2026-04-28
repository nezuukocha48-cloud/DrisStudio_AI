import type { Metadata } from "next";
import "./globals.css";
import { THEME_NO_FLASH_SCRIPT } from "@/components/ThemeToggle";

export const metadata: Metadata = {
  title: "DrisStudio AI — dari ide, jadi video",
  description:
    "Auto script, auto image, auto voice-over. Ketik topik, dapat video vertikal siap upload. Powered by MiniMax, OpenAI, Gemini, ElevenLabs, dan model favorit kamu.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  // `suppressHydrationWarning` prevents React from warning about the class
  // flip performed by the no-flash script before hydration.
  return (
    <html lang="id" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_NO_FLASH_SCRIPT }} />
      </head>
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
