import { Suspense } from "react";
import { connection } from "next/server";
import { PlaylistExperience } from "@/components/playlist-experience";

export default function PlaylistPage({ params }: PageProps<"/playlist/[id]">) {
  return <Suspense fallback={<div className="subpage"><p className="search-message" role="status">Loading playlist…</p></div>}><PlaylistContent params={params} /></Suspense>;
}

async function PlaylistContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await connection();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return <div className="subpage"><h1>Playlist not found.</h1></div>;
  return <div className="subpage"><PlaylistExperience id={id} /></div>;
}
