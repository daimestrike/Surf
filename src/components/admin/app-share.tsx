"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Download, ExternalLink, MessageSquare, Smartphone } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { InviteLink } from "@/components/ui/invite-link";
import { OPEN_APP_SHARE } from "@/components/admin/search-events";
import { useCanAccess } from "@/components/admin/role-context";
import { APP_TITLE } from "@/lib/reply-templates";

interface AppInfo {
  pageUrl: string;
  downloadUrl: string;
  invite: string;
  release: { versionName: string; file: string; size: string; publishedAt: string } | null;
}

async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return; } catch { /* ниже — запасной путь */ }
  const area = document.createElement("textarea");
  area.value = text;
  document.body.appendChild(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}

/**
 * «Приложение для Android»: ссылка на страницу скачивания, QR для встречи,
 * сам APK — переслать файлом в WhatsApp или Telegram, — и готовый текст.
 * Открывается из меню слева и из поиска (⌘K)
 */
export function AppShare() {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [error, setError] = useState(false);
  const [copied, setCopied] = useState(false);
  const canAccess = useCanAccess();

  useEffect(() => {
    const show = () => {
      setOpen(true);
      setError(false);
      fetch("/api/android-app", { cache: "no-store" })
        .then(r => (r.ok ? r.json() : Promise.reject()))
        .then(setInfo)
        .catch(() => setError(true));
    };
    window.addEventListener(OPEN_APP_SHARE, show);
    return () => window.removeEventListener(OPEN_APP_SHARE, show);
  }, []);

  const copyInvite = async () => {
    if (!info) return;
    await copyText(info.invite);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const r = info?.release;

  return (
    <Modal open={open} onClose={() => setOpen(false)} title="Приложение для Android">
      {error ? (
        <p className="text-[13px] text-red-600">Не удалось загрузить ссылку. Обновите страницу и попробуйте ещё раз.</p>
      ) : !info ? (
        <div className="h-[220px] rounded-xl bg-black/[0.03] animate-pulse" />
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/app-icon.png" alt="" className="h-12 w-12 rounded-[14px]" />
            <div className="min-w-0">
              <p className="text-[14px] font-semibold text-[#111]">Квантум</p>
              {r ? (
                <p className="text-[12px] text-[#545458]">
                  Версия {r.versionName} · {r.size} · выложена {new Date(r.publishedAt).toLocaleDateString("ru-RU", { day: "numeric", month: "long", timeZone: "Europe/Moscow" })}
                </p>
              ) : (
                <p className="text-[12px] text-amber-700">Файл приложения ещё не выложен: страница покажет «скоро появится»</p>
              )}
            </div>
          </div>

          <InviteLink
            url={info.pageUrl}
            label="Ссылка для резидента: страница со скачиванием и инструкцией"
            qrHint="Покажите на встрече: камера телефона откроет страницу скачивания"
          />

          <div className="grid gap-2 sm:grid-cols-2">
            <button type="button" onClick={copyInvite}
              className="h-10 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#111] px-3 text-[13px] font-medium text-white hover:bg-black">
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? "Текст скопирован" : "Скопировать приглашение"}
            </button>
            {r ? (
              <a href={info.downloadUrl} download={r.file}
                className="h-10 inline-flex items-center justify-center gap-1.5 rounded-xl border border-black/10 bg-white px-3 text-[13px] font-medium text-[#111] hover:border-black/25">
                <Download className="h-4 w-4" />Скачать APK ({r.size})
              </a>
            ) : (
              <span className="h-10 inline-flex items-center justify-center gap-1.5 rounded-xl border border-black/[0.06] px-3 text-[13px] text-[#86868b]">
                <Download className="h-4 w-4" />APK пока нет
              </span>
            )}
          </div>

          <pre className="whitespace-pre-wrap rounded-xl bg-black/[0.03] px-3.5 py-3 font-sans text-[12px] leading-relaxed text-[#3f3f44]">{info.invite}</pre>

          <ul className="space-y-1.5 text-[12px] leading-relaxed text-[#545458]">
            <li className="flex gap-2"><Smartphone className="h-3.5 w-3.5 mt-0.5 shrink-0 text-[#6e6e73]" />
              <span><b className="font-medium text-[#111]">Файл</b> можно переслать прямо в WhatsApp или Telegram: человек нажмёт на него и установит.</span>
            </li>
            {canAccess("/dialogs") && (
              <li className="flex gap-2"><MessageSquare className="h-3.5 w-3.5 mt-0.5 shrink-0 text-[#6e6e73]" />
                <span>В «Диалогах» есть шаблон «{APP_TITLE}» — ссылка уйдёт от бота клуба с именем человека.</span>
              </li>
            )}
            <li className="flex gap-2"><ExternalLink className="h-3.5 w-3.5 mt-0.5 shrink-0 text-[#6e6e73]" />
              <a href={info.pageUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-[#111]">Открыть страницу скачивания</a>
            </li>
          </ul>
        </div>
      )}
    </Modal>
  );
}
