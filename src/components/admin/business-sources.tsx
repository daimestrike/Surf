"use client";

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import type { WebSource } from '@/lib/parallel';

export function BusinessSources({ name, inn, onApply }: {
  name?: string | null; inn?: string | null;
  onApply?: (description: string, field: string) => void;
}) {
  const [company, setCompany] = useState(name ?? '');
  const [website, setWebsite] = useState('');
  const [sources, setSources] = useState<WebSource[]>([]);
  const [selected, setSelected] = useState<WebSource | null>(null);
  const [description, setDescription] = useState('');
  const [field, setField] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);

  const reset = () => { setSources([]); setSelected(null); setConfirmed(false); setDescription(''); setField(''); setWarnings([]); setError(''); };
  const draft = async (source: WebSource) => {
    setSelected(source); setDescription(''); setField(''); setConfirmed(false); setBusy(true); setError('');
    try {
      const response = await fetch('/api/business-sources', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'draft', source }),
      });
      const data = await response.json();
      if (!response.ok) { setError(data.error); return; }
      setDescription(data.bizDescription); setField(data.bizField);
      if (!data.bizDescription) setError('В тексте недостаточно данных для описания. Выберите другую страницу.');
    } catch { setError('Не удалось подготовить описание. Заполните его по тексту страницы.'); }
    finally { setBusy(false); }
  };
  const run = async () => {
    reset(); setBusy(true);
    try {
      const response = await fetch('/api/business-sources', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: company, website, inn: inn || undefined }),
      });
      const data = await response.json();
      if (!response.ok) { setError(data.error ?? 'Не удалось найти данные'); return; }
      setSources(data.sources); setWarnings(data.warnings);
      if (!data.sources.length) setError('Русскоязычное описание не найдено. Уточните название или сайт.');
    } catch { setError('Не удалось получить данные. Попробуйте позже.'); }
    finally { setBusy(false); }
  };

  return <details className="rounded-lg border border-black/10 p-3 space-y-2 text-[12px]">
    <summary className="cursor-pointer font-medium">Найти описание бизнеса</summary>
    <p className="text-[#636366]">Найдите страницу компании и составьте описание по источнику.</p>
    <Input aria-label="Название компании для поиска" placeholder="Название компании" value={company} disabled={busy} onChange={e => { setCompany(e.target.value); reset(); }} />
    <Input aria-label="Официальный сайт компании" placeholder="https://company.ru — если известен" value={website} disabled={busy} onChange={e => { setWebsite(e.target.value); reset(); }} />
    <Button type="button" size="sm" variant="outline" disabled={busy || !company.trim()} onClick={run}>{busy ? 'Ищем и читаем страницы…' : 'Найти источники'}</Button>
    {error && <p role="alert" className="text-red-600">{error}</p>}
    {warnings.map(w => <p key={w} className="text-amber-700">{w}</p>)}
    {sources.map(source => <div key={source.url} className="rounded-lg bg-black/[0.03] p-2 space-y-2">
      <a href={source.url} target="_blank" rel="noopener noreferrer" className="underline break-all">{source.title}</a>
      <p className="text-[10px] text-[#636366] break-all">{source.url}</p>
      <details><summary className="cursor-pointer">Прочитать найденный текст</summary><p className="whitespace-pre-wrap max-h-60 overflow-auto mt-2">{source.excerpts.join('\n\n')}</p></details>
      {onApply && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => draft(source)}>Подготовить описание по этой странице</Button>}
    </div>)}
    {selected && onApply && <div className="space-y-2">
      <p>Источник: {selected.title}</p>
      <Input aria-label="Направление бизнеса по источнику" disabled={busy} value={field} onChange={e => { setField(e.target.value); setConfirmed(false); }} placeholder="Направление бизнеса" maxLength={100} />
      <Textarea aria-label="Описание бизнеса по источнику" disabled={busy} value={description} onChange={e => { setDescription(e.target.value); setConfirmed(false); }} placeholder="Кратко опишите отрасль, продукты и услуги по найденному тексту" rows={3} maxLength={3000} />
      <label className="flex items-start gap-2"><input type="checkbox" disabled={busy} checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />Я проверил, что это нужная компания и описание соответствует источнику</label>
      <Button type="button" size="sm" disabled={busy || !confirmed || !description.trim()} onClick={() => {
        onApply(`${description.trim()}\n\nИсточник: ${selected.url} (проверено ${new Date().toLocaleDateString('ru-RU')})`, field.trim());
        setSelected(null); setConfirmed(false);
      }}>Перенести в описание бизнеса</Button>
      <p className="text-[#636366]">Описание и указанное направление в форме будут заменены. Изменения сохранятся после сохранения анкеты.</p>
    </div>}
  </details>;
}
