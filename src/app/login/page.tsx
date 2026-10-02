"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Mail, Lock, Eye, EyeOff, ArrowRight, AlertCircle } from "lucide-react";

const PAINTING =
  "https://s3.twcstorage.ru/5e559db6-b49dc67b-2ab0-4413-9567-c6e34e6a5bd4/a_hanging_bouquet_of_flowers_1992.51.5.jpg";

/** Поле ввода с иконкой: рамка и подсветка меняются через focus-within, без обработчиков */
function Field({
  icon: Icon, label, type, value, onChange, placeholder, autoComplete, autoFocus, trailing,
}: {
  icon: React.ElementType;
  label: string;
  type: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  autoComplete: string;
  autoFocus?: boolean;
  trailing?: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label className="block text-[11px] font-medium text-white/45 tracking-[0.08em]">{label}</label>
      <div
        className="group flex items-center gap-2.5 h-12 rounded-xl px-3.5 transition-all duration-200
                   bg-white/[0.06] border border-white/[0.12]
                   focus-within:bg-white/[0.10] focus-within:border-white/30
                   focus-within:shadow-[0_0_0_3px_rgba(255,255,255,0.07)]"
      >
        <Icon className="h-[17px] w-[17px] text-white/30 group-focus-within:text-white/60 transition-colors shrink-0" />
        <input
          type={type}
          value={value}
          onChange={e => onChange(e.target.value)}
          placeholder={placeholder}
          required
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          className="flex-1 min-w-0 bg-transparent text-[14.5px] text-white placeholder:text-white/20 focus:outline-none"
        />
        {trailing}
      </div>
    </div>
  );
}

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPass, setShowPass] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();
    if (res.ok) {
      router.push("/dashboard");
    } else {
      setError(data.error || "Ошибка входа");
      setLoading(false);
    }
  }

  return (
    <div className="relative min-h-screen w-full overflow-hidden flex items-center justify-center lg:justify-start">

      {/* ── Фон: картина ── */}
      <div
        className="absolute inset-0 bg-cover bg-[center_top_28%] scale-[1.03]"
        style={{ backgroundImage: `url('${PAINTING}')` }}
      />

      {/* тёмный градиент: слева гуще */}
      <div className="absolute inset-0 bg-gradient-to-r from-black/85 via-black/45 to-black/70" />
      {/* верх/низ затемнение */}
      <div className="absolute inset-0 bg-gradient-to-b from-black/35 via-transparent to-black/55" />

      {/* ── Форма ── */}
      <div className="relative z-10 w-full lg:w-auto lg:ml-16 xl:ml-24 px-6 lg:px-0">
        <div className="w-full max-w-[380px] mx-auto lg:mx-0">

          {/* Логотип и заголовок */}
          <div className="mb-7" style={{ animation: "fadeUp .5s cubic-bezier(.4,0,.2,1) both" }}>
            <div
              className="w-11 h-11 rounded-[13px] bg-white flex items-center justify-center mb-5"
              style={{ boxShadow: "0 8px 24px rgba(0,0,0,0.45), 0 0 0 1px rgba(255,255,255,0.12)" }}
            >
              <span className="font-heading font-black text-[#111] text-[19px] leading-none">Q</span>
            </div>
            <h1 className="text-white font-heading font-bold text-[32px] tracking-[-0.03em] leading-tight mb-1.5">
              Добро пожаловать
            </h1>
            <p className="text-white/50 text-[14px]">Войдите в Quantum Admin</p>
          </div>

          {/* Карточка */}
          <form
            onSubmit={handleSubmit}
            className="rounded-[22px] p-6 space-y-4 relative overflow-hidden"
            style={{
              background: "rgba(10, 10, 12, 0.7)",
              backdropFilter: "blur(30px) saturate(150%)",
              WebkitBackdropFilter: "blur(30px) saturate(150%)",
              border: "1px solid rgba(255,255,255,0.10)",
              boxShadow: "0 24px 70px rgba(0,0,0,0.6), 0 1px 0 rgba(255,255,255,0.07) inset",
              animation: "fadeUp .5s cubic-bezier(.4,0,.2,1) .08s both",
            }}
          >
            {/* тонкий блик по верхней кромке */}
            <div
              className="absolute inset-x-6 top-0 h-px pointer-events-none"
              style={{ background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.35), transparent)" }}
            />

            <Field
              icon={Mail}
              label="EMAIL"
              type="email"
              value={email}
              onChange={setEmail}
              placeholder="admin@example.com"
              autoComplete="email"
              autoFocus
            />

            <Field
              icon={Lock}
              label="ПАРОЛЬ"
              type={showPass ? "text" : "password"}
              value={password}
              onChange={setPassword}
              placeholder="••••••••"
              autoComplete="current-password"
              trailing={
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setShowPass(v => !v)}
                  title={showPass ? "Скрыть пароль" : "Показать пароль"}
                  className="text-white/30 hover:text-white/70 transition-colors"
                >
                  {showPass ? <EyeOff className="h-[17px] w-[17px]" /> : <Eye className="h-[17px] w-[17px]" />}
                </button>
              }
            />

            {error && (
              <div
                className="flex items-start gap-2 text-[12.5px] px-3.5 py-2.5 rounded-xl"
                style={{
                  background: "rgba(239,68,68,0.14)",
                  border: "1px solid rgba(239,68,68,0.28)",
                  color: "#fca5a5",
                  animation: "shake .35s cubic-bezier(.36,.07,.19,.97) both",
                }}
              >
                <AlertCircle className="h-4 w-4 mt-px shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div style={{ height: "1px", background: "rgba(255,255,255,0.07)", margin: "2px 0" }} />

            <button
              type="submit"
              disabled={loading}
              className="group w-full h-12 rounded-xl text-[14.5px] font-semibold flex items-center justify-center gap-2 transition-all duration-150 active:scale-[0.985] disabled:opacity-60 disabled:active:scale-100"
              style={{
                background: "linear-gradient(180deg, #ffffff 0%, #ededed 100%)",
                color: "#111",
                boxShadow: "0 4px 14px rgba(0,0,0,0.35), 0 1px 0 rgba(255,255,255,0.6) inset",
              }}
            >
              {loading ? (
                <>
                  <span
                    className="w-4 h-4 rounded-full border-2 border-[#111]/25 border-t-[#111]"
                    style={{ animation: "spin .7s linear infinite" }}
                  />
                  Входим…
                </>
              ) : (
                <>
                  Войти
                  <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-1" />
                </>
              )}
            </button>
          </form>

          {/* Подпись к картине */}
          <p
            className="text-white/25 text-[11px] text-center mt-5 tracking-wide"
            style={{ animation: "fadeUp .5s cubic-bezier(.4,0,.2,1) .16s both" }}
          >
            Abraham Mignon · A Hanging Bouquet of Flowers · ок. 1665–1670
          </p>
        </div>
      </div>

      {/* ── Описание картины ── */}
      <div
        className="absolute z-10 hidden xl:block right-14 top-1/2 -translate-y-1/2 max-w-[320px] rounded-2xl px-5 py-5"
        style={{
          background: "rgba(10, 10, 12, 0.45)",
          backdropFilter: "blur(18px) saturate(130%)",
          WebkitBackdropFilter: "blur(18px) saturate(130%)",
          border: "1px solid rgba(255,255,255,0.07)",
        }}
      >
        <p className="text-white/80 font-heading font-semibold text-[15px] tracking-[-0.01em] mb-3">
          Букет, которого не бывает
        </p>
        <p className="text-white/55 text-[13px] leading-relaxed mb-3">
          Роза, полосатый тюльпан, мак, вьюнок, ветка калины и колосья пшеницы цветут
          в разные месяцы — вместе они не встречаются никогда. Минён собрал их
          в один букет, подвязал синей лентой и подвесил в темноте: каждый цветок
          остаётся собой и при этом держит целое.
        </p>
        <p className="text-white/55 text-[13px] leading-relaxed">
          Клуб устроен так же. Разные люди, разные дела, разные сезоны —
          и одна лента, которая делает из них букет.
        </p>
      </div>

      {/* Подпись внизу */}
      <div className="absolute bottom-6 left-0 right-0 z-10 text-center px-6">
        <span className="text-white/45 text-[11px] tracking-[0.12em]">
          Создано для Квантум Клуба
        </span>
      </div>

      <style>{`
        @keyframes fadeUp {
          from { opacity: 0; transform: translateY(16px); }
          to   { opacity: 1; transform: translateY(0); }
        }
        @keyframes shake {
          10%, 90% { transform: translateX(-1px); }
          20%, 80% { transform: translateX(2px); }
          30%, 50%, 70% { transform: translateX(-4px); }
          40%, 60% { transform: translateX(4px); }
        }
        @keyframes spin { to { transform: rotate(360deg); } }
      `}</style>
    </div>
  );
}
