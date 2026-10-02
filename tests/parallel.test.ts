import test from 'node:test';
import assert from 'node:assert/strict';
import { findBusinessSources, publicWebUrl } from '../src/lib/parallel';

test('Ссылки из поиска допускают только публичные HTTP(S) страницы', () => {
  for (const url of ['javascript:alert(1)', 'http://localhost', 'http://127.0.0.1', 'http://10.0.0.1', 'http://foo.local', 'https://user:pass@example.ru']) {
    assert.equal(publicWebUrl(url), null);
  }
  assert.equal(publicWebUrl('https://пример.рф/about'), 'https://xn--e1afmkfd.xn--p1ai/about');
});

test('При известном сайте чужие компании не отправляются в Extract; ошибка страницы не скрывает успешную', async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.PARALLEL_API_KEY;
  process.env.PARALLEL_API_KEY = 'test-only';
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), body: JSON.parse(String(options?.body)) });
    return Response.json(String(url).endsWith('/search') ? {
      session_id: 'session_test', results: [
        { url: 'https://other-company.ru', title: 'Одноимённая компания' },
        { url: 'https://example.ru/about', title: 'Нужная компания' },
        { url: 'https://example.ru.evil.example', title: 'Чужой домен' },
      ],
    } : {
      results: [
        { url: 'https://example.ru', title: 'Компания', excerpts: ['Описание бизнеса на русском языке. '.repeat(10)] },
        { url: 'https://example.ru/login', title: 'Вход', excerpts: ['Войдите'] },
        { url: 'javascript:alert(1)', excerpts: ['Описание'.repeat(100)] },
      ], errors: [{ url: 'https://example.ru/about', http_status_code: 403 }],
    });
  };
  try {
    const result = await findBusinessSources({ name: 'Компания', website: 'https://example.ru' });
    assert.deepEqual(calls[1].body.urls, ['https://example.ru/', 'https://example.ru/about']);
    assert.equal(calls[1].body.session_id, 'session_test');
    assert.equal(result.sources.length, 1);
    assert.equal(result.warnings.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.PARALLEL_API_KEY;
    else process.env.PARALLEL_API_KEY = originalKey;
  }
});
