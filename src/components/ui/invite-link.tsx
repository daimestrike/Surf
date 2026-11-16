"use client";

import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { Copy, Check, QrCode as QrIcon } from "lucide-react";

/**
 * Ссылка-приглашение: скопировать или показать QR.
 *
 * QR рисуем через библиотеку qrcode прямо в canvas — страница работает без
 * обращений к сторонним сервисам, а картинку можно показать с экрана на встрече.
 */
export function InviteLink({ url, label, hint, qrHint = "Наведите камеру телефона — откроется бот" }: { url: string; label?: string; hint?: string; qrHint?: string }) {
  const [copied, setCopied] = useState(false);
  const [showQr, setShowQr] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // Буфер недоступен (не https или отказали в доступе) — копируем через поле
      const input = document.createElement("input");
      input.value = url;
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      input.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-1.5">
      {label && <p className="text-[11px] font-medium text-[#636366]">{label}</p>}
      <div className="flex items-center gap-1.5">
        <code className="flex-1 min-w-0 truncate rounded-[9px] bg-black/[0.04] px-2.5 py-1.5 text-[12px] text-[#3a3a3c]">
          {url}
        </code>
        <button
          type="button"
          onClick={copy}
          className="h-8 px-2.5 flex items-center gap-1 rounded-[9px] border border-black/10 bg-white/70 text-[12px] text-[#3a3a3c] hover:border-black/25 transition-colors shrink-0"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? "Скопировано" : "Копировать"}
        </button>
        <button
          type="button"
          onClick={() => setShowQr(v => !v)}
          title="QR-код"
          className="h-8 w-8 flex items-center justify-center rounded-[9px] border border-black/10 bg-white/70 text-[#3a3a3c] hover:border-black/25 transition-colors shrink-0"
        >
          <QrIcon className="h-3.5 w-3.5" />
        </button>
      </div>

      {showQr && (
        <div className="pt-1">
          <QrCanvas text={url} />
          <p className="text-[11px] text-[#86868b] mt-1">{qrHint}</p>
        </div>
      )}

      {hint && <p className="text-[11px] text-[#86868b]">{hint}</p>}
    </div>
  );
}

function QrCanvas({ text }: { text: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    QRCode.toCanvas(canvas, text, {
      width: 168,
      margin: 2,
      color: { dark: "#111111", light: "#ffffff" },
    }).catch((e: Error) => setError(e.message));
  }, [text]);

  if (error) {
    return <p className="text-[11px] text-red-500">Не удалось построить QR: {error}</p>;
  }
  return <canvas ref={ref} className="rounded-[8px] border border-black/10" />;
}
