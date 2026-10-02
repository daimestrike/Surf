import { AsyncLocalStorage } from "node:async_hooks";
import type { Context } from "telegraf";
import { prisma } from "../lib/prisma";
import { loadPresaleSettings } from "../lib/presale-settings";

const output = new AsyncLocalStorage<number[]>();
const queues = new Map<string, Promise<void>>();

/** Учитываем только собственные сообщения presale, никогда сообщения человека. */
export async function presaleMessage<T extends { message_id: number }>(send: Promise<T>): Promise<T> {
  const message = await send;
  output.getStore()?.push(message.message_id);
  return message;
}

/** Сначала доставляем новый экран, затем убираем старый. При сбое старые кнопки остаются. */
export async function presaleTransition(ctx: Context, botId: string, render: () => Promise<void>, forceReplace = false) {
  if (ctx.chat?.type !== "private") return render();
  const chatId = String(ctx.chat.id);
  const key = `${botId}:${chatId}`;
  const previous = queues.get(key) ?? Promise.resolve();
  const task = previous.catch(() => {}).then(async () => {
    const where = { botId_chatId: { botId, chatId } };
    const [state, settings] = await Promise.all([
      prisma.presaleChatState.findUnique({ where }), loadPresaleSettings(botId),
    ]);
    let old: number[] = [];
    try { const ids: unknown = JSON.parse(state?.messageIds ?? "[]"); if (Array.isArray(ids)) old = ids.filter((id): id is number => Number.isSafeInteger(id) && id > 0); } catch {}
    const sent: number[] = [];
    let complete = false;
    try {
      await output.run(sent, render);
      complete = true;
    } finally {
      if (sent.length) {
        // При частичной отправке сохраняем и старые, и новые ID для следующего перехода.
        await prisma.presaleChatState.upsert({ where, create: { botId, chatId, messageIds: JSON.stringify([...old, ...sent]) }, update: { messageIds: JSON.stringify([...old, ...sent]) } });
        if (complete) {
          if (settings.replacePrevious || forceReplace) {
            for (const id of old) {
              if (sent.includes(id)) continue;
              try { await ctx.telegram.deleteMessage(chatId, id); }
              catch { /* Telegram мог удалить сообщение ранее или запретить удаление старого. Воронка продолжается. */ }
            }
          }
          await prisma.presaleChatState.update({ where, data: { messageIds: JSON.stringify(sent) } });
        }
      }
    }
  });
  queues.set(key, task);
  try { await task; } finally { if (queues.get(key) === task) queues.delete(key); }
}
