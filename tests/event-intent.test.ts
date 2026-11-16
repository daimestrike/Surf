import test from "node:test";
import assert from "node:assert/strict";
import { classifyEventIntent, intentByRules, shouldRegister } from "../src/lib/event-intent";

const ASK = "Записать вас на «СЕССИЯ» — 27 ноября, 09:30?";

test("правила: записываем только по явной просьбе или «да» на вопрос бота", () => {
  assert.ok(shouldRegister(intentByRules("Запиши меня на сессию")));
  assert.ok(shouldRegister(intentByRules("хочу пойти на ужин")));
  assert.ok(shouldRegister(intentByRules("Да", ASK)));
  assert.ok(shouldRegister(intentByRules("да, конечно", ASK)));
  assert.ok(shouldRegister(intentByRules("На сессию", "Записать вас на «СЕССИЮ» или открыть статью?")));
  assert.ok(shouldRegister(intentByRules("буду на сессии 27го")));
  assert.ok(!shouldRegister(intentByRules("На сессию")), "без вопроса бота — не просьба");
  assert.ok(!shouldRegister(intentByRules("сессия")));
  assert.ok(!shouldRegister(intentByRules("у меня сессия в универе, не до этого")));
  assert.ok(!shouldRegister(intentByRules("Да")), "«да» без вопроса бота — не просьба");
  assert.equal(intentByRules("я не приду на сессию").intent, "cancel");
  assert.equal(intentByRules("отмените запись").intent, "cancel");
});

test("классификатор: решает вероятность «записаться»; сбой — запасные правила", async () => {
  process.env.TIMEWEB_AI_API_KEY = "test-key";
  const original = globalThis.fetch;
  const sent: Array<{ state: string }> = [];
  let answer: unknown = null;
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)));
    return answer === "down" ? new Response("down", { status: 503 }) : new Response(JSON.stringify({ answers: { intent: answer } }), { status: 200 });
  }) as typeof fetch;
  try {
    answer = { choice: "register", probabilities: { register: 0.86, info: 0.1 } };
    assert.ok(shouldRegister(await classifyEventIntent("на сессию", ASK, "СЕССИЯ")));
    assert.match(sent[0].state, /мероприятие с названием «СЕССИЯ»/);
    assert.match(sent[0].state, /Прошлая реплика бота клуба: Записать вас/);

    answer = { choice: "register", probabilities: { register: 0.45, info: 0.4 } };
    assert.ok(!shouldRegister(await classifyEventIntent("сессия", "", "СЕССИЯ")), "сомневается — спрашиваем");

    answer = { choice: "general", probabilities: { register: 0.05, general: 0.9 } };
    assert.equal((await classifyEventIntent("завтра стратегическая сессия с командой", "", "СЕССИЯ")).intent, "general");

    answer = "down";
    const v = await classifyEventIntent("Запишите меня", "", "СЕССИЯ");
    assert.equal(v.via, "rules");
    assert.ok(shouldRegister(v));
  } finally {
    globalThis.fetch = original;
  }
});
