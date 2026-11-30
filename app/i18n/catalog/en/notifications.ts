import type { notificationsDe } from "../de/notifications";

export const notificationsEn = {
  "notifications.meta.list": "Notifications · Jiangtang",
  "notifications.title": "Notifications",
  "notifications.subtitle": "Assignments, due dates, booking conflicts, warranty expiries.",
  "notifications.empty": "Nothing here — you are all caught up.",
  "notifications.markAll": "Mark all as read",
  "notifications.markRead": "Mark as read",
  "notifications.unread": "{count} unread",
  "notifications.allRead": "All read",
  "notifications.type.TASK_ASSIGNED": "Assigned to “{title}”",
  "notifications.type.TASK_DUE_SOON": "“{title}” is due on {date}",
  "notifications.type.BOOKING_CONFLICT": "Booking conflict: {detail}",
  "notifications.type.WARRANTY_EXPIRING": "Warranty of “{name}” expires on {date}",
  "notifications.email.subject.TASK_ASSIGNED": "Assigned to “{item}”",
  "notifications.email.subject.TASK_DUE_SOON": "Due soon: {item}",
  "notifications.email.subject.BOOKING_CONFLICT": "Booking conflict: {item}",
  "notifications.email.subject.WARRANTY_EXPIRING": "Warranty expiring: {item}",
  "notifications.type.COMMENT_ADDED": "New comment on “{title}”",
  "notifications.email.subject.COMMENT_ADDED": "New comment: {item}",
  "notifications.email.more": "{title} and {count} more",
  "shell.notifications": "Notifications",
} satisfies Record<keyof typeof notificationsDe, string>;
