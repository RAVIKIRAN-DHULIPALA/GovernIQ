"use client";

import { useEffect, useState } from "react";
import { signOut } from "next-auth/react";
import { usePathname } from "next/navigation";

interface Me {
  user: { id: string; name: string; role: string };
  usage: { used: number; limit: number; remaining: number } | null;
}

export function UserMenu() {
  const pathname = usePathname();
  const [me, setMe] = useState<Me | null>(null);

  useEffect(() => {
    if (pathname === "/login") return;
    fetch("/api/users/me")
      .then((r) => (r.ok ? r.json() : null))
      .then(setMe)
      .catch(() => setMe(null));
  }, [pathname]);

  if (pathname === "/login" || !me) return null;

  return (
    <span className="user-menu">
      <span className="mono-label">
        {me.user.name}
        {me.user.role === "admin" ? " · admin" : ""}
        {me.usage && me.usage.limit !== -1
          ? ` · ${me.usage.remaining}/${me.usage.limit} runs left today`
          : ""}
      </span>
      <button
        className="linkish"
        onClick={() => signOut({ callbackUrl: "/login" })}
      >
        Sign out
      </button>
    </span>
  );
}
