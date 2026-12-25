import Link from "next/link";

import { markAllNotificationsReadAction } from "@/actions/account";
import { requireSession } from "@/lib/auth";
import { listNotifications } from "@/server/notifications/service";

export default async function NotificationsPage() {
  const session = await requireSession();
  const items = await listNotifications(session.userId);

  async function markAll() {
    "use server";
    await markAllNotificationsReadAction();
  }

  return (
    <>
      <div className="flex items-center justify-between">
        <h1>Notifications</h1>
        <form action={markAll}>
          <button type="submit" className="text-sm text-brand-700 underline">
            Mark all as read
          </button>
        </form>
      </div>
      {items.length === 0 ? <p className="text-sm text-slate-500">Nothing yet.</p> : null}
      <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
        {items.map((item) => (
          <li key={item.id} className={`px-4 py-2 text-sm ${item.readAt ? "text-slate-500" : "font-medium"}`}>
            {item.href ? <Link href={item.href}>{item.title}</Link> : item.title}
            {item.body ? <span className="block font-normal text-slate-600">{item.body}</span> : null}
          </li>
        ))}
      </ul>
    </>
  );
}
