import { Badge } from "@/components/ui/badge";
import { residentState, STATE_INFO, type ResidentLike } from "@/lib/resident-state";

/**
 * Кто этот человек для клуба — одним значком с подсказкой.
 *
 * `quiet` прячет обычное состояние «В клубе»: в длинном списке оно стояло бы
 * на каждой строке и ничего не сообщало. В карточке его показываем всегда.
 */
export function ResidentBadge({ user, quiet = false, className }: {
  user: ResidentLike;
  quiet?: boolean;
  className?: string;
}) {
  const state = residentState(user);
  if (quiet && state === "member") return null;
  const info = STATE_INFO[state];
  return (
    <Badge variant={info.variant} title={info.hint} className={[info.className, className].filter(Boolean).join(" ") || undefined}>
      {info.label}
    </Badge>
  );
}
