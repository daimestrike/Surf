"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Sparkles, X, Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { RELEASE_SLIDES } from "@/lib/release-notes";

/** Открыть окно из любого места панели — например, из меню */
export const openWhatsNew = () => window.dispatchEvent(new Event("whats-new:open"));

/**
 * «Что нового» — показывается каждому аккаунту один раз после обновления.
 * Слайд: скриншот, что изменилось и зачем, ссылка в раздел. Закрыли окно —
 * отмечаем на сервере, что этот выпуск человек видел.
 *
 * Само окно показывает только новое — слайды выпусков позже того, что
 * человек уже видел. Из меню — все, свежее первым
 */
export function WhatsNew() {
  const [open, setOpen] = useState(false);
  const [superAdmin, setSuperAdmin] = useState(false);
  const [i, setI] = useState(0);
  /** Показывать слайды новее этого выпуска; "" — все */
  const [since, setSince] = useState("");

  useEffect(() => {
    fetch("/api/whats-new").then(r => (r.ok ? r.json() : null)).then(d => {
      if (!d) return;
      setSuperAdmin(!!d.superAdmin);
      if (d.seen) return;
      const since = d.seenRelease ?? "";
      // Нового для этого человека нет (всё новое — для супер-админа) — молча отмечаем выпуск
      if (!RELEASE_SLIDES.some(s => (!s.superOnly || d.superAdmin) && s.release > since)) {
        fetch("/api/whats-new", { method: "POST" }).catch(() => {});
        return;
      }
      setSince(since); setOpen(true);
    }).catch(() => {});
    const reopen = () => { setI(0); setSince(""); setOpen(true); };
    window.addEventListener("whats-new:open", reopen);
    return () => window.removeEventListener("whats-new:open", reopen);
  }, []);

  const slides = RELEASE_SLIDES.filter(s => (!s.superOnly || superAdmin) && s.release > since);
  const close = useCallback(() => {
    setOpen(false);
    fetch("/api/whats-new", { method: "POST" }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key === "ArrowRight") setI(n => Math.min(n + 1, slides.length - 1));
      if (e.key === "ArrowLeft") setI(n => Math.max(n - 1, 0));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close, slides.length]);

  if (!open || !slides.length) return null;
  const s = slides[Math.min(i, slides.length - 1)];
  const last = i >= slides.length - 1;

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/40 backdrop-blur-[2px] p-3 sm:p-6" onClick={close}>
      <div role="dialog" aria-modal="true" aria-label="Что нового в панели" onClick={e => e.stopPropagation()}
        className="relative flex max-h-full w-full max-w-5xl flex-col overflow-hidden rounded-3xl bg-white shadow-[0_24px_80px_rgba(0,0,0,0.25)]">
        <div className="flex items-center gap-2 border-b border-black/[0.06] px-5 py-3.5">
          <Sparkles className="h-4 w-4 text-amber-500" />
          <p className="text-[13px] font-semibold text-[#111]">Что нового в панели</p>
          <span className="text-[12px] text-[#86868b] tabular-nums">{i + 1} из {slides.length}</span>
          <button onClick={close} aria-label="Закрыть" className="ml-auto h-8 w-8 rounded-full bg-black/[0.05] flex items-center justify-center hover:bg-black/[0.1]"><X className="h-4 w-4 text-[#3f3f44]" /></button>
        </div>

        <div className={cn("grid min-h-0 flex-1 overflow-y-auto", s.image && "md:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]")}>
          {/* Скриншот — как это выглядит сейчас. Без него слайд — только текст */}
          {s.image && (
            <div className="bg-[#f2f2f4] p-3 sm:p-4 flex items-start justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img key={s.image} src={s.image} alt={s.title} className="w-full rounded-xl border border-black/[0.06] shadow-sm" />
            </div>
          )}
          <div className={cn("p-5 sm:p-6 space-y-4", !s.image && "mx-auto w-full max-w-2xl sm:py-8")}>
            <h2 className="font-heading text-[22px] font-bold leading-tight tracking-[-0.02em] text-[#111]">{s.title}</h2>
            <div className="rounded-2xl bg-amber-50/70 px-4 py-3">
              <p className="text-[10.5px] uppercase tracking-wide font-semibold text-amber-700 mb-1">Зачем</p>
              <p className="text-[13px] leading-relaxed text-[#5b4a1f]">{s.why}</p>
            </div>
            <ul className="space-y-2">
              {s.points.map(p => (
                <li key={p} className="flex gap-2 text-[13px] leading-relaxed text-[#333]">
                  <Check className="mt-1 h-3.5 w-3.5 shrink-0 text-emerald-600" />{p}
                </li>
              ))}
            </ul>
            {s.href && (
              <Link href={s.href} onClick={close} className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#111] underline underline-offset-4">
                Открыть раздел<ArrowRight className="h-3.5 w-3.5" />
              </Link>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 border-t border-black/[0.06] px-5 py-3">
          <div className="flex flex-wrap gap-1.5">
            {slides.map((sl, n) => (
              <button key={sl.title} onClick={() => setI(n)} aria-label={sl.title} title={sl.title}
                className={cn("h-2 rounded-full transition-all", n === i ? "w-6 bg-[#111]" : "w-2 bg-black/15 hover:bg-black/30")} />
            ))}
          </div>
          <div className="ml-auto flex gap-2">
            {i > 0 && (
              <button onClick={() => setI(n => n - 1)} className="h-9 px-3 rounded-xl border border-black/10 text-[13px] text-[#333] inline-flex items-center gap-1.5 hover:bg-black/[0.03]">
                <ArrowLeft className="h-3.5 w-3.5" />Назад
              </button>
            )}
            <button onClick={() => (last ? close() : setI(n => n + 1))}
              className="h-9 px-4 rounded-xl bg-[#111] text-white text-[13px] font-medium inline-flex items-center gap-1.5 hover:bg-[#222]">
              {last ? "Понятно" : <>Далее<ArrowRight className="h-3.5 w-3.5" /></>}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
