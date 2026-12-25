import Link from "next/link";
import type { ReactNode } from "react";

import { signOutAction } from "@/actions/auth";
import { requireSession } from "@/lib/auth";
import { unreadCount } from "@/server/notifications/service";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await requireSession();
  const unread = await unreadCount(session.userId);

  return (
    <div className="mx-auto max-w-7xl px-4">
      <header className="flex items-center gap-4 py-3 text-sm">
        <Link href="/venues" className="text-base font-bold text-brand-700">
          Rota
        </Link>
        <span className="flex-1" />
        <Link href="/notifications">Notifications{unread > 0 ? ` (${unread})` : ""}</Link>
        <Link href="/account">{session.name}</Link>
        <form action={signOutAction}>
          <button type="submit" className="text-slate-500 hover:text-slate-800">
            Sign out
          </button>
        </form>
      </header>
      <main className="space-y-4 pb-12">{children}</main>
    </div>
  );
}
