import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { publicCard } from "@/lib/mobile/card";

/**
 * Визитка резидента по ссылке из QR-кода. Её открывает камера любого
 * телефона — и у кого нет приложения. Показываем только то, что человек
 * сам вынес на визитку; телефон и Telegram — только знакомым в приложении.
 */

type Props = { params: Promise<{ code: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { code } = await params;
  const c = await publicCard(code);
  if (!c) return { title: "Визитка не найдена — Квантум" };
  const name = [c.firstName, c.lastName].filter(Boolean).join(" ");
  return {
    title: `${name} — Квантум`,
    description: [c.position, c.company].filter(Boolean).join(", ") || c.tierLabel,
    robots: { index: false, follow: false },
  };
}

const TIER_BG: Record<string, string> = {
  staff: "linear-gradient(135deg, #1E1E1E 0%, #070707 100%)",
  veteran: "linear-gradient(135deg, #8A5A1C 0%, #3B2309 55%, #070707 100%)",
  resident: "linear-gradient(135deg, #E05202 0%, #391805 60%, #070707 100%)",
  member: "linear-gradient(135deg, #2A2A2A 0%, #141414 100%)",
};

export default async function CardPage({ params }: Props) {
  const { code } = await params;
  const c = await publicCard(code);
  if (!c) notFound();
  const name = [c.firstName, c.lastName].filter(Boolean).join(" ");
  const work = [c.position, c.company].filter(Boolean).join(" · ");
  const rows: Array<[string, string]> = [
    ["Сфера", c.bizField], ["О себе", c.about], ["Чем могу помочь", c.canHelp], ["Кого ищу", c.lookingFor],
  ].filter(([, v]) => v) as Array<[string, string]>;

  return (
    <main className="min-h-full bg-[#070707] text-white px-4 py-10 flex justify-center">
      <div className="w-full max-w-md">
        <p className="text-[#FF5C00] font-bold tracking-tight text-2xl uppercase">Квантум</p>
        <p className="text-[10px] tracking-[0.4em] text-white/70 uppercase mb-8">Бизнес-клуб</p>

        <section className="rounded-[28px] p-6 border border-white/10 shadow-2xl" style={{ background: TIER_BG[c.tier] }}>
          <div className="flex items-center gap-4">
            {c.avatarUrl
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={c.avatarUrl} alt="" className="h-20 w-20 shrink-0 rounded-full object-cover border-2 border-white/20" />
              : <div className="h-20 w-20 shrink-0 rounded-full bg-black/40 border-2 border-white/20 flex items-center justify-center text-3xl font-bold">{c.firstName.slice(0, 1)}</div>}
            <div className="min-w-0">
              <span className="inline-block rounded-full bg-black/35 px-3 py-1 text-[11px] uppercase tracking-wider text-white/90">{c.tierLabel}</span>
              <h1 className="mt-2 text-3xl font-bold uppercase leading-none break-words">{name}</h1>
            </div>
          </div>
          {work && <p className="mt-5 text-white/85">{work}</p>}
          {c.city && <p className="mt-1 text-sm text-white/60">{c.city}</p>}
        </section>

        {rows.length > 0 && (
          <section className="mt-4 rounded-[24px] bg-[#141414] border border-white/10 divide-y divide-white/10">
            {rows.map(([k, v]) => (
              <div key={k} className="p-5">
                <p className="text-[11px] uppercase tracking-wider text-white/40">{k}</p>
                <p className="mt-1 text-[15px] leading-relaxed text-white/90 whitespace-pre-line">{v}</p>
              </div>
            ))}
          </section>
        )}

        {c.website && (
          <a href={c.website} rel="noopener nofollow" className="mt-4 block rounded-full bg-[#141414] border border-white/10 py-4 text-center text-white/90">
            {c.website.replace(/^https?:\/\//, "")}
          </a>
        )}
        <a href={`quantum://card/${c.code}`} className="mt-3 block rounded-full bg-[#FF5C00] py-4 text-center font-bold uppercase tracking-wide">
          Открыть в приложении
        </a>
        <p className="mt-4 text-center text-xs text-white/40">
          В приложении клуба визитку можно сохранить в знакомые — там же появятся контакты.
        </p>
        <a href="/android" className="mt-2 block text-center text-xs text-white/60 underline underline-offset-2">
          Нет приложения? Скачать для Android
        </a>
      </div>
    </main>
  );
}
