"use client";

import { useRef, useState } from "react";
import { ImagePlus, Link2, X, Loader2 } from "lucide-react";

/**
 * Картинка: файл с компьютера или ссылка. Используется и для обложки
 * мероприятия, и для реквизитов оплаты — подпись задаётся снаружи.
 *
 * Загруженный файл лежит на сервере рядом с базой и отдаётся через
 * /api/payment-image/… — бот берёт его оттуда же.
 */
export function ImageField({
  value, onChange, onError, hint = "JPG, PNG, WEBP или GIF, до 8 МБ. Необязательно.",
}: {
  value: string;
  onChange: (url: string) => void;
  onError: (message: string) => void;
  /** Что это за картинка — пишем по месту использования */
  hint?: string;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [linkMode, setLinkMode] = useState(false);
  const [link, setLink] = useState("");
  const [broken, setBroken] = useState(false);

  const applyLink = () => {
    const v = link.trim();
    if (!v) return;
    setBroken(false);
    setLink("");
    setLinkMode(false);
    onChange(v);
  };

  const upload = async (file: File) => {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/events/payment-image", { method: "POST", body: fd });
      const data = await res.json().catch(() => null);
      if (!res.ok) { onError(data?.error ?? `Не удалось загрузить (HTTP ${res.status})`); return; }
      setBroken(false);
      onChange(data.url);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const remove = async () => {
    // Загруженный файл убираем и с диска, чтобы не копился мусор
    if (value.startsWith("/api/payment-image/")) {
      await fetch("/api/events/payment-image", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: value }),
      }).catch(() => {});
    }
    setBroken(false);
    onChange("");
  };

  if (value) {
    return (
      <div className="flex items-start gap-3">
        <div className="relative w-40 h-24 rounded-[10px] overflow-hidden border border-black/10 bg-black/[0.03] shrink-0">
          {broken ? (
            <div className="w-full h-full flex items-center justify-center text-[10px] text-[#86868b] px-2 text-center">
              Картинка не открывается
            </div>
          ) : (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={value} alt="Картинка для оплаты" className="w-full h-full object-cover" onError={() => setBroken(true)} />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] text-[#6e6e73] truncate mb-1.5">
            {value.startsWith("/api/payment-image/") ? "Загруженный файл" : value}
          </p>
          <button
            type="button"
            onClick={remove}
            className="flex items-center gap-1 text-[12px] text-red-500 hover:text-red-600 transition-colors"
          >
            <X className="h-3.5 w-3.5" />Убрать картинку
          </button>
          <p className="text-[11px] text-[#a1a1a6] mt-2">{hint}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          className="hidden"
          onChange={e => { const f = e.target.files?.[0]; if (f) upload(f); }}
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={uploading}
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] border border-black/10 bg-white/70 text-[13px] text-[#3a3a3c] hover:border-black/25 transition-colors disabled:opacity-50"
        >
          {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />}
          {uploading ? "Загружаем…" : "Загрузить с компьютера"}
        </button>
        <button
          type="button"
          onClick={() => setLinkMode(v => !v)}
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] text-[13px] text-[#545458] hover:bg-black/[0.04] transition-colors"
        >
          <Link2 className="h-3.5 w-3.5" />Вставить ссылку
        </button>
      </div>

      {linkMode && (
        <div className="flex gap-2">
          <input
            /* type="text", а не "url": браузерная проверка ссылки не пустила бы форму
               сохраниться, пока в поле лежит недописанный адрес */
            type="text"
            autoFocus
            value={link}
            onChange={e => setLink(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); applyLink(); } }}
            placeholder="https://… — прямая ссылка на картинку"
            className="h-9 flex-1 min-w-0 rounded-[10px] border border-black/10 bg-white/80 px-3 text-[13px] focus:outline-none focus:ring-2 focus:ring-black/10"
          />
          <button
            type="button"
            onClick={applyLink}
            disabled={!link.trim()}
            className="h-9 px-3.5 rounded-[10px] bg-[#111] text-white text-[13px] font-medium hover:bg-[#333] transition-colors disabled:opacity-30"
          >
            Добавить
          </button>
        </div>
      )}

      <p className="text-[11px] text-[#a1a1a6]">
        {hint}
      </p>
    </div>
  );
}
