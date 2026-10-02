import { Badge } from "@/components/ui/badge";
import { membershipState, membershipLabel } from "@/lib/membership";

/**
 * Состояние членства одним значком.
 *
 * Цвет несёт тот же смысл, что и в остальной панели: зелёный — всё в порядке,
 * янтарный — требует внимания на этой неделе, красный — уже просрочено.
 */
export function MembershipBadge({
  paidUntil,
  className,
}: {
  paidUntil: string | Date | null | undefined;
  className?: string;
}) {
  const state = membershipState(paidUntil);
  // Членство не заводили — молчим: у карточек, созданных до появления сроков,
  // и у гостей это не проблема, и красный значок у всех подряд обесценил бы его
  if (state === "none") return null;

  return (
    <Badge
      variant={state === "expired" ? "destructive" : state === "expiring" ? "warning" : "success"}
      className={className}
    >
      {membershipLabel(paidUntil)}
    </Badge>
  );
}
