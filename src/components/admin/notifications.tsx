"use client";

import { createContext, useContext, useEffect, useRef, useState, useCallback } from "react";
import { MessageSquare, UserPlus, Calendar, X } from "lucide-react";

interface Toast {
  id: string;
  type: "dialog" | "user" | "event";
  title: string;
  body: string;
  href: string;
}

const NotifContext = createContext<{ push: (t: Omit<Toast, "id">) => void }>({ push: () => {} });
export const useNotif = () => useContext(NotifContext);

const ICONS = {
  dialog: MessageSquare,
  user: UserPlus,
  event: Calendar,
};

const IG_GRADIENT = "linear-gradient(135deg, #F58529 0%, #DD2A7B 40%, #8134AF 72%, #515BD4 100%)";

function ToastItem({ toast, onRemove }: { toast: Toast; onRemove: () => void }) {
  const Icon = ICONS[toast.type];
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    requestAnimationFrame(() => setVisible(true));
    const t = setTimeout(() => {
      setVisible(false);
      setTimeout(onRemove, 400);
    }, 5000);
    return () => clearTimeout(t);
  }, []);

  return (
    <a
      href={toast.href}
      className="flex items-center gap-3 w-[320px] rounded-2xl overflow-hidden cursor-pointer select-none"
      style={{
        background: "rgba(30,30,30,0.92)",
        backdropFilter: "blur(20px)",
        WebkitBackdropFilter: "blur(20px)",
        boxShadow: "0 8px 32px rgba(0,0,0,0.35)",
        transform: visible ? "translateY(0) scale(1)" : "translateY(16px) scale(0.96)",
        opacity: visible ? 1 : 0,
        transition: "transform 0.35s cubic-bezier(0.34,1.56,0.64,1), opacity 0.3s ease",
      }}
      onClick={onRemove}
    >
      {/* Instagram gradient left bar */}
      <div className="w-1 self-stretch shrink-0" style={{ background: IG_GRADIENT }} />

      {/* Icon */}
      <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ml-2"
        style={{ background: IG_GRADIENT }}>
        <Icon className="h-4 w-4 text-white" />
      </div>

      {/* Text */}
      <div className="flex-1 min-w-0 py-3.5">
        <p className="text-[13px] font-semibold text-white leading-tight truncate">{toast.title}</p>
        <p className="text-[11px] text-white/60 truncate mt-0.5">{toast.body}</p>
      </div>

      {/* Close */}
      <button
        onClick={e => { e.preventDefault(); e.stopPropagation(); setVisible(false); setTimeout(onRemove, 400); }}
        className="w-8 h-8 flex items-center justify-center shrink-0 mr-1 rounded-full hover:bg-white/10 transition-colors"
      >
        <X className="h-3.5 w-3.5 text-white/40" />
      </button>
    </a>
  );
}

export function NotificationsProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const prevData = useRef<{ dialogCount: number; userCount: number } | null>(null);

  const push = useCallback((t: Omit<Toast, "id">) => {
    setToasts(prev => [...prev, { ...t, id: Math.random().toString(36).slice(2) }]);
  }, []);

  const remove = useCallback((id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  // Трекаем ID диалогов и последнего юзера чтобы не пропустить повторные запросы
  const seenDialogIds = useRef<Set<string>>(new Set());
  const prevUserId = useRef<string | null>(null);
  const initialized = useRef(false);

  useEffect(() => {
    const check = async () => {
      try {
        const r = await fetch("/api/notifications/poll");
        if (!r.ok) return;
        const data = await r.json();

        const dialogs: Array<{ id: string; userName: string; lastMessage: string }> =
          data.needsManagerDialogs ?? [];
        const latestUserId: string | null = data.latestUserId ?? null;
        const latestUserName: string | null = data.latestUserName ?? null;

        if (!initialized.current) {
          // Первый запрос — просто сохраняем снимок, не показываем уведомления
          dialogs.forEach(d => seenDialogIds.current.add(d.id));
          prevUserId.current = latestUserId;
          initialized.current = true;
          return;
        }

        // Новые needs_manager диалоги — те которых не было в снимке
        for (const d of dialogs) {
          if (!seenDialogIds.current.has(d.id)) {
            seenDialogIds.current.add(d.id);
            push({
              type: "dialog",
              title: `${d.userName} ждёт менеджера`,
              body: d.lastMessage
                ? d.lastMessage.replace(/<[^>]+>/g, "").slice(0, 80)
                : "Запрос к менеджеру",
              href: "/dialogs",
            });
          }
        }

        // Диалог закрыли/сбросили — убираем из seen чтобы если снова появится — снова уведомить
        const currentIds = new Set(dialogs.map(d => d.id));
        for (const id of seenDialogIds.current) {
          if (!currentIds.has(id)) seenDialogIds.current.delete(id);
        }

        // Новый резидент
        if (latestUserId && latestUserId !== prevUserId.current) {
          prevUserId.current = latestUserId;
          push({
            type: "user",
            title: "Новый резидент",
            body: latestUserName ?? "Новый пользователь зарегистрирован",
            href: "/users",
          });
        }
      } catch {}
    };

    check();
    const t = setInterval(check, 5_000);
    return () => clearInterval(t);
  }, [push]);

  return (
    <NotifContext.Provider value={{ push }}>
      {children}

      {/* Toast container — bottom right */}
      <div className="fixed bottom-6 right-6 z-[9999] flex flex-col gap-2 items-end pointer-events-none">
        {toasts.map(t => (
          <div key={t.id} className="pointer-events-auto">
            <ToastItem toast={t} onRemove={() => remove(t.id)} />
          </div>
        ))}
      </div>
    </NotifContext.Provider>
  );
}
