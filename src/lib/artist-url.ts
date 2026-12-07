export function artistHref(name: string, artistId?: string) {
  const route = artistId || name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
  return `/artist/${encodeURIComponent(route)}`;
}
