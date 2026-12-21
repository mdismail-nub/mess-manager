import { useEffect, useState, useCallback } from "react";
import { toast } from "sonner";
import {
  getPendingSyncQueue,
  removeSyncQueueItem,
  updateSyncQueueItemStatus,
  countPendingOperations,
  getPendingEntityIds,
} from "./offline-db";
import { saveRecordFn } from "./mess.functions";
import { apiClient, getApiBaseUrl } from "./api-client";
import type { Meal, MemberStatus, Mess } from "./data";

type SyncListener = () => void;

interface ExpenseSyncPayload {
  id?: string;
  date?: string;
  type?: "meal" | "household";
  category?: string;
  description?: string;
  amount?: number;
  member_id?: string | null;
  method?: string;
}

interface PaymentSyncPayload {
  id?: string;
  date: string;
  member_id: string;
  amount: number;
  method?: string;
  reference?: string;
}

interface MemberSyncPayload {
  id?: string;
  name: string;
  phone?: string;
  room?: string;
  status?: MemberStatus;
}

interface NotificationSyncPayload {
  id?: string;
  title: string;
  message: string;
  type?: "notice" | "reminder" | "alert" | "info";
  recipient_id?: string | null;
}

let isSyncInProgress = false;
let lastSyncTimestamp: number | null = null;
const syncListeners = new Set<SyncListener>();

function notifySyncListeners() {
  syncListeners.forEach((l) => {
    try {
      l();
    } catch {
      // ignore
    }
  });
}

/**
 * Check if the browser can actually reach the backend API.
 * Uses /api/health (excluded from Service Worker cache) so offline status is accurate.
 */
export async function checkActualConnectivity(): Promise<boolean> {
  if (typeof window === "undefined") return true;
  if (!navigator.onLine) return false;

  const baseUrl = getApiBaseUrl() ?? "";
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), 2500) : null;

  try {
    const res = await fetch(`${baseUrl}/api/health?_ping=${Date.now()}`, {
      method: "GET",
      cache: "no-store",
      ...(controller ? { signal: controller.signal } : {}),
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

/**
 * Process all pending offline operations and synchronize with the TypeScript backend.
 */
export async function executePendingSync(
  messId?: string,
  onProgress?: (synced: number, total: number) => void,
): Promise<{ success: number; failed: number }> {
  if (isSyncInProgress) {
    return { success: 0, failed: 0 };
  }

  const isOnline = await checkActualConnectivity();
  if (!isOnline) {
    return { success: 0, failed: 0 };
  }

  isSyncInProgress = true;
  notifySyncListeners();

  let successCount = 0;
  let failCount = 0;

  try {
    const queue = await getPendingSyncQueue(messId);
    if (queue.length === 0) {
      isSyncInProgress = false;
      notifySyncListeners();
      return { success: 0, failed: 0 };
    }

    for (const item of queue) {
      if (!item.id) continue;

      try {
        await updateSyncQueueItemStatus(item.id, "syncing");

        if (apiClient.isAvailable()) {
          let apiError: string | null = null;

          if (item.action === "insert") {
            if (item.table === "mess_expenses") {
              const p = (item.payload || {}) as ExpenseSyncPayload;
              const res = await apiClient.expenses.add({
                date: p.date || new Date().toISOString().slice(0, 10),
                type: p.type || "meal",
                category: p.category || "General",
                description: p.description || "",
                amount: Number(p.amount || 0),
                member_id: p.member_id ?? null,
                method: p.method || "Cash",
              });
              if (res.error) apiError = res.error;
            } else if (item.table === "payments") {
              const p = (item.payload || {}) as PaymentSyncPayload;
              const res = await apiClient.payments.record({
                date: p.date,
                member_id: p.member_id,
                amount: Number(p.amount || 0),
                method: p.method || "Cash",
                reference: p.reference || "",
              });
              if (res.error) apiError = res.error;
            } else if (item.table === "mess_members") {
              const p = (item.payload || {}) as MemberSyncPayload;
              const res = await apiClient.members.add({
                name: p.name,
                ...(p.phone !== undefined ? { phone: p.phone } : {}),
                ...(p.room !== undefined ? { room: p.room } : {}),
              });
              if (res.error) apiError = res.error;
            } else if (item.table === "mess_notifications") {
              const p = (item.payload || {}) as NotificationSyncPayload;
              const res = await apiClient.notifications.send({
                title: p.title,
                message: p.message,
                ...(p.type !== undefined ? { type: p.type } : {}),
                recipient_id: p.recipient_id ?? null,
              });
              if (res.error) apiError = res.error;
            }
          } else if (item.action === "upsert") {
            if (item.table === "mess_meals") {
              const meals = (Array.isArray(item.payload) ? item.payload : [item.payload]) as Meal[];
              const res = await apiClient.meals.upsertDaily(meals);
              if (res.error) apiError = res.error;
            }
          } else if (item.action === "update") {
            if (item.table === "mess_members" && item.col === "id") {
              const p = (item.payload || {}) as Partial<MemberSyncPayload>;
              if (p.status) {
                const res = await apiClient.members.updateStatus(String(item.val), p.status);
                if (res.error) apiError = res.error;
              }
            } else if (item.table === "messes") {
              const res = await apiClient.settings.update((item.payload || {}) as Partial<Mess>);
              if (res.error) apiError = res.error;
            } else if (item.table === "mess_expenses" && item.col === "id") {
              const res = await apiClient.expenses.update(
                String(item.val),
                (item.payload || {}) as ExpenseSyncPayload,
              );
              if (res.error) apiError = res.error;
            }
          } else if (item.action === "delete") {
            const payloadObj = item.payload as { id?: string } | undefined;
            const targetId = String(item.val || payloadObj?.id || "");
            if (item.table === "mess_members") {
              const res = await apiClient.members.delete(targetId);
              if (res.error) apiError = res.error;
            } else if (item.table === "mess_expenses") {
              const res = await apiClient.expenses.delete(targetId);
              if (res.error) apiError = res.error;
            } else if (item.table === "payments") {
              const res = await apiClient.payments.delete(targetId);
              if (res.error) apiError = res.error;
            } else if (item.table === "mess_notifications") {
              const res = await apiClient.notifications.delete(targetId);
              if (res.error) apiError = res.error;
            }
          }

          if (apiError) {
            throw new Error(apiError);
          }
        } else {
          const reqData: {
            messId: string;
            table: string;
            action: "insert" | "update" | "upsert" | "delete";
            payload?: unknown;
            col?: string;
            val?: unknown;
          } = {
            messId: item.messId,
            table: item.table,
            action: item.action,
          };
          if (item.payload !== undefined) reqData.payload = item.payload;
          if (item.col !== undefined) reqData.col = item.col;
          if (item.val !== undefined) reqData.val = item.val;

          const res = await saveRecordFn({
            data: reqData,
          });

          if (res && (res as { error?: string }).error) {
            throw new Error((res as { error?: string }).error);
          }
        }

        // Successfully synced
        await removeSyncQueueItem(item.id);
        successCount++;
        if (onProgress) onProgress(successCount, queue.length);
      } catch (err) {
        failCount++;
        const errMsg = err instanceof Error ? err.message : "Sync error";
        await updateSyncQueueItemStatus(item.id, "failed", errMsg);

        // If network dropped mid-sync, abort early
        const stillOnline = await checkActualConnectivity();
        if (!stillOnline) break;
      }
    }

    lastSyncTimestamp = Date.now();

    if (successCount > 0) {
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("mess-sync-complete", { detail: { successCount, messId } }),
        );
      }
      toast.success(
        successCount === 1
          ? "1 offline change synced successfully!"
          : `${successCount} offline changes synced successfully!`,
      );
    }

    if (failCount > 0) {
      toast.error(`${failCount} change(s) could not be synced. Will retry automatically.`);
    }
  } finally {
    isSyncInProgress = false;
    notifySyncListeners();
  }

  return { success: successCount, failed: failCount };
}

/**
 * Register Background Sync event with the Service Worker.
 */
export function registerBackgroundSync() {
  if (typeof window !== "undefined" && "serviceWorker" in navigator && "SyncManager" in window) {
    navigator.serviceWorker.ready
      .then((reg) => {
        // @ts-expect-error SyncManager is standard in modern Chromium
        return reg.sync.register("sync-mess-data");
      })
      .catch(() => {
        // Fallback to foreground sync
      });
  }
}

/**
 * React hook to observe online/offline status and pending sync count.
 * Initializes with `true` so SSR and initial client hydration always match.
 */
export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [pendingCount, setPendingCount] = useState<number>(0);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [lastSync, setLastSync] = useState<number | null>(null);

  const refreshCount = useCallback(async () => {
    const c = await countPendingOperations();
    setPendingCount(c);
    setIsSyncing(isSyncInProgress);
    setLastSync(lastSyncTimestamp);
  }, []);

  const triggerSyncNow = useCallback(async () => {
    const res = await executePendingSync();
    await refreshCount();
    return res;
  }, [refreshCount]);

  useEffect(() => {
    let active = true;
    const browserOnline = typeof navigator !== "undefined" ? navigator.onLine : true;
    setIsOnline(browserOnline);

    if (browserOnline) {
      checkActualConnectivity().then((reachable) => {
        if (!active) return;
        setIsOnline(reachable);
        if (reachable) {
          executePendingSync().then(() => {
            if (active) refreshCount();
          });
        }
      });
    }

    const updateOnline = () => {
      setIsOnline(true);
      executePendingSync().then(() => refreshCount());
    };

    const updateOffline = () => {
      setIsOnline(false);
      refreshCount();
    };

    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOffline);

    const messageHandler = (e: MessageEvent) => {
      if (e.data?.type === "BACKGROUND_SYNC_TRIGGER") {
        executePendingSync().then(() => refreshCount());
      }
    };
    navigator.serviceWorker?.addEventListener("message", messageHandler);

    syncListeners.add(refreshCount);
    refreshCount();

    return () => {
      active = false;
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOffline);
      navigator.serviceWorker?.removeEventListener("message", messageHandler);
      syncListeners.delete(refreshCount);
    };
  }, [refreshCount]);

  return {
    isOnline,
    isSyncing,
    pendingCount,
    lastSync,
    syncNow: triggerSyncNow,
  };
}

/**
 * React hook to get the set of entity IDs currently pending synchronization.
 */
export function usePendingEntities() {
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    let mounted = true;
    const update = async () => {
      const ids = await getPendingEntityIds();
      if (mounted) setPendingIds(ids);
    };

    update();
    syncListeners.add(update);
    return () => {
      mounted = false;
      syncListeners.delete(update);
    };
  }, []);

  return pendingIds;
}
