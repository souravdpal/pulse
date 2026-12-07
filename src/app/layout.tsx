import type { Metadata } from "next";
import { PlayerEngine } from "@/components/player-engine";
import { ProgressSaver } from "@/components/progress-saver";
import { AuthSessionProvider } from "@/components/auth-session-provider";
import "./globals.css";

export const metadata: Metadata = {
  title: "Pulse — a little more you",
  description: "A listening space shaped around your sound.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>
        <AuthSessionProvider>
          <PlayerEngine />
          <ProgressSaver />
          {children}
        </AuthSessionProvider>
      </body>
    </html>
  );
}
