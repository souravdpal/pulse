"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

type NavItem = { href: string; label: string; icon: string };

export function ActiveNavigation({ items, mobile = false }: { items: NavItem[]; mobile?: boolean }) {
  const pathname = usePathname();
  return items.map((item) => {
    const active = pathname === item.href || (item.href !== "/" && pathname.startsWith(item.href));
    const label = mobile && item.label === "Your library" ? "Library" : item.label;
    return <Link className={mobile ? (active ? "active" : "") : `nav-link ${active ? "active" : ""}`} aria-current={active ? "page" : undefined} href={item.href} key={item.href} title={item.label}>
      <span className={mobile ? undefined : "nav-icon"}>{item.icon}</span>{label}
    </Link>;
  });
}
