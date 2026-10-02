import test from "node:test";
import assert from "node:assert/strict";
import { hostMatches, pageSignals, runCase, requestParallel } from "../scripts/parallel-ru-check.mjs";

test("Одноимённый домен и ИНН внутри другого числа не подтверждают компанию", () => {
  assert.equal(hostMatches("https://kontur.ru.evil.example", "kontur.ru"), false);
  assert.equal(hostMatches("https://evilkontur.ru", "kontur.ru"), false);
  assert.equal(hostMatches("https://www.kontur.ru/about", "kontur.ru"), true);
  const signals = pageSignals({ url: "https://example.ru", excerpts: ["ИНН 0123456789012"] }, { inn: "1234567890" });
  assert.equal(signals.innMentioned, false);
});

test("Search → Extract сохраняет сессию, ошибки страниц и русскоязычные источники", async () => {
  const calls = [];
  const fetcher = async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url, body });
    const data = url.endsWith("/search")
      ? { session_id: "session_test", results: [{ url: "https://example.ru/about", title: "Компания", excerpts: ["Описание"] }] }
      : { results: [{ url: "https://example.ru", excerpts: ["Русское описание продуктов и услуг. ".repeat(8)] }], errors: [{ url: "https://example.ru/about", error_type: "fetch_error" }] };
    return Response.json(data);
  };
  const result = await runCase({ name: "Компания", website: "https://example.ru", expectedDomain: "example.ru" }, "test-key", fetcher);
  assert.equal(calls[1].body.session_id, "session_test");
  assert.deepEqual(calls[1].body.urls, ["https://example.ru", "https://example.ru/about"]);
  assert.equal(result.observations.officialSiteFound, true);
  assert.equal(result.observations.officialRussianTextExtracted, true);
  assert.equal(result.observations.extractionErrors.length, 1);
  assert.equal(result.observations.identityReviewRequired, true);
});

test("Ошибка API не выводит тело ответа с потенциальными секретами", async () => {
  await assert.rejects(requestParallel("search", {}, "test-key", async () => new Response("secret", { status: 401 })), { message: "Parallel search: HTTP 401" });
});
