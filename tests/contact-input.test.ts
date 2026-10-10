import test from "node:test";
import assert from "node:assert/strict";
import { parseContact } from "../src/lib/user-input";

/** Единое поле «Телефон или ник» при быстром добавлении резидента */

test("пусто — контакта нет", () => {
  assert.deepEqual(parseContact("  "), { kind: "none" });
});

test("телефон в любом виде", () => {
  for (const s of ["+7 900 123-45-67", "8 (900) 1234567", "79001234567", "9001234567"]) {
    assert.equal(parseContact(s).kind, "phone", s);
  }
});

test("ник — с собачкой, без неё и ссылкой t.me", () => {
  assert.deepEqual(parseContact("@ivan_petrov"), { kind: "username", value: "ivan_petrov" });
  assert.deepEqual(parseContact("ivan_petrov"), { kind: "username", value: "ivan_petrov" });
  assert.deepEqual(parseContact("https://t.me/ivan_petrov"), { kind: "username", value: "ivan_petrov" });
  assert.deepEqual(parseContact("t.me/@ivan_petrov/"), { kind: "username", value: "ivan_petrov" });
});

test("непонятное не угадываем", () => {
  assert.equal(parseContact("12345").kind, "unknown");
  assert.equal(parseContact("Иван Петров").kind, "unknown");
  assert.equal(parseContact("@abc").kind, "unknown");
});
