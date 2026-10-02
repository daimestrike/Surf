export const VIDEO_ACTIONS = [
  { key: "start", label: "Приветствие /start", module: "all" },
  { key: "events", label: "Мероприятия", module: "club" },
  { key: "coffee", label: "Квантум Кофе", module: "club" },
  { key: "photos", label: "Фотоальбомы", module: "club" },
  { key: "knowledge", label: "База знаний", module: "club" },
  { key: "manager", label: "Связаться с менеджером", module: "club" },
  { key: "sales:root", label: "Вернуться к тарифам", module: "sales" },
  { key: "sales:tariff", label: "Посмотреть выбранный тариф", module: "sales" },
  { key: "sales:apply", label: "Оставить заявку", module: "sales" },
  { key: "sales:payment", label: "Получить реквизиты оплаты", module: "sales" },
  { key: "sales:proof", label: "Нажать «Я оплатил»", module: "sales" },
] as const;
export type VideoAction = typeof VIDEO_ACTIONS[number]["key"];
export interface VideoNoteItem { id: string; name: string; duration: number; length: number }
export const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
