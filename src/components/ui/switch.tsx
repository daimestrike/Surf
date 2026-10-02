"use client";

/**
 * Переключатель в стиле панели.
 *
 * Тот же вид, что у «показывать в боте» в мероприятиях, — вынесен, чтобы
 * настройки в разных разделах не расходились: где-то чекбокс, где-то тумблер.
 */
export function Switch({ checked, onChange, disabled, label }: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  /** Для читалок; видимая подпись живёт снаружи */
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative w-11 h-6 shrink-0 rounded-full transition-colors duration-200 disabled:opacity-40 ${
        checked ? "bg-[#1d1d1f]" : "bg-black/15"
      }`}
    >
      <span
        className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform duration-200 ${
          checked ? "translate-x-5" : "translate-x-0"
        }`}
      />
    </button>
  );
}
