"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ImageField } from "@/components/ui/image-field";
import { PageHelp } from "@/components/ui/page-help";
import {
  Plus, Check, AlertTriangle, Trash2, Eye, EyeOff, X,
} from "lucide-react";
import { notify, ask } from "@/components/ui/feedback";
import { PageIcon } from "@/components/admin/page-icon";

interface Tariff {
  id: string;
  title: string;
  description: string;
  price: number;
  period: string;
  months: number;
  paymentLink: string | null;
  paymentImage: string | null;
  paymentInfo: string;
  isActive: boolean;
  order: number;
  _count?: { leads: number };
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <div className="surface overflow-hidden">
      {children}
    </div>
  );
}

function InfoBox({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-black/[0.03] border border-black/[0.06] rounded-xl px-4 py-3 text-[12px] text-[#4a4a4f] leading-relaxed">
      {children}
    </div>
  );
}

const emptyTariff = {
  title: "", description: "", price: "", period: "", months: "",
  paymentLink: "", paymentImage: "", paymentInfo: "",
};

export default function SalesPage() {
  const [tariffs, setTariffs] = useState<Tariff[]>([]);
  const [addingTariff, setAddingTariff] = useState(false);
  const [tariffForm, setTariffForm] = useState({ ...emptyTariff });
  const [editingId, setEditingId] = useState("");

  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const reasonOf = async (res: Response): Promise<string> => {
    try {
      const d = await res.json();
      if (d?.error) return d.error;
    } catch { /* тело не JSON */ }
    return `HTTP ${res.status}`;
  };

  const loadTariffs = useCallback(async () => {
    const res = await fetch("/api/tariffs");
    if (res.ok) setTariffs(await res.json());
  }, []);

  useEffect(() => { loadTariffs(); }, [loadTariffs]);

  const saveTariff = async () => {
    const payload = {
      ...tariffForm,
      price: Number(tariffForm.price || 0),
      months: Number(tariffForm.months || 0),
    };
    const res = await fetch(editingId ? `/api/tariffs/${editingId}` : "/api/tariffs", {
      method: editingId ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) { setMsg({ ok: false, text: await reasonOf(res) }); return; }
    setTariffForm({ ...emptyTariff });
    setAddingTariff(false);
    setEditingId("");
    setMsg({ ok: true, text: editingId ? "Тариф обновлён" : "Тариф добавлен" });
    await loadTariffs();
  };

  const editTariff = (t: Tariff) => {
    setEditingId(t.id);
    setAddingTariff(true);
    setTariffForm({
      title: t.title,
      description: t.description,
      price: String(t.price),
      period: t.period,
      months: t.months ? String(t.months) : "",
      paymentLink: t.paymentLink ?? "",
      paymentImage: t.paymentImage ?? "",
      paymentInfo: t.paymentInfo,
    });
  };

  const toggleTariff = async (t: Tariff) => {
    const res = await fetch(`/api/tariffs/${t.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !t.isActive }),
    });
    if (!res.ok) { setMsg({ ok: false, text: await reasonOf(res) }); return; }
    await loadTariffs();
  };

  const removeTariff = async (t: Tariff) => {
    if (!await ask(`Удалить тариф «${t.title}»?`)) return;
    const res = await fetch(`/api/tariffs/${t.id}`, { method: "DELETE" });
    if (!res.ok) { setMsg({ ok: false, text: await reasonOf(res) }); return; }
    const d = await res.json();
    if (d.notice) setMsg({ ok: true, text: d.notice });
    await loadTariffs();
  };

  return (
    <div className="space-y-5 max-w-4xl">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <PageIcon />
            <h1 className="page-title">Тарифы</h1>
            <PageHelp
              title="Тарифы"
              description="Варианты вступления, которые бот продаж предлагает купить."
              sections={[
                { icon: "💳", title: "Что задаётся", body: "Название, цена, описание, срок (на сколько месяцев продлевает членство) и реквизиты — ссылкой, картинкой с QR или текстом. Скрытый тариф пропадает из бота, но остаётся в истории заявок." },
                { icon: "🧭", title: "Где заявки", body: "Люди, выбравшие тариф в боте, появляются на доске «Воронка» — там же чек, подтверждение оплаты, договор и счёт. Здесь только сами тарифы." },
              ]}
            />
          </div>
          <p className="text-[12px] text-[#6e6e73] mt-0.5">
            Заявки и оплаты — на доске <Link href="/pipeline" className="text-[#111] underline underline-offset-2">Воронка</Link>
          </p>
        </div>
      </div>

      {msg && (
        <div className={`flex items-start gap-2 rounded-xl px-4 py-3 text-[12px] ${
          msg.ok ? "bg-emerald-50 border border-emerald-100 text-emerald-700"
                 : "bg-red-50 border border-red-100 text-red-600"
        }`}>
          {msg.ok ? <Check className="h-3.5 w-3.5 shrink-0 mt-0.5" /> : <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />}
          <span className="flex-1">{msg.text}</span>
          <button onClick={() => setMsg(null)} className="text-current opacity-50 hover:opacity-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <Card>
            <div className="p-5 space-y-4">
              <InfoBox>
                <p className="font-medium text-[#444] mb-1">Что видит человек в боте</p>
                Бот показывает список активных тарифов кнопками. По нажатию — описание, цена и реквизиты,
                затем кнопка «Я оплатил». Присланный чек попадает в заявку на доске «Воронка».
                Реквизиты можно задать любым из трёх способов: ссылкой на оплату, картинкой с QR или текстом.
              </InfoBox>

              {tariffs.length === 0 && !addingTariff && (
                <p className="text-[13px] text-[#6e6e73] text-center py-4">
                  Тарифов пока нет. Без них бот продаж скажет, что условия обновляются.
                </p>
              )}

              <div className="space-y-2">
                {tariffs.map(t => (
                  <div
                    key={t.id}
                    className={`flex items-start gap-3 rounded-xl border px-3 py-2.5 ${
                      t.isActive ? "border-black/10 bg-white/70" : "border-black/[0.06] bg-black/[0.02]"
                    }`}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`text-[13px] font-medium ${t.isActive ? "text-[#111]" : "text-[#6e6e73]"}`}>
                          {t.title}
                        </span>
                        <span className="text-[12px] text-[#4a4a4f]">
                          {t.price.toLocaleString("ru-RU")} ₽{t.period ? ` ${t.period}` : ""}
                        </span>
                        {t.months > 0 && (
                          <span className="text-[11px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700">
                            членство +{t.months} мес.
                          </span>
                        )}
                        {t._count?.leads ? (
                          <span className="text-[11px] px-1.5 py-0.5 rounded bg-black/[0.04] text-[#636366]">
                            заявок: {t._count.leads}
                          </span>
                        ) : null}
                      </div>
                      {t.description && (
                        <p className="text-[12px] text-[#6e6e73] mt-0.5 line-clamp-2">{t.description}</p>
                      )}
                    </div>

                    <button
                      onClick={() => editTariff(t)}
                      className="text-[12px] text-[#636366] hover:text-[#111] shrink-0 px-2 py-1"
                    >
                      Изменить
                    </button>
                    <button
                      onClick={() => toggleTariff(t)}
                      title={t.isActive ? "Скрыть от бота" : "Показать в боте"}
                      className={`p-1.5 rounded-lg shrink-0 transition-colors ${
                        t.isActive ? "text-emerald-600 hover:bg-emerald-50" : "text-[#86868b] hover:bg-black/5"
                      }`}
                    >
                      {t.isActive ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                    </button>
                    <button
                      onClick={() => removeTariff(t)}
                      title="Удалить"
                      className="p-1.5 rounded-lg text-[#a1a1a6] hover:text-red-600 hover:bg-red-50 shrink-0 transition-colors"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              {addingTariff ? (
                <div className="space-y-3 rounded-xl border border-black/10 bg-white/70 p-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div className="sm:col-span-2 space-y-1.5">
                      <label className="text-[11px] font-medium text-[#636366] block">Название</label>
                      <Input
                        value={tariffForm.title}
                        onChange={e => setTariffForm(f => ({ ...f, title: e.target.value }))}
                        placeholder="Годовое членство"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-medium text-[#636366] block">Цена, ₽</label>
                      <Input
                        value={tariffForm.price}
                        onChange={e => setTariffForm(f => ({ ...f, price: e.target.value.replace(/\D/g, "") }))}
                        placeholder="120000"
                        className="font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-medium text-[#636366] block">Подпись к цене</label>
                      <Input
                        value={tariffForm.period}
                        onChange={e => setTariffForm(f => ({ ...f, period: e.target.value }))}
                        placeholder="в год · в месяц · разово"
                      />
                    </div>
                    {/* Подпись к цене — просто текст, по нему дату не посчитать.
                        Месяцы нужны, чтобы подтверждение оплаты само двигало
                        срок членства резидента */}
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-medium text-[#636366] block">Продлевает членство, мес.</label>
                      <Input
                        value={tariffForm.months}
                        onChange={e => setTariffForm(f => ({ ...f, months: e.target.value.replace(/\D/g, "").slice(0, 2) }))}
                        placeholder="12"
                        className="font-mono"
                      />
                      <p className="text-[11px] text-[#86868b]">
                        0 или пусто — разовая покупка: срок членства она не двигает.
                      </p>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[11px] font-medium text-[#636366] block">Описание</label>
                    <Textarea
                      value={tariffForm.description}
                      onChange={e => setTariffForm(f => ({ ...f, description: e.target.value }))}
                      rows={3}
                      placeholder="Что входит: встречи, мастермайнды, чат резидентов…"
                      className="text-[12px] resize-none"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[11px] font-medium text-[#636366] block">Реквизиты текстом</label>
                    <Textarea
                      value={tariffForm.paymentInfo}
                      onChange={e => setTariffForm(f => ({ ...f, paymentInfo: e.target.value }))}
                      rows={2}
                      placeholder="Перевод по номеру +7 900 000-00-00, получатель Иван П."
                      className="text-[12px] resize-none"
                    />
                  </div>

                  <div className="space-y-2.5">
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-medium text-[#636366] block">Ссылка на оплату</label>
                      <Input
                        value={tariffForm.paymentLink}
                        onChange={e => setTariffForm(f => ({ ...f, paymentLink: e.target.value }))}
                        placeholder="https://…"
                      />
                    </div>
                    {/* Раньше сюда можно было вписать только адрес чужой картинки.
                        Теперь QR грузится файлом — как обложка мероприятия */}
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-medium text-[#636366] block">Картинка с QR или реквизитами</label>
                      <ImageField
                        value={tariffForm.paymentImage}
                        onChange={v => setTariffForm(f => ({ ...f, paymentImage: v }))}
                        onError={msg => notify(msg)}
                        hint="QR-код или реквизиты картинкой — бот пришлёт её вместе с суммой. JPG, PNG, WEBP или GIF, до 8 МБ."
                      />
                    </div>
                  </div>

                  <div className="flex gap-2">
                    <Button onClick={saveTariff} disabled={!tariffForm.title.trim()}>
                      {editingId ? "Сохранить" : "Добавить"}
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => { setAddingTariff(false); setEditingId(""); setTariffForm({ ...emptyTariff }); }}
                    >
                      Отмена
                    </Button>
                  </div>
                </div>
              ) : (
                <Button variant="outline" size="sm" className="gap-2" onClick={() => setAddingTariff(true)}>
                  <Plus className="h-3.5 w-3.5" />
                  Добавить тариф
                </Button>
              )}
            </div>
      </Card>
    </div>
  );
}
