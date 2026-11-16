import type { Metadata } from "next";
import { Montserrat } from "next/font/google";
import { ANDROID_DOWNLOAD, currentRelease, formatSize } from "@/lib/android-app";
import { formatMsk } from "@/lib/msk";

/**
 * Страница, которую отправляют резиденту: «скачайте приложение клуба».
 * Открывается с телефона, без входа. Оформлена как само приложение:
 * светлая, мягкий оранжевый, Montserrat
 */

const montserrat = Montserrat({ subsets: ["latin", "cyrillic"], weight: ["500", "600", "700", "800"] });

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  // Превью ссылки в мессенджере берёт иконку по полному адресу — без базы
  // Next подставлял localhost
  metadataBase: new URL(process.env.MOBILE_PUBLIC_URL || process.env.PUBLIC_URL || "https://surf.bau4you.co"),
  title: "Приложение клуба «Квантум» для Android",
  description: "Мероприятия, знакомства и визитка резидента — в приложении бизнес-клуба «Квантум».",
  robots: { index: false, follow: false },
  openGraph: { title: "Приложение клуба «Квантум»", description: "Скачать для Android", images: ["/app-icon.png"] },
  icons: { icon: "/app-icon.png", apple: "/app-icon.png" },
};

const STEPS = [
  { title: "Скачайте файл", text: "Нажмите кнопку выше. Телефон может предупредить о файле из интернета — это нормально для приложений не из Google Play." },
  { title: "Откройте и установите", text: "Откройте скачанный файл. Если телефон попросит, разрешите установку из браузера или из Telegram, затем нажмите «Установить»." },
  { title: "Войдите по номеру", text: "Введите номер телефона, который есть у клуба. Код придёт в Telegram от бота клуба." },
];

const FEATURES = ["Мероприятия и запись в один клик", "Резиденты клуба и знакомства", "Ваша визитка с QR-кодом", "Связь с менеджером клуба"];

export default function AndroidPage() {
  const r = currentRelease();

  return (
    <main className={`${montserrat.className} min-h-full bg-[#F5F5F7] text-[#141414] px-4 py-10 flex justify-center`}>
      <div className="w-full max-w-md">
        <div className="flex items-center gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/app-icon.png" alt="" width={72} height={72} className="h-[72px] w-[72px] rounded-[20px] shadow-[0_10px_30px_rgba(238,138,91,0.35)]" />
          <div>
            <h1 className="text-[28px] font-extrabold leading-none tracking-tight">Квантум</h1>
            <p className="mt-1.5 text-[13px] font-medium text-[#6e6e73]">Приложение бизнес-клуба для Android</p>
          </div>
        </div>

        <ul className="mt-7 grid grid-cols-2 gap-2">
          {FEATURES.map(f => (
            <li key={f} className="rounded-2xl bg-white px-3.5 py-3 text-[13px] font-semibold leading-snug shadow-[0_1px_2px_rgba(0,0,0,0.04)]">{f}</li>
          ))}
        </ul>

        {r ? (
          <>
            <a href={ANDROID_DOWNLOAD} download={r.file}
              className="mt-6 flex items-center justify-center gap-2 rounded-full bg-[#EE8A5B] py-4 text-[16px] font-bold text-white shadow-[0_10px_30px_rgba(238,138,91,0.4)] active:bg-[#DB7346]">
              <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round"><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 20h14" /></svg>
              Скачать для Android
            </a>
            <p className="mt-2.5 text-center text-[12px] text-[#6e6e73]">
              Версия {r.versionName} · {formatSize(r.size)} · от {formatMsk(new Date(r.publishedAt), { day: "numeric", month: "long", year: "numeric", hour: undefined, minute: undefined })}
            </p>
          </>
        ) : (
          <p className="mt-6 rounded-2xl bg-white px-5 py-4 text-center text-[14px] font-medium text-[#3f3f44]">
            Приложение скоро появится здесь. Пока всё доступно в боте клуба в Telegram.
          </p>
        )}

        <section className="mt-8">
          <h2 className="text-[13px] font-bold uppercase tracking-wider text-[#CC6534]">Как установить</h2>
          <ol className="mt-3 space-y-2.5">
            {STEPS.map((s, i) => (
              <li key={s.title} className="flex gap-3.5 rounded-2xl bg-white px-4 py-3.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#FCE1D1] text-[13px] font-bold text-[#CC6534]">{i + 1}</span>
                <div>
                  <p className="text-[15px] font-bold">{s.title}</p>
                  <p className="mt-0.5 text-[13px] leading-relaxed text-[#545458]">{s.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <p className="mt-6 text-center text-[12px] leading-relaxed text-[#86868b]">
          Приложение для iPhone пока готовится — всё то же есть в боте клуба в Telegram.
        </p>
      </div>
    </main>
  );
}
