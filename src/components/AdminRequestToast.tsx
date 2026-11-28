import { Bell, X } from 'lucide-react';
import type { AdminNotification } from '../hooks/useStationSocket';

interface AdminRequestToastProps {
  notifications: AdminNotification[];
  onDismiss: (id: string) => void;
  onClear: () => void;
}

/** Admins-only popup for incoming queue requests. */
export function AdminRequestToast({ notifications, onDismiss, onClear }: AdminRequestToastProps) {
  if (notifications.length === 0) return null;

  const requestOsPermission = async () => {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try {
        await Notification.requestPermission();
      } catch {
        // ignore
      }
    }
  };

  return (
    <div
      role="region"
      aria-label="Queue request notifications"
      className="fixed bottom-4 right-4 z-[90] flex w-[min(92vw,360px)] flex-col gap-2"
    >
      <div className="flex items-center justify-between rounded-lg border border-white/10 bg-[#121216] px-3 py-2 shadow-lg">
        <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#F5DF00]">
          <Bell className="h-3.5 w-3.5" aria-hidden="true" />
          {notifications.length} queue request{notifications.length === 1 ? '' : 's'}
        </span>
        <div className="flex items-center gap-1">
          {typeof Notification !== 'undefined' && Notification.permission === 'default' && (
            <button
              type="button"
              onClick={requestOsPermission}
              className="rounded px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/[0.06]"
            >
              Enable notifications
            </button>
          )}
          <button
            type="button"
            onClick={onClear}
            className="rounded px-2 py-1 text-[11px] text-zinc-400 hover:bg-white/[0.06] hover:text-white"
          >
            Clear
          </button>
        </div>
      </div>

      <ul className="flex max-h-[50vh] flex-col gap-2 overflow-auto">
        {notifications.map((n) => (
          <li
            key={n.id}
            className="rounded-lg border border-[#F5DF00]/30 bg-[#0A0A0C] p-3 shadow-lg"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[10px] uppercase tracking-wider text-[#F5DF00]">
                  New queue request · {n.requestedBy}
                </div>
                <div className="truncate text-sm font-semibold text-white">{n.title}</div>
                <div className="truncate text-xs text-zinc-400">{n.artist}</div>
              </div>
              <button
                type="button"
                onClick={() => onDismiss(n.id)}
                aria-label="Dismiss"
                className="shrink-0 rounded p-1 text-zinc-400 hover:bg-white/[0.06] hover:text-white"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
