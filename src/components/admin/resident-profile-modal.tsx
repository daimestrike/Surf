"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, ExternalLink } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { MembershipBadge } from "@/components/ui/membership-badge";
import { formatDateShort } from "@/lib/utils";

interface ResidentProfile {
  id: string;
  firstName: string;
  lastName: string | null;
  username: string | null;
  telegramId: string | null;
  phone: string | null;
  status: string;
  isStaff: boolean;
  paidUntil: string | null;
  bizField: string | null;
  bizDescription: string | null;
  about: string | null;
  internalNote: string | null;
  notes: string | null;
  tariff: { title: string } | null;
  assignee: { name: string } | null;
  currentGroups: Array<{ name: string }>;
  registrations: Array<{ id: string; status: string; event: { title: string; date: string } }>;
}

function Detail({ label, value }: { label: string; value: string | null | undefined }) {
  return <div className="min-w-0">
    <dt className="text-[11px] text-[#6e6e73]">{label}</dt>
    <dd className="mt-1 text-[13px] text-[#222] whitespace-pre-wrap break-words">{value || "Не указано"}</dd>
  </div>;
}

/** Профиль поверх переписки: закрытие сохраняет выбранный чат и черновик. */
export function ResidentProfileModal({ userId, onClose }: { userId: string; onClose: () => void }) {
  const [profile, setProfile] = useState<ResidentProfile | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/users/${encodeURIComponent(userId)}/card`, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error(response.status === 404 ? "Резидент не найден" : "Не удалось загрузить профиль");
        return response.json() as Promise<ResidentProfile>;
      })
      .then(data => { if (!controller.signal.aborted) setProfile(data); })
      .catch(e => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Не удалось загрузить профиль"); });
    return () => controller.abort();
  }, [userId, attempt]);

  return <Modal open onClose={onClose} title="Профиль резидента" width="lg">
    {error ? <div role="alert" className="py-8 text-center">
      <p className="text-sm text-red-600">{error}</p>
      <button type="button" className="mt-3 text-sm text-[#007AFF] hover:underline" onClick={() => { setError(""); setAttempt(n => n + 1); }}>Попробовать снова</button>
    </div> : !profile ? <div role="status" className="flex items-center justify-center gap-2 py-12 text-sm text-[#6e6e73]">
      <Loader2 className="h-4 w-4 animate-spin" />Загрузка профиля…
    </div> : <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-xl font-semibold text-[#111]">{profile.firstName} {profile.lastName}</h3>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#6e6e73]">
            <span>{({ active: "Активен", inactive: "Неактивен", blocked: "Заблокирован" } as Record<string, string>)[profile.status] || profile.status}</span>
            {profile.isStaff && <span>Сотрудник клуба</span>}
            <MembershipBadge paidUntil={profile.paidUntil} />
          </div>
        </div>
        <Link href={`/users/${profile.id}?from=/dialogs`} className="inline-flex items-center gap-1.5 rounded-lg border border-black/10 px-3 py-2 text-xs text-[#3f3f44] hover:bg-black/5">
          Полная карточка<ExternalLink className="h-3.5 w-3.5" />
        </Link>
      </div>
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 rounded-xl bg-black/[0.025] p-4">
        <Detail label="Телефон" value={profile.phone} />
        <Detail label="Telegram" value={profile.username ? `@${profile.username}` : profile.telegramId} />
        <Detail label="Группы" value={profile.currentGroups.map(g => g.name).join("\n")} />
        <Detail label="Тариф" value={profile.tariff?.title} />
        <Detail label="Ответственный" value={profile.assignee?.name} />
        <Detail label="Членство оплачено до" value={profile.paidUntil ? formatDateShort(profile.paidUntil) : null} />
      </dl>
      <dl className="space-y-4">
        <Detail label="Сфера деятельности" value={profile.bizField} />
        <Detail label="О бизнесе" value={profile.bizDescription} />
        <Detail label="О резиденте" value={profile.about} />
        {(profile.internalNote || profile.notes) && <Detail label="Заметки сотрудников" value={[profile.internalNote, profile.notes].filter(Boolean).join("\n\n")} />}
      </dl>
      <section className="border-t border-black/[0.06] pt-4">
        <h4 className="mb-3 text-sm font-semibold">Последние записи на мероприятия</h4>
        {profile.registrations.length ? <ul className="space-y-2">
          {profile.registrations.slice(0, 5).map(reg => <li key={reg.id} className="flex flex-wrap justify-between gap-2 text-xs">
            <span>{reg.event.title} · {formatDateShort(reg.event.date)}</span>
            <span className="text-[#6e6e73]">{({ paid: "Подтверждено", pending: "Ожидает подтверждения", rejected: "Отклонено" } as Record<string, string>)[reg.status] || reg.status}</span>
          </li>)}
        </ul> : <p className="text-xs text-[#6e6e73]">Записей пока нет</p>}
      </section>
    </div>}
  </Modal>;
}
