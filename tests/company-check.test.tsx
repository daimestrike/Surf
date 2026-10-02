import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { CompanyCheckPanel } from "../src/components/admin/company-check";
import { normalizeCompanyCheck, parseCompanyCheck } from "../src/lib/company-check";

const individual = {
  source: "checko", checkedAt: "2026-10-01T10:00:00Z", inn: "123456789012",
  found: true, type: "INDIVIDUAL", name: "ИП Иванов Иван", status: "ACTIVE",
};

test("Подробнее у старой выписки ИП: лицензии без activities и сводки без items не ломают карточку", () => {
  const check = parseCompanyCheck(JSON.stringify({
    ...individual,
    head: { name: "Иванов Иван" },
    licenses: [{ number: "Л-123" }],
    enforcements: { count: 2, rest: 1500 },
    legalCases: { count: 3, asDefendant: 1 },
    address: "Москва",
  }));
  assert.ok(check);
  assert.equal(check.enforcements.count, 2);
  assert.equal(check.legalCases.asDefendant, 1);
  assert.deepEqual(check.licenses[0].activities, []);
  assert.deepEqual(check.enforcements.items, []);
  assert.deepEqual(check.legalCases.items, []);
  // details содержит всё содержимое уже при рендере; раскрытие выполняет браузер.
  const html = renderToStaticMarkup(<CompanyCheckPanel target={{ userId: "resident" }}
    inn={check.inn} initial={check} checkedAt={check.checkedAt} />);
  assert.match(html, /<details/);
  assert.match(html, /Подробнее/);
  assert.match(html, /Л-123/);
  assert.match(html, /Москва/);
  assert.doesNotMatch(html, /Чистая прибыль/);
});

test("Повреждённые необязательные поля из реестра не вызывают ошибку React в подробностях", () => {
  const check = normalizeCompanyCheck({
    ...individual, fullName: { value: "ФИО" }, address: { city: "Москва" },
    managers: null, founders: {}, okveds: null,
    licenses: [{ number: "Л-456", activities: null }],
    phones: {}, emails: null, taxModes: null, notes: null,
    enforcements: null, legalCases: { items: null },
  });
  assert.ok(check);
  assert.equal(check.address, undefined);
  assert.equal(check.fullName, undefined);
  assert.doesNotThrow(() => renderToStaticMarkup(<CompanyCheckPanel target={{ leadId: "lead" }}
    inn={check.inn} initial={check} checkedAt={check.checkedAt} />));
});

test("Полная выписка ООО сохраняет риски, финансы и содержимое подробностей", () => {
  const check = normalizeCompanyCheck({
    ...individual, type: "LEGAL", inn: "1234567890", name: "ООО Тест",
    finance: { year: 2025, revenue: 2000000 },
    netProfit: -5000,
    flags: [{ level: "bad", text: "Статус требует проверки" }],
    risk: { bankruptcy: true },
    licenses: [{ number: "Л-789", activities: ["Перевозки"] }],
    enforcements: { count: 1, rest: 1000, items: [{ date: "2025-01-01", subject: "Долг", sum: 1000 }] },
    legalCases: { count: 1, asDefendant: 1, items: [{ number: "А-1", role: "ответчик", date: "2025-01-02" }] },
  });
  assert.ok(check);
  assert.equal(check.finance?.revenue, 2000000);
  assert.equal(check.risk.bankruptcy, true);
  const html = renderToStaticMarkup(<CompanyCheckPanel target={{ userId: "resident" }}
    inn={check.inn} initial={check} checkedAt={check.checkedAt} />);
  for (const value of ["Чистая прибыль", "Статус требует проверки", "Перевозки", "Долг", "А-1"]) {
    assert.ok(html.includes(value), value);
  }
});

test("Некорректный JSON и посторонние ответы не считаются выпиской", () => {
  for (const raw of [null, "", "{", "null", "[]", "{}", '{"error":"Недоступно"}']) {
    assert.equal(parseCompanyCheck(raw), null);
  }
  assert.equal(normalizeCompanyCheck({ ...individual, found: "yes" }), null);
  const check = normalizeCompanyCheck({ ...individual, found: false });
  assert.ok(check);
  assert.match(renderToStaticMarkup(<CompanyCheckPanel target={{ userId: "resident" }}
    inn={check.inn} initial={check} checkedAt={check.checkedAt} />), /не найден/);
});
