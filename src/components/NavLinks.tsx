"use client";

import { usePathname } from "next/navigation";
import Link from "next/link";

const LINKS = [
  { href: "/", label: "Portfolio" },
  { href: "/assess", label: "New Assessment" },
  { href: "/chat", label: "ISO Chat" },
  { href: "/ledger", label: "Compliance Ledger" },
  { href: "/controls", label: "Control Catalogue" },
  { href: "/settings", label: "Settings" }
];

export function NavLinks() {
  const pathname = usePathname();
  if (pathname === "/login") return null;
  return (
    <nav className="nav">
      {LINKS.map((l) => {
        const active =
          l.href === "/" ? pathname === "/" : pathname.startsWith(l.href);
        return (
          <Link key={l.href} href={l.href} className={active ? "active" : ""}>
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
