/**
 * Формат отсылок в тексте задач — общий для сервера и браузера.
 *
 * В базе: «Позвони @[Иван Петров](/users/abc)». В поле ввода человек видит
 * «@Иван Петров», а адрес хранится рядом, в списке отсылок поля
 */
export const REF_RE = /@\[([^\]\n]{1,120})\]\((\/[^)\s]{0,300})\)/g;

export interface Ref { label: string; href: string }

export const refToken = (r: Ref) => `@[${r.label.replace(/[\[\]\n]/g, " ").trim()}](${r.href})`;

/** Из хранимого вида — в вид для поля ввода и список отсылок */
export function fromTokens(text: string): { text: string; refs: Ref[] } {
  const refs: Ref[] = [];
  const plain = String(text ?? "").replace(new RegExp(REF_RE.source, "g"), (_m, label: string, href: string) => {
    refs.push({ label, href });
    return `@${label}`;
  });
  return { text: plain, refs };
}

/** Обратно: «@Иван Петров» снова становится отсылкой. Длинные подписи — первыми,
 *  чтобы «@Иван Петров» не превратился в отсылку на «@Иван» */
export function toTokens(text: string, refs: Ref[]): string {
  const byLabel = new Map(refs.map(r => [r.label, r]));
  const labels = [...byLabel.keys()].sort((a, b) => b.length - a.length);
  if (!labels.length) return text;
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`@(${labels.map(esc).join("|")})`, "g");
  return text.replace(re, (_m, label: string) => refToken(byLabel.get(label)!));
}
