/**
 * Заявки «Хочу в клуб» из приложения. Лид в воронке требует Telegram ID, а у
 * человека из приложения его нет — вместо него метка с номером телефона.
 * Метка не должна попасть ни в карточку резидента, ни в отправку в Telegram:
 * везде, где берётся telegramId лида, он проходит через realTelegramId.
 *
 * Без prisma — файл импортируется и в интерфейсе панели.
 */
export const APP_LEAD_BOT = "app";
const PREFIX = "app:";

export const appLeadKey = (phoneDigits: string) => `${PREFIX}${phoneDigits}`;
export const isAppLead = (telegramId: string | null | undefined) => !!telegramId?.startsWith(PREFIX);
export const realTelegramId = (telegramId: string | null | undefined): string | null =>
  telegramId && !isAppLead(telegramId) ? telegramId : null;

export const APP_LEAD_NO_TELEGRAM = "Заявка из приложения: Telegram у человека не привязан — свяжитесь по телефону";
