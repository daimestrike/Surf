import test from "node:test";
import assert from "node:assert/strict";
import { queryTerms, keywordMatch } from "../src/lib/resident-search";

const p = (o: Partial<{ name: string; bizField: string; bizDescription: string; about: string; interest: string }>) =>
  ({ name: "Иван", bizField: "", bizDescription: "", about: "", interest: "", ...o });

test("«ИИ» находит нейросети, искусственный интеллект и AI", () => {
  const t = queryTerms("ИИ");
  assert.ok(keywordMatch(p({ bizField: "Внедрение нейросетей в бизнес" }), t));
  assert.ok(keywordMatch(p({ about: "Занимаюсь искусственным интеллектом" }), t));
  assert.ok(keywordMatch(p({ bizDescription: "AI-ассистенты для отделов продаж" }), t));
  assert.ok(keywordMatch(p({ bizDescription: "Делаем ИИ для ритейла" }), t));
});

test("короткое слово не цепляется внутри других слов", () => {
  const t = queryTerms("ИИ");
  assert.equal(keywordMatch(p({ bizField: "Производство линий упаковки, комиссии" }), t), null);
});

test("падежи: «логистикой» находит «Логистика»", () => {
  const m = keywordMatch(p({ bizField: "Логистика и грузоперевозки" }), queryTerms("кто занимается логистикой"));
  assert.ok(m);
  assert.match(m!.why, /Сфера: Логистика/);
});

test("обратная связь: «нейросети» находит анкету с «ИИ»", () => {
  assert.ok(keywordMatch(p({ bizField: "ИИ-решения" }), queryTerms("нейросети")));
});

test("несвязанная анкета не находится", () => {
  assert.equal(keywordMatch(p({ bizField: "Кофейня", about: "Варим кофе" }), queryTerms("юрист по налогам")), null);
});
