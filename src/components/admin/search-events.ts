/** Открыть поиск (Ctrl+K) из любой кнопки — без общего состояния и циклических импортов */
export const OPEN_SEARCH = "kvantum:open-search";
export const openSearch = () => window.dispatchEvent(new Event(OPEN_SEARCH));
/** «⌘K» на Mac, «Ctrl K» на остальных */
export const searchShortcut = () => (typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K");

/** Открыть окно «Приложение для Android» (ссылка, QR, файл) */
export const OPEN_APP_SHARE = "kvantum:open-app-share";
export const openAppShare = () => window.dispatchEvent(new Event(OPEN_APP_SHARE));
