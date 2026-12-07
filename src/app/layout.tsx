import type { Metadata } from "next";
import { PlayerEngine } from "@/components/player-engine";
import { ProgressSaver } from "@/components/progress-saver";
import "./globals.css";

export const metadata: Metadata = {
  title: "Pulse — a little more you",
  description: "A listening space shaped around your sound.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>
        <PlayerEngine />
        <ProgressSaver />
        {children}
      </body>
    </html>
  );
}
