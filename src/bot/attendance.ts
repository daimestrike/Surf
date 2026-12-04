import type { Context } from "telegraf";
import { isBotManager } from "../lib/notify-manager";
import { markAttendance, markRestCame, type AttendanceAsk, type AttendanceItem, type AttendanceKind } from "../lib/attendance-reminder";
import type { BotRuntime, ManagerKeyboard } from "./types";

/**
 * Кнопки под утренним «Кто пришёл?» (lib/attendance-reminder.ts).
 *
 * ✅ / ❌ у человека — отметка «был» / «не пришёл», ровно как галочка в панели.
 * Строка меняется на итог, «↩» рядом снимает отметку, если нажали не туда.
 * «Остальные пришли» отмечает всех, кого ещё не отметили. Нажимать может
 * только менеджер бота.
 */

type Kb = ManagerKeyboard["inline_keyboard"];
type Btn = Kb[number][number];

const cb = (b: Btn) => ("callback_data" in b ? b.callback_data : "");
const short = (name: string) => (name.length > 26 ? `${name.slice(0, 25)}…` : name);

/** Ряд с выбором: «✅ Имя» и «❌» */
export const askRow = (kind: AttendanceKind, id: string, name: string): Btn[] => [
  { text: `✅ ${short(name)}`, callback_data: `at:y:${kind}:${id}` },
  { text: "❌ не пришёл", callback_data: `at:n:${kind}:${id}` },
];
/** Ряд-итог: что отмечено и «↩», чтобы снять */
const doneRow = (kind: AttendanceKind, id: string, name: string, came: boolean): Btn[] => [
  { text: `${came ? "✅" : "❌"} ${short(name)} — ${came ? "был" : "не пришёл"}`, callback_data: `at:x:${kind}:${id}` },
  { text: "↩", callback_data: `at:u:${kind}:${id}` },
];

export function attendanceKeyboard(ask: AttendanceAsk): ManagerKeyboard {
  return { inline_keyboard: [
    ...ask.items.map((i: AttendanceItem) => askRow(i.kind, i.id, i.name)),
    [{ text: "✅ Остальные пришли", callback_data: `at:all:${ask.eventId}` }],
  ] };
}

const answer = async (ctx: Context, text = "") => {
  try { await ctx.answerCbQuery(text); } catch { /* «часики» не сняли — не беда */ }
};
function currentKeyboard(ctx: Context): Kb {
  const msg = ctx.callbackQuery?.message as { reply_markup?: { inline_keyboard?: Kb } } | undefined;
  return msg?.reply_markup?.inline_keyboard ?? [];
}
async function setKeyboard(ctx: Context, kb: Kb) {
  try { await ctx.editMessageReplyMarkup({ inline_keyboard: kb }); } catch { /* сообщение старое или не изменилось — отметка всё равно сохранена */ }
}
/** Имя из кнопки «✅ Имя» — чтобы не ходить в базу ради подписи */
const nameFrom = (row: Btn[]) => row[0]?.text.replace(/^[✅❌]\s*/, "").replace(/\s—\s(был|не пришёл)$/, "") ?? "";

export function registerAttendance(rt: BotRuntime) {
  const { bot, cfg } = rt;

  bot.action(/^at:(.+)$/, async (ctx) => {
    const [step, a, b] = ctx.match[1].split(":");
    if (!await isBotManager(cfg.id, ctx.from?.id)) { await answer(ctx, "Отмечает менеджер"); return; }
    const kb = currentKeyboard(ctx);

    if (step === "all") {
      const done = await markRestCame(a);
      const ids = new Set([...done.registrations.map(id => `r:${id}`), ...done.guests.map(id => `g:${id}`)]);
      const next = kb
        .filter(row => !row.some(btn => cb(btn).startsWith("at:all:")))
        .map(row => {
          const m = /^at:[yn]:([rg]):(.+)$/.exec(cb(row[0]));
          return m && ids.has(`${m[1]}:${m[2]}`) ? doneRow(m[1] as AttendanceKind, m[2], nameFrom(row), true) : row;
        });
      await setKeyboard(ctx, next);
      const n = ids.size;
      await answer(ctx, n ? `Отмечено «был»: ${n}` : "Все уже отмечены");
      return;
    }

    const kind = a as AttendanceKind;
    if ((kind !== "r" && kind !== "g") || !b) { await answer(ctx); return; }
    if (step === "x") { await answer(ctx, "Уже отмечено. Передумали — нажмите ↩"); return; }

    const value = step === "y" ? true : step === "n" ? false : step === "u" ? null : undefined;
    if (value === undefined) { await answer(ctx); return; }
    const res = await markAttendance(kind, b, value);
    if (!res) { await answer(ctx, "Запись не найдена — возможно, её удалили в панели"); return; }

    const key = `:${kind}:${b}`;
    const row = value === null ? askRow(kind, b, res.name) : doneRow(kind, b, res.name, value);
    await setKeyboard(ctx, kb.map(r => (r.some(btn => cb(btn).endsWith(key)) ? row : r)));
    await answer(ctx, value === null ? "Отметка снята" : value ? "Отмечено: был" : "Отмечено: не пришёл");
  });
}
