import { alfaConfig, tbankConfig, tochkaConfig, type BankProvider } from "./config";
import type { IncomingTransaction } from "./domain";
import type { BankBalance } from "./bank-common";
import { fetchAlfaDay } from "./alfa";
import { fetchTochkaBalance, fetchTochkaDay } from "./tochka";
import { fetchTbankBalance, fetchTbankDay } from "./tbank";

/**
 * Банки с одинаковым контрактом для обмена: день выписки (только входящие
 * рублевые операции) и, где банк это умеет, текущий остаток. Поступления всех
 * банков сопоставляются со счетами одной и той же логикой.
 */
type BankConnector = {
  title: string;
  accountNumber: () => string;
  /** OAuth через страницу банка; без него обмен не начнется */
  authorization: "oauth" | "optional-oauth" | "token";
  fetchDay: (date: string, renew: () => Promise<void>) => Promise<IncomingTransaction[]>;
  fetchBalance: (() => Promise<BankBalance>) | null;
};

export const BANKS: Record<BankProvider, BankConnector> = {
  alfa: { title: "Альфа-Бизнес", accountNumber: () => alfaConfig().accountNumber, authorization: "oauth", fetchDay: fetchAlfaDay, fetchBalance: null },
  tochka: { title: "Точка", accountNumber: () => tochkaConfig().accountNumber, authorization: "optional-oauth", fetchDay: fetchTochkaDay, fetchBalance: fetchTochkaBalance },
  tbank: { title: "Т-Бизнес", accountNumber: () => tbankConfig().accountNumber, authorization: "token", fetchDay: fetchTbankDay, fetchBalance: fetchTbankBalance },
};

/** Требует ли подключение входа через банк, чтобы читать выписку */
export function needsBankAuthorization(provider: BankProvider): boolean {
  const mode = BANKS[provider].authorization;
  if (mode === "oauth") return true;
  if (mode === "token") return false;
  try { return !!tochkaConfig().clientId; } catch { return false; }
}
