"use client";

import { useState } from "react";
import { Download, FileText, FileImage, ImageOff } from "lucide-react";

/**
 * Чек оплаты в панели.
 *
 * Файл всегда идёт через свой адрес /api/registrations/{id}/proof: он берётся
 * с диска, не протухает через час, как прямая ссылка Telegram, и не выносит
 * токен бота в браузер.
 */
export interface ProofFields {
  id: string;
  hasProof: boolean;
  proofIsImage: boolean;
  proofIsPdf: boolean;
}

/**
 * Откуда брать файл. Чеки приходят из двух мест: записи на мероприятие и заявки
 * из бота продаж — адрес у них разный, а показывается чек одинаково.
 */
export function ProofView({
  reg,
  compact = false,
  source = "registrations",
}: {
  reg: ProofFields;
  compact?: boolean;
  source?: "registrations" | "leads";
}) {
  const [broken, setBroken] = useState(false);
  const src = `/api/${source}/${reg.id}/proof`;

  if (!reg.hasProof) {
    return compact ? null : <div className="mt-2 text-[12px] text-[#86868b]">Чек не прикреплён</div>;
  }

  const downloadLink = (
    <a
      href={`${src}?download=1`}
      className="flex items-center gap-1 text-[11px] text-[#545458] hover:text-[#111] transition-colors"
    >
      <Download className="h-3 w-3" />Скачать
    </a>
  );

  // Картинка не открылась — почти всегда это чек, полученный ещё старым ботом
  if (broken) {
    return (
      <div className={compact ? "" : "mt-2"}>
        <div className="flex items-center gap-2 bg-amber-50 border border-amber-100 rounded-[8px] px-3 py-2">
          <ImageOff className="h-4 w-4 text-amber-500 shrink-0" />
          <span className="text-[11.5px] text-amber-800 flex-1">
            Чек не открывается — файл получен другим ботом, до смены токена
          </span>
          {downloadLink}
        </div>
      </div>
    );
  }

  if (reg.proofIsImage) {
    return (
      <div className={compact ? "space-y-1" : "mt-2 space-y-1"}>
        <a href={src} target="_blank" rel="noopener noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt="Чек оплаты"
            onError={() => setBroken(true)}
            className={`${compact ? "max-h-24" : "max-h-40"} rounded-[8px] border border-black/10 object-cover cursor-pointer hover:opacity-90 transition-opacity`}
          />
        </a>
        {downloadLink}
      </div>
    );
  }

  if (reg.proofIsPdf) {
    return (
      <div className={compact ? "" : "mt-2"}>
        <div className="flex items-center gap-2 bg-red-50 border border-red-100 rounded-[8px] px-3 py-2">
          <FileText className="h-4 w-4 text-red-500 shrink-0" />
          <span className="text-[12px] text-red-700 font-medium flex-1">PDF-чек</span>
          <a
            href={`${src}?download=1`}
            className="flex items-center gap-1 text-[11px] text-red-600 hover:text-red-800 font-medium transition-colors"
          >
            <Download className="h-3 w-3" />Скачать
          </a>
          <a
            href={src}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[11px] text-[#545458] hover:text-[#111] transition-colors"
          >
            Открыть
          </a>
        </div>
      </div>
    );
  }

  // Прочие файлы (например, .heic с айфона) — браузер их не покажет
  return (
    <div className={`flex items-center gap-2 ${compact ? "" : "mt-2"}`}>
      <a
        href={src}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center gap-1.5 text-[12px] text-blue-600 hover:underline"
      >
        <FileImage className="h-3.5 w-3.5" />Открыть файл
      </a>
      {downloadLink}
    </div>
  );
}
