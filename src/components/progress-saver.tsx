"use client";

import { useEffect, useRef } from "react";
import { getPlayerState, playerActions, type QueueSource } from "@/lib/player/usePlayer";
import type { Track } from "@/lib/music";
import { useAuthSession } from "@/components/auth-session-provider";

type ResumeRecord = {
  current: Track | null; queue: Track[]; index: number; positionSec: number; durationSec: number;
  volume: number; repeat: "off" | "all" | "one"; shuffle: boolean; queueSource: QueueSource; updatedAt: string;
};

function parseRecord(value: unknown): ResumeRecord | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Partial<ResumeRecord>;
  if (!Array.isArray(record.queue) || !Number.isInteger(record.index) || typeof record.positionSec !== "number" || !Number.isFinite(record.positionSec) || typeof record.updatedAt !== "string") return null;
  const date = Date.parse(record.updatedAt);
  if (!Number.isFinite(date)) return null;
  const current = record.current && typeof record.current === "object" ? record.current : null;
  return { current: current as Track | null, queue: record.queue as Track[], index: record.index!, positionSec: Math.max(0, record.positionSec), durationSec: Math.max(0, Number(record.durationSec) || 0), volume: Math.max(0, Math.min(1, Number(record.volume) || 0)), repeat: record.repeat === "all" || record.repeat === "one" ? record.repeat : "off", shuffle: Boolean(record.shuffle), queueSource: record.queueSource === "playlist" ? "playlist" : "standard", updatedAt: record.updatedAt };
}

export function ProgressSaver() {
  const { user, loading: authLoading } = useAuthSession();
  const storageKey = user ? `pulse:resume:${user.id}` : null;
  const lastServerSave = useRef(0);
  const previousProfile = useRef<string | null>(null);

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    const profile = user?.id ?? "anonymous";
    if (previousProfile.current !== null && previousProfile.current !== profile) {
      playerActions.clear();
      lastServerSave.current = 0;
    }
    previousProfile.current = profile;
    const restore = (record: ResumeRecord) => {
      let current = record.current;
      let index = record.index;
      let position = record.positionSec;
      if (record.durationSec > 0 && position > record.durationSec - 5) {
        index += 1;
        current = record.queue[index] ?? null;
        position = 0;
      }
      if (!current) return;
      playerActions.restore({ current, queue: record.queue, index, queueSource: record.queueSource, position, duration: record.durationSec, volume: record.volume, repeat: record.repeat, shuffle: record.shuffle });
      playerActions.setModes({ repeat: record.repeat, shuffle: record.shuffle });
      playerActions.setVolume(record.volume);
    };
    let local: ResumeRecord | null = null;
    if (storageKey) {
      try { local = parseRecord(JSON.parse(localStorage.getItem(storageKey) ?? "null")); } catch { /* Local resume is optional. */ }
    }
    if (local) restore(local);
    void fetch("/api/progress", { cache: "no-store" }).then((response) => response.ok ? response.json() : null).then((body) => {
      if (cancelled || !body?.progress) return;
      const saved = body.progress;
      const queueValue = typeof saved.queue === "string" ? JSON.parse(saved.queue) : saved.queue;
      if (!queueValue || !Array.isArray(queueValue.items)) return;
      const serverRecord = parseRecord({ current: queueValue.current, queue: queueValue.items, index: saved.index ?? queueValue.index, positionSec: saved.positionSec, durationSec: queueValue.durationSec, volume: saved.volume, repeat: saved.repeat, shuffle: saved.shuffle, queueSource: queueValue.queueSource, updatedAt: saved.updatedAt });
      const localTime = local ? Date.parse(local.updatedAt) : 0;
      if (serverRecord && Date.parse(serverRecord.updatedAt) >= localTime) restore(serverRecord);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [authLoading, storageKey, user?.id]);

  useEffect(() => {
    if (authLoading) return;
    const snapshot = (): ResumeRecord => {
      const current = getPlayerState();
      return { current: current.current, queue: current.queue, index: current.index, positionSec: current.position, durationSec: current.duration, volume: current.volume, repeat: current.repeat, shuffle: current.shuffle, queueSource: current.queueSource, updatedAt: new Date().toISOString() };
    };
    const sendServer = (record: ResumeRecord, beacon = false) => {
      if (!record.current) return;
      const body = JSON.stringify(record);
      if (beacon && navigator.sendBeacon) navigator.sendBeacon("/api/progress", new Blob([body], { type: "application/json" }));
      else void fetch("/api/progress", { method: "PUT", headers: { "Content-Type": "application/json" }, body, keepalive: beacon }).then((response) => { if (response.ok) lastServerSave.current = Date.now(); }).catch(() => undefined);
    };
    const saveLocal = () => {
      const record = snapshot();
      if (!record.current) return;
      if (storageKey) try { localStorage.setItem(storageKey, JSON.stringify(record)); } catch { /* Storage can be disabled or full. */ }
      if (Date.now() - lastServerSave.current >= 10_000) sendServer(record);
    };
    const timer = window.setInterval(saveLocal, 2000);
    const flushBeacon = () => { const record = snapshot(); if (storageKey) try { localStorage.setItem(storageKey, JSON.stringify(record)); } catch { /* Ignore storage failures while closing. */ } sendServer(record, true); };
    const visibility = () => { if (document.visibilityState === "hidden") flushBeacon(); };
    window.addEventListener("pagehide", flushBeacon);
    document.addEventListener("visibilitychange", visibility);
    return () => { window.clearInterval(timer); window.removeEventListener("pagehide", flushBeacon); document.removeEventListener("visibilitychange", visibility); };
  }, [authLoading, storageKey]);
  return null;
}
