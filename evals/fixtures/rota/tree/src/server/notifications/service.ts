import { and, count, desc, eq, isNull } from "drizzle-orm";

import { db } from "@/db";
import { notifications, type Notification, type NotificationKind } from "@/db/schema";

export interface NewNotification {
  userId: string;
  venueId: string | null;
  kind: NotificationKind;
  title: string;
  body?: string | null;
  href?: string | null;
}

/** Adds in-app notifications; one insert however many people are told. */
export async function notify(items: NewNotification[]): Promise<void> {
  if (items.length === 0) return;
  await db.insert(notifications).values(items);
}

export async function listNotifications(userId: string, limit = 50): Promise<Notification[]> {
  return db
    .select()
    .from(notifications)
    .where(eq(notifications.userId, userId))
    .orderBy(desc(notifications.createdAt))
    .limit(limit);
}

export async function unreadCount(userId: string): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  return row?.value ?? 0;
}

/** Marks one of the user's own notifications as read. */
export async function markRead(userId: string, notificationId: string): Promise<void> {
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.id, notificationId), eq(notifications.userId, userId)));
}

export async function markAllRead(userId: string): Promise<void> {
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
}
