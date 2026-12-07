"use client";

import { useState } from "react";
import { playerActions, usePlayer } from "@/lib/player/usePlayer";

const durations = [15, 30, 45, 60];

function remaining(deadline: number) {
  const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function SleepTimerControl() {
  const player = usePlayer();
  const [open, setOpen] = useState(false);
  const active = player.sleepTimer !== null;
  const label = typeof player.sleepTimer === "number" ? `Sleep timer ${remaining(player.sleepTimer)} remaining` : player.sleepTimer === "end" ? "Sleep timer at end of track" : "Sleep timer off";

  return <div className="sleep-timer-wrap">
    <button className={`sleep-timer-button ${active ? "mode-active" : ""}`} type="button" aria-label={label} aria-pressed={active} title={label} onClick={() => setOpen((value) => !value)}>◷</button>
    {open && <div className="sleep-timer-menu" role="dialog" aria-label="Sleep timer">
      <strong>Sleep timer</strong>
      <span>{typeof player.sleepTimer === "number" ? `${remaining(player.sleepTimer)} left` : player.sleepTimer === "end" ? "Stops after this song" : "Choose when playback stops"}</span>
      {durations.map((minutes) => <button type="button" key={minutes} onClick={() => { playerActions.setSleepTimer(Date.now() + minutes * 60_000); setOpen(false); }}>{minutes} minutes</button>)}
      <button type="button" disabled={!player.current} onClick={() => { playerActions.setSleepTimer("end"); setOpen(false); }}>At end of track</button>
      {active && <button type="button" className="sleep-timer-cancel" onClick={() => { playerActions.setSleepTimer(null); setOpen(false); }}>Turn off</button>}
    </div>}
  </div>;
}
