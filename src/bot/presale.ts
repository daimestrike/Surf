import { Markup, Context } from "telegraf";
import type { InlineKeyboardButton } from "telegraf/types";
import { presaleMessage, presaleTransition } from "./presale-messages";
import { loadPresaleSettings } from "../lib/presale-settings";
import { prisma } from "../lib/prisma";
import { sendVideoNote } from "../lib/video-notes";
import { photoSource } from "../lib/uploads";
import {
  loadScreens, loadPeople, parseButtons, optionsFor, inBranch, ROLES, CITIES, REQUESTS, labelOf,
} from "../lib/presale-content";
import { leadDecisionKeyboard } from "./lead-decisions";
import type { BotRuntime } from "./types";

/**
 * Знакомство с клубом — путь холодного человека от первого касания к приглашению.
 *
 * Раньше бот продаж на /start сразу показывал прайс. Это работает с тем, кто уже
 * решил вступать, и не работает с тем, кто про клуб ещё ничего не знает: цена без
 * контекста отвечает на вопрос, который человек себе не задавал.
 *
 * Здесь сначала объясняем, что такое клуб и кто внутри, попутно узнаём роль, город
 * и запрос — а заканчиваем не покупкой, а приглашением на гостевую встречу. Дальше
 * разговор ведёт менеджер, и начинает он его не вслепую.
 *
 * Сам сценарий бот не знает: он идёт по экранам из базы (PresaleScreen) в их
 * порядке. Раньше последовательность была зашита здесь обработчиками — добавить
 * блок или поменять два местами означало выкатку.
 *
 * Состояние держим в заявке (Lead), а не в памяти: перезапуск бота не должен
 * стирать пройденный путь, и менеджер должен видеть, где человек остановился.
 */

interface Lead {
  id: string;
  firstName: string;
  lastName: string | null;
  username: string | null;
  phone: string | null;
  role: string | null;
  city: string | null;
  request: string | null;
  source: string | null;
  step: string | null;
  invitedAt: Date | null;
}

type Screen = Awaited<ReturnType<typeof loadScreens>>[number];

export interface PresaleDeps {
  /** Заявка этого человека у этого бота — общая с остальным продажником */
  findOrCreateLead: (ctx: Context) => Promise<Lead>;
  esc: (s: string) => string;
  ack: (ctx: Context) => Promise<void>;
  leadName: (l: { firstName: string; lastName: string | null }) => string;
  /** Клавиатура запроса телефона — та же, что в оплате */
  phoneKeyboard: ReturnType<typeof Markup.keyboard>;
}

/** Длиннее — Telegram не примет как подпись к фотографии, шлём отдельным сообщением */
const MAX_CAPTION = 1000;

/** Клавиатура под сообщением: кнопки под текстом или просьба поделиться номером */
type Keyboard = ReturnType<typeof Markup.inlineKeyboard> | ReturnType<typeof Markup.keyboard>;

export function registerPresale(rt: BotRuntime, deps: PresaleDeps) {
  const { bot, cfg, notifyManager } = rt;
  const { findOrCreateLead, esc, ack, leadName, phoneKeyboard } = deps;

  const setStep = (id: string, step: string, extra: Record<string, unknown> = {}) =>
    prisma.lead.update({ where: { id }, data: { step, ...extra } });

  const say = (ctx: Context, text: string, markup?: Keyboard) =>
    presaleMessage(ctx.reply(text, { parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...(markup ?? {}) }));

  /**
   * Куда ведёт действие — общий расчёт для кнопок блока и вариантов ответа.
   * Блок могли выключить после настройки: тогда «к блоку» и «телефон»
   * откатываются на «дальше», а не заводят в тупик.
   */
  const destination = (
    action: string | undefined, target: string | undefined,
    screens: Screen[], current: Screen, lead: Lead
  ): Screen | null => {
    const next = nextOf(screens, current, lead);
    if (action === "goto" && target) return screens.find(s => s.id === target) ?? next;
    if (action === "phone") return screens.find(s => s.kind === "phone") ?? next;
    return next;
  };

  /**
   * Клавиатура под блоком.
   *
   * Если менеджер задал свои кнопки — строим из них: каждая ведёт куда сказано.
   * Не задал — одна кнопка «дальше» с подписью из buttonLabel, как было раньше.
   * Кнопка «к следующему» превращается в переход по id прямо здесь: тогда
   * обработчику всё равно, какой из способов её породил.
   */
  const keyboardFor = (screens: Screen[], current: Screen, fallbackLabel: string, lead: Lead) => {
    const custom = parseButtons(current.buttons);
    if (custom.length === 0) return nextButton(screens, current, fallbackLabel, lead);

    // Кнопки бывают двух видов — с переходом и со ссылкой; Telegraf хочет
    // общий тип на всю клавиатуру, поэтому собираем строки как InlineKeyboardButton
    const rows: InlineKeyboardButton[][] = [];
    for (const b of custom) {
      if (b.action === "url") {
        if (b.target) rows.push([Markup.button.url(b.text, b.target)]);
        continue;
      }
      const to = destination(b.action, b.target, screens, current, lead);
      if (to) rows.push([Markup.button.callback(b.text, `ps:go:${to.id}`)]);
    }
    return rows.length ? Markup.inlineKeyboard(rows) : undefined;
  };

  /** Одна кнопка «дальше». Нет следующего блока — воронка кончилась */
  const nextButton = (screens: Screen[], current: Screen, label: string, lead: Lead) => {
    const next = nextOf(screens, current, lead);
    if (!next || !label.trim()) return undefined;
    return Markup.inlineKeyboard([[Markup.button.callback(label, `ps:go:${next.id}`)]]);
  };

  /**
   * Следующий блок по порядку — из ветки этого человека. Блоки для другой
   * роли, города или запроса пропускаются: см. inBranch
   */
  const nextOf = (screens: Screen[], current: Screen, lead: Lead) =>
    screens.slice(screens.findIndex(s => s.id === current.id) + 1).find(s => inBranch(s, lead, screens)) ?? null;

  /** Первый блок, который человек должен увидеть */
  const firstOf = (screens: Screen[], lead: Lead) => screens.find(s => inBranch(s, lead, screens)) ?? screens[0];

  /**
   * Показ одного блока: кружок, картинка, текст, кнопки.
   *
   * Ошибка кружка или картинки не должна обрывать воронку — человек всё равно
   * должен увидеть текст и кнопку, иначе разговор просто оборвётся на середине.
   */
  async function render(ctx: Context, lead: Lead, screens: Screen[], screen: Screen, peopleIndex?: number) {
    return presaleTransition(ctx, cfg.id, () => renderScreen(ctx, lead, screens, screen, peopleIndex), peopleIndex !== undefined);
  }

  async function renderScreen(ctx: Context, lead: Lead, screens: Screen[], screen: Screen, peopleIndex?: number) {
    // На шаге телефона сразу отмечаем, что человек дошёл до приглашения
    await setStep(lead.id, screen.key, screen.kind === "phone" ? { invitedAt: new Date() } : {});

    if (peopleIndex === undefined && screen.videoNoteId && ctx.chat) {
      try {
        await presaleMessage(sendVideoNote(ctx.telegram, cfg.id, ctx.chat.id, screen.videoNoteId));
      } catch {
        // Кружок не отправился — текст важнее
      }
    }

    const text = screen.text.trim();

    switch (screen.kind) {
      // Варианты ответа — из блока: менеджер правит их в панели. Нажатие
      // варианта и есть «дальше», отдельной кнопки у вопроса нет
      case "role":
        await sendBody(ctx, screen, text, Markup.inlineKeyboard(
          optionsFor(screen).map(o => [Markup.button.callback(o.label, `ps:role:${o.key}`)])
        ));
        return;

      case "city":
        await sendBody(ctx, screen, text, Markup.inlineKeyboard(
          optionsFor(screen).map(o => [Markup.button.callback(o.label, `ps:city:${o.key}`)])
        ));
        return;

      case "request":
        await sendBody(ctx, screen, text, Markup.inlineKeyboard(
          optionsFor(screen).map(o => [Markup.button.callback(o.label, `ps:req:${o.key}`)])
        ));
        return;

      case "people":
        await sendPeople(ctx, lead, screens, screen, text, peopleIndex);
        return;

      case "phone":
        // Клавиатура «поделиться номером» идёт вместе с текстом: отдельным
        // сообщением она выглядела бы как второй, ничем не оправданный экран
        await sendBody(ctx, screen, text || "Оставьте номер — менеджер свяжется с вами.", phoneKeyboard);
        return;

      case "done":
        await sendBody(ctx, screen, text);
        await notifyInvite(lead);
        return;

      default:
        await sendBody(ctx, screen, text, keyboardFor(screens, screen, screen.buttonLabel, lead));
    }
  }

  /** Картинка с текстом или просто текст — с одинаковой клавиатурой */
  async function sendBody(ctx: Context, screen: Screen, text: string, markup?: Keyboard) {
    const photo = photoSource(screen.imageUrl);

    if (photo) {
      try {
        if (text.length <= MAX_CAPTION) {
          await presaleMessage(ctx.replyWithPhoto(photo, { caption: text || undefined, parse_mode: "HTML", ...(markup ?? {}) }));
          return;
        }
        // Длинный текст подписью не влезет — картинка отдельно, текст следом
        await presaleMessage(ctx.replyWithPhoto(photo));
      } catch {
        // Картинка недоступна — блок всё равно должен дойти текстом
      }
    }

    if (!text) {
      // Блок без текста и без картинки оставил бы человека без кнопки «дальше»
      if (markup) await presaleMessage(ctx.reply("…", markup));
      return;
    }
    await say(ctx, text, markup);
  }

  /**
   * Экран «Люди» — самый продающий. Не «у нас много резидентов», а конкретные
   * люди, рядом с которыми человек может оказаться. Карточки идут с фотографиями:
   * лицо читается совсем иначе, чем текст.
   */
  async function sendPeople(ctx: Context, lead: Lead, screens: Screen[], screen: Screen, text: string, page = 0) {
    const people = await loadPeople(cfg.id);
    const button = keyboardFor(screens, screen, screen.buttonLabel, lead);

    if (people.length === 0) {
      await sendBody(ctx, screen, text, button);
      return;
    }

    const card = (p: (typeof people)[number]) => {
      const head = [p.field, p.role].filter(Boolean).join(" · ");
      const lines = [`<b>${esc(p.name)}</b>`];
      if (head) lines.push(esc(head));
      if (p.scale) lines.push(`Масштаб: ${esc(p.scale)}`);
      if (p.competence) lines.push(`Сильная сторона: ${esc(p.competence)}`);
      if (p.useful) lines.push(`Чем полезен: ${esc(p.useful)}`);
      return lines.join("\n");
    };

    const settings = await loadPresaleSettings(cfg.id);
    if (settings.peopleCarousel) {
      const index = Math.max(0, Math.min(page, people.length - 1));
      const person = people[index];
      const arrows: InlineKeyboardButton[] = [];
      if (index > 0) arrows.push(Markup.button.callback("←", `ps:person:${screen.id}:${index - 1}`));
      if (index < people.length - 1) arrows.push(Markup.button.callback("→", `ps:person:${screen.id}:${index + 1}`));
      const rows = [...(arrows.length ? [arrows] : []), ...(button?.reply_markup.inline_keyboard ?? [])];
      await sendBody(ctx, { ...screen, imageUrl: person.photoUrl },
        [text, `<b>${index + 1} / ${people.length}</b>`, card(person)].filter(Boolean).join("\n\n"),
        rows.length ? Markup.inlineKeyboard(rows) : undefined);
      return;
    }

    await sendBody(ctx, screen, text);
    for (const person of people) {
      const photo = photoSource(person.photoUrl);
      if (photo) {
        try {
          await presaleMessage(ctx.replyWithPhoto(photo, { caption: card(person), parse_mode: "HTML" }));
          continue;
        } catch {
          // Ссылка на фото битая — карточка важнее картинки, отдаём текстом
        }
      }
      await say(ctx, card(person));
    }
    await say(
      ctx,
      "С кем из них вам было бы интересно оказаться в одном окружении — решите сами.",
      button
    );
  }

  /** Экран 1. Видеокружок Артура отправляется до этого, централизованно на /start */
  async function start(ctx: Context, lead: Lead, source: string | null) {
    const screens = await loadScreens(cfg.id);
    if (screens.length === 0) {
      // Воронку выключили целиком — молчать нельзя, иначе /start ничего не делает
      await presaleTransition(ctx, cfg.id, async () => { await say(ctx, "Здравствуйте! Менеджер свяжется с вами и расскажет о клубе."); });
      return;
    }
    if (source) await prisma.lead.update({ where: { id: lead.id }, data: { source } });
    const fresh = { ...lead, source: source ?? lead.source };
    await render(ctx, fresh, screens, firstOf(screens, fresh));
  }

  bot.action(/^ps:person:([^:]+):(\d+)$/, async ctx => {
    await ack(ctx);
    const lead = await findOrCreateLead(ctx);
    const screens = await loadScreens(cfg.id);
    const screen = screens.find(s => s.id === ctx.match[1] && s.kind === "people");
    // Старые стрелки не возвращают человека в уже пройденный блок.
    if (!screen || lead.step !== screen.key) return;
    await render(ctx, lead, screens, screen, Number(ctx.match[2]));
  });

  /** Переход к блоку по кнопке «дальше» */
  bot.action(/^ps:go:(.+)$/, async (ctx) => {
    await ack(ctx);
    const lead = await findOrCreateLead(ctx);
    const screens = await loadScreens(cfg.id);
    const screen = screens.find(s => s.id === String(ctx.match[1]));
    // Блок могли удалить или выключить, пока человек думал над кнопкой
    if (!screen) { await restart(ctx, lead, screens); return; }
    await render(ctx, lead, screens, screen);
  });

  /** Ответ на вопрос: пишем в заявку и идём дальше по порядку */
  /**
   * Ответ на вопрос. В заявку пишем подпись варианта, а не его код: варианты
   * теперь настраиваются, и кода у них может не быть — а менеджеру в карточке
   * нужна именно читаемая подпись.
   */
  const answerHandler = (field: "role" | "city") =>
    async (ctx: Context & { match: RegExpExecArray }) => {
      await ack(ctx);
      const key = String(ctx.match[1]);

      const lead = await findOrCreateLead(ctx);
      const screens = await loadScreens(cfg.id);
      const current = screens.find(s => s.kind === field);
      // Блок могли выключить или переписать варианты, пока сообщение висело
      const option = current ? optionsFor(current).find(o => o.key === key) : undefined;
      if (!current || !option) { await restart(ctx, lead, screens); return; }

      await prisma.lead.update({ where: { id: lead.id }, data: { [field]: option.label } });

      // У варианта своё «куда дальше»: так сценарий ветвится по ответу
      // Ветка зависит от только что данного ответа — считаем уже с ним
      const answered = { ...lead, [field]: option.label };
      const next = destination(option.action, option.target, screens, current, answered);
      if (!next) { await finish(ctx, answered, screens); return; }
      await render(ctx, answered, screens, next);
    };

  bot.action(/^ps:role:(.+)$/, answerHandler("role"));
  bot.action(/^ps:city:(.+)$/, answerHandler("city"));

  /** Персональный ответ по выбранному запросу — и только потом инструменты клуба */
  bot.action(/^ps:req:(.+)$/, async (ctx) => {
    await ack(ctx);
    const key = String(ctx.match[1]);

    const lead = await findOrCreateLead(ctx);
    const screens = await loadScreens(cfg.id);
    const current = screens.find(s => s.kind === "request");
    const option = current ? optionsFor(current).find(o => o.key === key) : undefined;
    if (!current || !option) { await restart(ctx, lead, screens); return; }

    const request = option.label;
    await prisma.lead.update({ where: { id: lead.id }, data: { request } });

    const answer = (option.answer ?? "").trim();
    // Куда ведёт этот вариант — своё назначение у каждого, так сценарий ветвится
    const answered = { ...lead, request };
    const next = destination(option.action, option.target, screens, current, answered);

    if (answer) {
      // После текста ответа — кнопка «дальше» с подписью блока, но ведущая
      // туда, куда указано у варианта, а не просто к следующему по порядку
      const label = current.buttonLabel || "Дальше →";
      const button = next ? Markup.inlineKeyboard([[Markup.button.callback(label, `ps:go:${next.id}`)]]) : undefined;
      await presaleTransition(ctx, cfg.id, async () => { await say(ctx, answer, button); });
      return;
    }
    // Ответ не заполнили — незачем показывать пустое сообщение, ведём дальше сами
    if (next) await render(ctx, answered, screens, next);
    else await finish(ctx, answered, screens);
  });

  /**
   * Кнопка из старого сообщения: сценарий с тех пор перебрали, и такого шага
   * больше нет. Молча ничего не делать нельзя — человек решит, что бот сломался.
   */
  bot.action(/^ps:/, async (ctx) => {
    await ack(ctx);
    const lead = await findOrCreateLead(ctx);
    const screens = await loadScreens(cfg.id);
    await restart(ctx, lead, screens);
  });

  async function restart(ctx: Context, lead: Lead, screens: Screen[]) {
    if (screens.length === 0) return;
    await presaleTransition(ctx, cfg.id, async () => {
      await say(ctx, "Этот шаг изменился — показываю знакомство с клубом заново.");
      await renderScreen(ctx, lead, screens, firstOf(screens, lead));
    });
  }

  /**
   * Воронка кончилась, а телефона нет: экраны «телефон» и «готово» могли удалить
   * из сценария. Заявку всё равно доводим до менеджера — ради неё всё и затевалось.
   */
  async function finish(ctx: Context, lead: Lead, screens: Screen[]) {
    const phone = screens.find(s => s.kind === "phone");
    if (phone) { await render(ctx, lead, screens, phone); return; }
    await setStep(lead.id, "done", { invitedAt: lead.invitedAt ?? new Date() });
    await notifyInvite(lead);
  }

  /**
   * Телефон пришёл кнопкой «поделиться контактом» — это конец воронки.
   * Отвечает `true`, если человек шёл именно знакомством: тогда прайс ему сейчас
   * показывать нечего, дальше с ним говорит менеджер.
   */
  async function handlePhone(ctx: Context, lead: Lead): Promise<boolean> {
    const screens = await loadScreens(cfg.id);
    const current = screens.find(s => s.key === lead.step);
    if (!current || current.kind !== "phone") return false;

    const next = nextOf(screens, current, lead);
    if (next && next.kind === "done") {
      await render(ctx, lead, screens, next);
      return true;
    }
    await setStep(lead.id, "done");
    await notifyInvite(lead);
    return true;
  }

  /**
   * Лид менеджеру со всем, что собрала воронка. Менеджер начинает разговор
   * не вслепую: он видит роль, город и запрос ещё до первого сообщения.
   */
  async function notifyInvite(lead: Lead) {
    const fresh = await prisma.lead.findUnique({ where: { id: lead.id } });
    const l = fresh ?? lead;
    const parts = [
      `🎟 <b>Запрос приглашения</b>`,
      ``,
      `👤 <b>${esc(leadName(l))}</b>${l.username ? ` @${esc(l.username)}` : ""}`,
    ];
    if (l.phone) parts.push(`📱 <code>${esc(l.phone)}</code>`);
    if (l.role) parts.push(`Роль: ${esc(labelOf(ROLES, l.role))}`);
    if (l.city) parts.push(`Город: ${esc(labelOf(CITIES, l.city))}`);
    if (l.request) parts.push(`Запрос: <b>${esc(labelOf(REQUESTS, l.request))}</b>`);
    if (l.source) parts.push(`Источник: <code>${esc(l.source)}</code>`);
    parts.push(``, `Принять можно кнопкой ниже или в панели, раздел «Продажи».`);
    await notifyManager(parts.join("\n"), undefined, leadDecisionKeyboard(l.id));
  }

  return { start, notifyInvite, handlePhone };
}
