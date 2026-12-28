"use client";

import { useEffect } from "react";
import { markNotificationsRead } from "@/lib/notification-actions";

/**
 * Marks the listed notifications read once the page has been seen. They keep
 * their unread styling until the next visit.
 */
export function MarkNotificationsRead({ ids }: { ids: string[] }) {
  const key = ids.join(",");
  useEffect(() => {
    if (key) void markNotificationsRead(key.split(","));
  }, [key]);
  return null;
}
