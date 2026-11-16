"use client";

import { useState } from "react";
import { Search, RefreshCw, ShieldAlert, ShieldCheck, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { type CompanyCheck, normalizeCompanyCheck, statusLabel, fmtMoney } from "@/lib/company-check";

/**
 * Кнопка «Проверить по ИНН» и выписка ЕГРЮЛ/ЕГРИП под ней.
 * Данные из реестра, вердикт ставит менеджер — блок ничего не решает сам.
 */
export function CompanyCheckPanel({
  target, inn, legalType, legalName, initial, checkedAt, onChecked, innInput = false,
}: {
  target: { leadId: string } | { userId: string };
  /** Текущее значение поля ИНН — в т.ч. ещё не сохранённое */
  inn: string | null | undefined;
  legalType?: string | null;
  legalName?: string | null;
  initial: CompanyCheck | null;
  checkedAt: string | null;
  onChecked?: (c: CompanyCheck) => void;
  /**
   * Своё поле ИНН рядом с кнопкой. Там, где ИНН не правится в соседней форме
   * (карточка резидента, боковая панель), иначе приходилось открывать
   * «Изменить», вписывать ИНН, сохранять — и только потом проверять.
   * Проверка сама сохраняет ИНН в карточку, а пустые тип и название — из реестра
   */
  innInput?: boolean;
}) {
  const [check, setCheck] = useState<CompanyCheck | null>(() => normalizeCompanyCheck(initial));
  const [when, setWhen] = useState<string | null>(checkedAt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draftInn, setDraftInn] = useState(inn ?? "");

  const digits = (innInput ? draftInn : inn ?? "").replace(/\D/g, "");
  const canRun = digits.length === 10 || digits.length === 12;
  const stale = check && check.inn !== digits;

  const run = async () => {
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/company-check", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...target, inn: digits, legalType, legalName }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { setError(json.error ?? "Не удалось проверить"); return; }
      const result = normalizeCompanyCheck(json);
      if (!result) { setError("Не удалось прочитать выписку — попробуйте обновить её"); return; }
      setCheck(result); setWhen(result.checkedAt); onChecked?.(result);
    } catch {
      setError("Не удалось проверить — проверьте соединение и попробуйте ещё раз");
    } finally { setBusy(false); }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {innInput && (
          <input
            value={draftInn}
            onChange={e => setDraftInn(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter" && canRun && !busy) { e.preventDefault(); run(); } }}
            inputMode="numeric"
            placeholder="ИНН — 10 или 12 цифр"
            aria-label="ИНН"
            className="h-7 w-[170px] rounded-lg border border-black/10 bg-white/80 px-2 text-[12px] tabular-nums focus:outline-none focus:ring-2 focus:ring-black/10"
          />
        )}
        <Button type="button" size="sm" variant="outline" disabled={!canRun || busy} onClick={run} className="h-7 text-[11.5px] gap-1">
          {check ? <RefreshCw className={cn("h-3 w-3", busy && "animate-spin")} /> : <Search className="h-3 w-3" />}
          {check ? "Обновить выписку" : "Проверить по ИНН"}
        </Button>
        {when && !stale && <span className="text-[10.5px] text-[#86868b]">ЕГРЮЛ/ЕГРИП · {new Date(when).toLocaleDateString("ru-RU")}</span>}
        {stale && <span className="text-[10.5px] text-amber-600">ИНН изменён — выписка по старому</span>}
        {!innInput && !canRun && !check && <span className="text-[10.5px] text-[#86868b]">впишите ИНН — 10 или 12 цифр</span>}
        {innInput && digits.length > 0 && !canRun && <span className="text-[10.5px] text-amber-600">нужно 10 цифр у ООО или 12 у ИП</span>}
      </div>
      {error && <p className="text-[11.5px] text-red-600">{error}</p>}
      {check && <Report c={check} />}
    </div>
  );
}

function Report({ c }: { c: CompanyCheck }) {
  if (!c.found) {
    return <p className="rounded-[10px] bg-red-50 px-3 py-2 text-[12px] text-red-700">ИНН {c.inn} не найден в ЕГРЮЛ/ЕГРИП</p>;
  }
  const bad = c.flags.some(f => f.level === "bad");
  const fin = c.finance;
  const trend = c.revenueHistory.filter(r => r.revenue != null).slice(-4);

  return (
    <div className="rounded-[10px] bg-black/[0.03] px-3 py-2.5 space-y-2.5 text-[12px] text-[#333]">
      {/* Шапка: кто это и жив ли */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium text-[#111] leading-snug">{c.name}</p>
          <p className="text-[11px] text-[#545458]">
            {c.type === "INDIVIDUAL" ? "ИП" : c.opf ?? "Юрлицо"} · ОГРН {c.ogrn ?? "—"}{c.kpp && ` · КПП ${c.kpp}`}
          </p>
        </div>
        <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium",
          c.status === "ACTIVE" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700")}>
          {statusLabel(c.status)}
        </span>
      </div>

      {/* Флаги — что расходится с анкетой */}
      {c.flags.length > 0 ? (
        <ul className="space-y-1">
          {c.flags.map((f, i) => (
            <li key={i} className={cn("flex items-start gap-1.5 text-[11.5px]", f.level === "bad" ? "text-red-700" : "text-amber-700")}>
              <ShieldAlert className="h-3 w-3 mt-0.5 shrink-0" />{f.text}
            </li>
          ))}
        </ul>
      ) : (
        <p className="flex items-center gap-1.5 text-[11.5px] text-emerald-700"><ShieldCheck className="h-3 w-3" />Анкета сходится с реестром</p>
      )}

      {/* Цифры */}
      <div className="grid grid-cols-3 gap-x-3 gap-y-2">
        {c.type === "LEGAL" && <>
          <Stat label={fin?.year ? `Выручка ${fin.year}` : "Выручка"} value={fmtMoney(fin?.revenue ?? fin?.income)} strong />
          <Stat label="Чистая прибыль" value={fmtMoney(c.netProfit)} tone={c.netProfit != null && c.netProfit < 0 ? "text-red-700" : undefined} />
          <Stat label="Активы" value={fmtMoney(c.assets)} />
        </>}
        <Stat label="Регистрация" value={c.registeredAt ? `${new Date(c.registeredAt).toLocaleDateString("ru-RU")}${c.ageYears != null ? ` · ${c.ageYears} г.` : ""}` : "—"} />
        <Stat label="Сотрудники" value={c.employeeCount != null ? String(c.employeeCount) : c.smbCategory ?? "—"} />
        <Stat label="Налоги" value={c.taxModes.length ? c.taxModes.join(", ") : fin?.taxSystem ?? (c.type === "LEGAL" ? "ОСНО?" : "—")} />
        {c.type === "LEGAL" && <Stat label="Уставный капитал" value={fmtMoney(c.capital)} />}
        {c.taxesPaid != null && <Stat label={`Уплачено налогов${c.taxesYear ? ` ${c.taxesYear}` : ""}`} value={fmtMoney(c.taxesPaid)} />}
        <Stat label="ФССП" value={c.enforcements.count ? `${c.enforcements.count} · долг ${fmtMoney(c.enforcements.rest ?? 0)}` : "нет"} tone={c.enforcements.rest ? "text-red-700" : undefined} />
        <Stat label="Арбитраж" value={c.legalCases.count ? `${c.legalCases.count} дел · ответчик ${c.legalCases.asDefendant}` : "нет"} tone={c.legalCases.asDefendant ? "text-amber-700" : undefined} />
        {(fin?.debt || fin?.penalty) ? <>
          <Stat label="Недоимка" value={fmtMoney(fin.debt)} tone="text-red-700" />
          <Stat label="Штрафы" value={fmtMoney(fin.penalty)} tone="text-red-700" />
        </> : null}
      </div>
      {trend.length > 1 && (
        <p className="text-[11px] text-[#545458]">
          <span className="text-[#6e6e73]">Выручка по годам:</span>{" "}
          {trend.map((r, i) => (
            <span key={r.year}>{i > 0 && " → "}{r.year}: {fmtMoney(r.revenue)}</span>
          ))}
        </p>
      )}
      {c.notes.map((n, i) => <p key={i} className="text-[10.5px] text-[#86868b]">{n}</p>)}

      {/* Люди */}
      {c.head && (
        <p><span className="text-[#6e6e73]">{c.type === "INDIVIDUAL" ? "ИП" : c.head.post ?? "Руководитель"}:</span> {c.head.name}{c.head.disqualified && <span className="text-red-700"> · дисквалифицирован</span>}</p>
      )}
      {c.founders.length > 0 && (
        <p><span className="text-[#6e6e73]">Учредители:</span> {c.founders.map(f => `${f.name}${f.share ? ` (${f.share})` : ""}`).join(", ")}</p>
      )}
      {c.okved && <p><span className="text-[#6e6e73]">ОКВЭД:</span> {c.okved.code}{c.okved.name && ` — ${c.okved.name}`}</p>}

      <details className="group">
        <summary className="flex cursor-pointer list-none items-center gap-1 text-[11px] text-[#636366] hover:text-[#111] [&::-webkit-details-marker]:hidden">
          <ChevronDown className="h-3 w-3 transition-transform group-open:rotate-180" />
          <span className="group-open:hidden">Подробнее</span><span className="hidden group-open:inline">Свернуть</span>
        </summary>
        <div className="mt-2 space-y-1.5 text-[11.5px] border-t border-black/[0.06] pt-2">
          {c.fullName && c.fullName !== c.name && <p><span className="text-[#6e6e73]">Полное:</span> {c.fullName}</p>}
          {c.address && <p><span className="text-[#6e6e73]">Адрес:</span> {c.address}</p>}
          {c.managers.length > 0 && <p><span className="text-[#6e6e73]">Руководители:</span> {c.managers.map(m => `${m.name}${m.post ? ` — ${m.post}` : ""}`).join("; ")}</p>}
          {c.okveds.length > 1 && <p><span className="text-[#6e6e73]">Доп. ОКВЭД:</span> {c.okveds.filter(o => o.code !== c.okved?.code).map(o => o.code).join(", ")}</p>}
          {c.branchCount != null && c.branchCount > 0 && <p><span className="text-[#6e6e73]">Филиалов:</span> {c.branchCount}</p>}
          {c.licenses.length > 0 && <p><span className="text-[#6e6e73]">Лицензии:</span> {c.licenses.map(l => `${l.number ?? "б/н"}${l.activities[0] ? ` — ${l.activities[0]}` : ""}`).join("; ")}</p>}
          {c.phones.length > 0 && <p><span className="text-[#6e6e73]">Телефоны в реестре:</span> {c.phones.join(", ")}</p>}
          {c.emails.length > 0 && <p><span className="text-[#6e6e73]">Почта в реестре:</span> {c.emails.join(", ")}</p>}
          {c.enforcements.items.length > 0 && (
            <div><span className="text-[#6e6e73]">Исполнительные производства:</span>
              <ul className="mt-0.5 space-y-0.5">{c.enforcements.items.map((e, i) => <li key={i}>{e.date?.slice(0, 4)} · {e.subject ?? e.number} — {fmtMoney(e.sum)}{e.rest ? `, остаток ${fmtMoney(e.rest)}` : ""}</li>)}</ul>
            </div>
          )}
          {c.legalCases.items.length > 0 && (
            <div><span className="text-[#6e6e73]">Последние арбитражные дела:</span>
              <ul className="mt-0.5 space-y-0.5">{c.legalCases.items.map((l, i) => (
                <li key={i}>{l.url ? <a href={l.url} target="_blank" rel="noreferrer" className="underline">{l.number}</a> : l.number} · {l.date?.slice(0, 4)} · {l.role}{l.sum ? ` · ${fmtMoney(l.sum)}` : ""}</li>
              ))}</ul>
            </div>
          )}
          {c.liquidatedAt && <p className="text-red-700">Ликвидация: {new Date(c.liquidatedAt).toLocaleDateString("ru-RU")}</p>}
          <p className="text-[#86868b]">Источник: {c.source} · реестр на {c.actualityDate ? new Date(c.actualityDate).toLocaleDateString("ru-RU") : "—"}{bad && " · есть стоп-факторы"}</p>
        </div>
      </details>
    </div>
  );
}

function Stat({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] text-[#6e6e73] truncate">{label}</p>
      <p className={cn("text-[12px] truncate", strong ? "font-semibold text-[#111]" : "text-[#333]", tone)}>{value}</p>
    </div>
  );
}
