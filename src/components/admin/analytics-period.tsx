"use client";

import { useEffect, useState } from "react";
import { Copy, Check, Download, ExternalLink, FileSpreadsheet, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { useIsSuperAdmin } from "@/components/admin/role-context";
import { notify, ask } from "@/components/ui/feedback";

/** Период аналитики на странице: последние N месяцев или свои даты */
export type Period = { kind: "months"; n: number } | { kind: "range"; from: string; to: string };

export const periodQuery = (p: Period) =>
  p.kind === "months" ? `months=${p.n}` : `from=${p.from}&to=${p.to}`;

const pad = (n: number) => String(n).padStart(2, "0");
const todayIso = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const fmt = (iso: string) => { const [y, m, d] = iso.split("-"); return `${d}.${m}.${y.slice(2)}`; };

/** Готовые отрезки — в один клик. Остальное — датами «с … по …» */
function presets(): Array<{ label: string; from: string; to: string }> {
  const t = todayIso();
  const [y, m] = t.split("-").map(Number);
  const lastDay = (yy: number, mm: number) => new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const prevM = m === 1 ? 12 : m - 1, prevY = m === 1 ? y - 1 : y;
  const q = Math.floor((m - 1) / 3);
  return [
    { label: "Этот месяц", from: `${y}-${pad(m)}-01`, to: t },
    { label: "Прошлый месяц", from: `${prevY}-${pad(prevM)}-01`, to: `${prevY}-${pad(prevM)}-${pad(lastDay(prevY, prevM))}` },
    { label: "Этот квартал", from: `${y}-${pad(q * 3 + 1)}-01`, to: t },
    { label: "С начала года", from: `${y}-01-01`, to: t },
    { label: "Прошлый год", from: `${y - 1}-01-01`, to: `${y - 1}-12-31` },
  ];
}

export function PeriodPicker({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(value.kind === "range" ? value.from : "");
  const [to, setTo] = useState(value.kind === "range" ? value.to : todayIso());
  const valid = !!from && !!to && from <= to;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <div className="flex rounded-lg border border-black/10 bg-white/70 p-0.5">
        {[3, 6, 12, 24].map(m => (
          <button key={m} onClick={() => { onChange({ kind: "months", n: m }); setOpen(false); }}
            className={cn("px-2.5 h-7 rounded-md text-[12px] transition-colors", value.kind === "months" && value.n === m ? "bg-[#111] text-white" : "text-[#545458] hover:text-[#111]")}>
            {m} мес.
          </button>
        ))}
        <button onClick={() => setOpen(o => !o)}
          className={cn("px-2.5 h-7 rounded-md text-[12px] transition-colors", value.kind === "range" ? "bg-[#111] text-white" : "text-[#545458] hover:text-[#111]")}>
          {value.kind === "range" ? `${fmt(value.from)} — ${fmt(value.to)}` : "Свой период"}
        </button>
      </div>

      {open && (
        <div className="w-full sm:w-auto flex flex-wrap items-center gap-1.5 rounded-xl border border-black/[0.08] bg-white px-2 py-1.5">
          {presets().map(p => (
            <button key={p.label} onClick={() => { setFrom(p.from); setTo(p.to); onChange({ kind: "range", from: p.from, to: p.to }); }}
              className="h-7 px-2 rounded-md text-[12px] text-[#3f3f44] bg-black/[0.04] hover:bg-black/[0.08]">
              {p.label}
            </button>
          ))}
          <span className="text-[12px] text-[#6e6e73] ml-1">с</span>
          <input type="date" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)}
            className="h-7 rounded-md border border-black/10 px-1.5 text-[12px] outline-none" aria-label="С даты" />
          <span className="text-[12px] text-[#6e6e73]">по</span>
          <input type="date" value={to} min={from || undefined} onChange={e => setTo(e.target.value)}
            className="h-7 rounded-md border border-black/10 px-1.5 text-[12px] outline-none" aria-label="По дату" />
          <button disabled={!valid} onClick={() => { onChange({ kind: "range", from, to }); setOpen(false); }}
            className="h-7 px-2.5 rounded-md text-[12px] font-medium bg-[#111] text-white disabled:opacity-40">
            Показать
          </button>
        </div>
      )}
    </div>
  );
}

// ── Выгрузка ──────────────────────────────────────────────────────────────────

const DATASETS: Array<{ key: string; title: string; hint: string }> = [
  { key: "summary", title: "Сводка", hint: "главные цифры периода" },
  { key: "months", title: "По месяцам", hint: "резиденты, заявки, мероприятия, выручка" },
  { key: "events", title: "Мероприятия", hint: "каждое: записи, пришли, выручка" },
  { key: "residents", title: "Резиденты", hint: "членство и посещения за период" },
  { key: "funnel", title: "Воронка", hint: "этапы, источники, причины отказа" },
  { key: "revenue", title: "Поступления", hint: "каждый платёж" },
];

type SheetPeriod = "page" | "rolling12" | "ytd";

/**
 * Выгрузка: файл Excel за выбранный период и живая Google-таблица.
 *
 * Google-таблица — без подключения Google-аккаунта к панели: в каждый лист
 * вставляется формула =IMPORTDATA со секретной ссылкой, и Google сам
 * подтягивает свежие цифры (примерно раз в час и при открытии).
 */
export function ExportDialog({ period, onClose }: { period: Period; onClose: () => void }) {
  const superAdmin = useIsSuperAdmin();
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheetPeriod, setSheetPeriod] = useState<SheetPeriod>("ytd");
  const [copied, setCopied] = useState("");

  useEffect(() => {
    let alive = true;
    fetch("/api/analytics/sheets/token").then(r => (r.ok ? r.json() : { token: "" })).then(d => { if (alive) setToken(d.token ?? ""); });
    return () => { alive = false; };
  }, []);

  const rotate = async (enable: boolean) => {
    if (token && !await ask(enable
      ? "Выдать новую ссылку? Таблицы со старой перестанут обновляться — формулы нужно будет заменить."
      : "Выключить выгрузку? Все Google-таблицы со ссылкой перестанут обновляться.")) return;
    setBusy(true);
    const r = await fetch("/api/analytics/sheets/token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enable }) });
    setBusy(false);
    if (!r.ok) { notify((await r.json().catch(() => null))?.error ?? "Не получилось"); return; }
    setToken((await r.json()).token ?? "");
  };

  const sheetQuery = sheetPeriod === "page" ? periodQuery(period)
    : sheetPeriod === "rolling12" ? "months=12"
    : `from=${todayIso().slice(0, 4)}-01-01&to=today`;
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const formula = (ds: string) => `=IMPORTDATA("${origin}/api/analytics/sheets?token=${token}&dataset=${ds}&${sheetQuery}")`;

  const copy = async (key: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(key); setTimeout(() => setCopied(""), 1500); }
    catch { prompt("Скопируйте вручную:", text); }
  };

  const q = periodQuery(period);

  return (
    <Modal open onClose={onClose} title="Выгрузка аналитики" width="lg">
      <div className="space-y-5">
        <section className="space-y-2">
          <p className="text-[13px] font-medium text-[#111]">Файл за выбранный период</p>
          <div className="flex flex-wrap gap-2">
            <a href={`/api/analytics/export?format=xlsx&${q}`}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-[#111] text-white text-[13px] font-medium hover:bg-black/80">
              <Download className="h-3.5 w-3.5" />Excel — все таблицы
            </a>
            {DATASETS.map(d => (
              <a key={d.key} href={`/api/analytics/export?format=csv&dataset=${d.key}&${q}`}
                className="inline-flex items-center h-9 px-2.5 rounded-xl bg-black/[0.04] text-[12px] text-[#3f3f44] hover:bg-black/[0.08]">
                {d.title}.csv
              </a>
            ))}
          </div>
        </section>

        <section className="space-y-2.5 border-t border-black/[0.06] pt-4">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
            <p className="text-[13px] font-medium text-[#111]">Google Таблица, которая обновляется сама</p>
          </div>

          {token === null ? (
            <p className="text-[12px] text-[#6e6e73]">Загружаю…</p>
          ) : !token ? (
            <div className="rounded-xl bg-black/[0.03] px-3 py-2.5 space-y-2">
              <p className="text-[12px] text-[#3f3f44]">
                Панель выдаст секретную ссылку. Её вставляют в Google Таблицу формулой — и цифры подтягиваются сами,
                без выгрузок руками. Подключать Google-аккаунт к панели не нужно.
              </p>
              {superAdmin
                ? <Button onClick={() => rotate(true)} disabled={busy}>Включить ссылку</Button>
                : <p className="text-[12px] text-[#6e6e73]">Включить ссылку может супер-администратор.</p>}
            </div>
          ) : (
            <>
              <ol className="text-[12px] text-[#3f3f44] space-y-1 list-decimal pl-4">
                <li>
                  Создайте таблицу:{" "}
                  <a href="https://sheets.new" target="_blank" rel="noreferrer" className="text-[#111] underline underline-offset-2 inline-flex items-center gap-0.5">
                    новая Google Таблица<ExternalLink className="h-3 w-3" />
                  </a>
                </li>
                <li>Сделайте листы под нужные таблицы и в ячейку A1 каждого вставьте свою формулу.</li>
                <li>Google обновляет данные сам — примерно раз в час и при открытии. Оформление, графики и свои формулы рядом сохраняются.</li>
              </ol>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[12px] text-[#6e6e73]">Период в таблице:</span>
                {([["ytd", "с начала года по сегодня"], ["rolling12", "последние 12 месяцев"], ["page", "как выбрано на странице"]] as const).map(([k, l]) => (
                  <button key={k} onClick={() => setSheetPeriod(k)}
                    className={cn("h-7 px-2 rounded-md text-[12px]", sheetPeriod === k ? "bg-[#111] text-white" : "bg-black/[0.04] text-[#3f3f44] hover:bg-black/[0.08]")}>
                    {l}
                  </button>
                ))}
              </div>

              <div className="rounded-xl border border-black/[0.07] divide-y divide-black/[0.05]">
                {DATASETS.map(d => (
                  <div key={d.key} className="flex items-center gap-3 px-3 py-2">
                    <div className="w-36 shrink-0">
                      <p className="text-[13px] font-medium text-[#111]">{d.title}</p>
                      <p className="text-[11px] text-[#6e6e73]">{d.hint}</p>
                    </div>
                    <code className="flex-1 min-w-0 truncate text-[11px] text-[#545458] bg-black/[0.03] rounded-md px-2 py-1">{formula(d.key)}</code>
                    <button onClick={() => copy(d.key, formula(d.key))} title="Скопировать формулу"
                      className="shrink-0 h-7 px-2 rounded-md text-[12px] bg-black/[0.04] hover:bg-black/[0.08] inline-flex items-center gap-1">
                      {copied === d.key ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                      {copied === d.key ? "Скопировано" : "Копировать"}
                    </button>
                  </div>
                ))}
              </div>

              <p className="text-[11px] text-[#6e6e73]">
                По ссылке видны цифры клуба и контакты резидентов — давайте таблицу только тем, кому можно. Если ссылка ушла не туда — выдайте новую.
              </p>
              {superAdmin && (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={() => rotate(true)} disabled={busy}><RefreshCw className="h-3.5 w-3.5" />Выдать новую ссылку</Button>
                  <Button variant="outline" onClick={() => rotate(false)} disabled={busy}>Выключить</Button>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </Modal>
  );
}
