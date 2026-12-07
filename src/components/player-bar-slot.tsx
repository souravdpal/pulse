"use client";

import { usePathname } from "next/navigation";
import { PlayerBar, QueuePanel } from "@/components/player-bar";

export function PlayerBarSlot() {
  const pathname = usePathname();
  return pathname === "/now-playing" ? <QueuePanel /> : <><PlayerBar /><QueuePanel /></>;
}
