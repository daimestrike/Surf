"use client";

import { useEffect, useMemo, useState } from "react";
import { Download, Loader2, Search } from "lucide-react";
import { Panel } from "./charts";
import { KIND_LABEL, KINDS } from "@/lib/analytics/event-kinds";
import type { PeopleEventsReport, PersonSummary } from "@/lib/analytics/people-events";

type Summary = Omit<PeopleEventsReport, "people"> & { people: Array<Omit<PersonSummary, "visits">> };
type Sort = "came" | "walkIns" | "noShows";

const SORTS: Array<[Sort, string]> = [["came", "чаще приходят"], ["walkIns", "чаще без записи"], ["noShows", "чаще не приходят"]];
const SHOW = 30;

/**
 * «Кто на что ходит» в аналитике мероприятий: по каждому человеку — посещения
 * по типам, приходы без записи и неявки. Excel — для разбора в ИИ
 */
export function PeopleInterests({ query }: { query: string }) {
  const [loaded, setLoaded] = useState<{ query: string; data: Summary } | null>(null);
  const [error, setError] = useState<{ query: string; text: string } | null>(null);
  const [sort, setSort] = useState<Sort>("came");
  const [search, setSearch] = useState("");
  const [all, setAll] = useState(false);
  const d = loaded?.query === query ? loaded.data : null;

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/events/people?${query}`, { signal: controller.signal, cache: "no-store" })
      .then(async r => { if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Не удалось загрузить"); return r.json(); })
      .then(data => { if (!controller.signal.aborted) { setLoaded({ query, data }); setError(null); } })
      .catch(e => { if (!controller.signal.aborted) setError({ query, text: e.message }); });
    return () => controller.abort();
  }, [query]);

  const list = useMemo(() => {
    if (!d) return [];
    const q = search.trim().toLowerCase();
    return d.people
      .filter(p => p.came + p.registered + p.walkIns > 0)
      .filter(p => !q || p.name.toLowerCase().includes(q))
      .sort((a, b) => b[sort] - a[sort] || b.came - a.came || a.name.localeCompare(b.name, "ru"));
  }, [d, search, sort]);

  const shown = all ? list : list.slice(0, SHOW);
  const button = "inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[12px] bg-black/[0.04] text-[#3f3f44] hover:bg-black/[0.08]";

  return (
    <Panel title="Кто на что ходит" hint="По каждому человеку: на какие мероприятия приходит, сколько раз пришёл без записи и сколько раз записался, но не пришёл. Сотрудники не учитываются.">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#86868b]" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Найти человека" aria-label="Найти человека"
            className="h-8 w-48 rounded-lg border border-black/10 bg-white pl-8 pr-2 text-[12px] outline-none" />
        </div>
        <div className="flex rounded-lg bg-black/[0.04] p-0.5">
          {SORTS.map(([k, label]) => (
            <button key={k} type="button" onClick={() => setSort(k)} aria-pressed={sort === k}
              className={`px-2.5 h-7 rounded-md text-[12px] ${sort === k ? "bg-[#111] text-white" : "text-[#545458]"}`}>{label}</button>
          ))}
        </div>
        <span className="flex-1" />
        <a href={`/api/events/people?${query}&format=xlsx`} className={button} download><Download className="h-3.5 w-3.5" />Excel за период</a>
        <a href={`/api/events/people?all=1&format=xlsx`} className={button} download><Download className="h-3.5 w-3.5" />Excel за всё время</a>
      </div>

      {error?.query === query ? <p role="alert" className="text-sm text-red-600">{error.text}</p>
        : !d ? <div className="flex justify-center py-8"><Loader2 className="animate-spin h-5 w-5 text-[#6e6e73]" /></div>
        : <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-[12px]">
              <thead className="text-[#636366]"><tr>
                <th className="py-2">Человек</th><th>Пришёл</th>
                {KINDS.map(k => <th key={k}>{KIND_LABEL[k]}</th>)}
                <th>Без записи</th><th>Записался, не пришёл</th><th>Чаще всего</th>
              </tr></thead>
              <tbody>
                {shown.map(p => (
                  <tr key={p.key} className="border-t border-black/[0.06]">
                    <th className="py-2.5 pr-2 font-medium">
                      {p.userId ? <a href={`/users/${p.userId}`} className="hover:underline underline-offset-2">{p.name}</a> : p.name}
                    </th>
                    <td className="tabular-nums font-medium">{p.came}</td>
                    {KINDS.map(k => <td key={k} className={`tabular-nums ${p.byKind[k] ? "" : "text-[#c7c7cc]"}`}>{p.byKind[k]}</td>)}
                    <td className={`tabular-nums ${p.walkIns ? "text-amber-700 font-medium" : "text-[#c7c7cc]"}`}>{p.walkIns}</td>
                    <td className={`tabular-nums ${p.noShows ? "text-red-600" : "text-[#c7c7cc]"}`}>{p.noShows}</td>
                    <td className="text-[#545458]">{p.favorite || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!list.length && <p className="py-5 text-center text-[12px] text-[#6e6e73]">{search ? "Никого не нашлось" : "В этом периоде посещений нет"}</p>}
          </div>
          {list.length > SHOW && (
            <button type="button" onClick={() => setAll(v => !v)} className="text-[12px] text-[#545458] hover:text-[#111] underline underline-offset-2">
              {all ? "Свернуть" : `Показать всех · ${list.length}`}
            </button>
          )}
          <p className="text-[11px] leading-relaxed text-[#636366]">
            «Пришёл» — по отметке «был» (у перенесённых из таблицы — по спискам). Тип — по категории мероприятия: {KINDS.map(k => KIND_LABEL[k]).join(", ")}.
            {d.anonymousWalkIns > 0 && ` Ещё ${d.anonymousWalkIns} пришли без записи без имени — по людям их не разложить.`}
            {" "}В Excel — по столбцу на каждую категорию и лист со всеми посещениями; телефонов и ников там нет, файл можно отдать ИИ для разбора.
          </p>
        </>}
    </Panel>
  );
}

/** В карточке резидента: на что ходит за всё время и Excel с историей */
export function ResidentInterests({ userId }: { userId: string }) {
  const [p, setP] = useState<PersonSummary | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    fetch(`/api/events/people?all=1&userId=${encodeURIComponent(userId)}`, { cache: "no-store" })
      .then(r => (r.ok ? r.json() : null))
      .then((d: PeopleEventsReport | null) => { if (alive) setP(d?.people[0] ?? null); })
      .catch(() => { if (alive) setP(null); });
    return () => { alive = false; };
  }, [userId]);
  if (!p) return null;
  const kinds = KINDS.filter(k => p.byKind[k] > 0).map(k => `${KIND_LABEL[k]} ${p.byKind[k]}`);
  return (
    <div className="rounded-xl border border-black/[0.07] bg-white/70 px-3.5 py-3 space-y-1.5">
      <div className="flex items-center gap-2">
        <p className="text-[13px] font-medium text-[#111] flex-1">Мероприятия: на что ходит</p>
        <a href={`/api/events/people?all=1&userId=${encodeURIComponent(userId)}&format=xlsx`}
          className="inline-flex items-center gap-1 text-[12px] text-[#545458] hover:text-[#111]"><Download className="h-3.5 w-3.5" />Excel</a>
      </div>
      <p className="text-[12px] text-[#3f3f44]">
        Пришёл {p.came} раз{kinds.length ? `: ${kinds.join(" · ")}` : ""}
        {p.favorite ? ` · чаще всего ${p.favorite}` : ""}
      </p>
      <p className="text-[12px] text-[#636366]">
        Записывался {p.registered}
        {p.walkIns > 0 && <> · <span className="text-amber-700">без записи {p.walkIns}</span></>}
        {p.noShows > 0 && <> · <span className="text-red-600">записался и не пришёл {p.noShows}</span></>}
        {p.unmarked > 0 && ` · без отметки ${p.unmarked}`}
        {p.lastVisit && ` · последний раз ${p.lastVisit.split("-").reverse().join(".")}`}
      </p>
    </div>
  );
}
