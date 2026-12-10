import { test } from "node:test";
import assert from "node:assert/strict";
import { formatMoneyValue, maskMoneyInput, currencySymbol, caretAfterSignificant, significantBefore } from "../src/lib/money-input";

test("milhar com ponto e centavos com vírgula enquanto digita", () => {
  assert.deepEqual(maskMoneyInput("2797,9"), { display: "2.797,9", value: "2797.9" });
  assert.deepEqual(maskMoneyInput("1752"), { display: "1.752", value: "1752" });
  assert.deepEqual(maskMoneyInput("1.234.567,891"), { display: "1.234.567,89", value: "1234567.89" });
  assert.deepEqual(maskMoneyInput("R$ 0,5"), { display: "0,5", value: "0.5" });
  assert.deepEqual(maskMoneyInput(",5"), { display: "0,5", value: "0.5" });
  assert.deepEqual(maskMoneyInput("007"), { display: "7", value: "7" });
  assert.deepEqual(maskMoneyInput(""), { display: "", value: "" });
  assert.deepEqual(maskMoneyInput("abc"), { display: "", value: "" });
});

test("valor salvo aparece formatado", () => {
  assert.equal(formatMoneyValue(1752.5), "1.752,50");
  assert.equal(formatMoneyValue("2797.9"), "2.797,90");
  assert.equal(formatMoneyValue(""), "");
  assert.equal(formatMoneyValue(null), "");
});

test("símbolo da moeda", () => {
  assert.equal(currencySymbol("BRL"), "R$");
  assert.equal(currencySymbol("USD"), "US$");
  assert.equal(currencySymbol("XYZ1"), "XYZ1");
});

test("cursor acompanha a formatação", () => {
  // digitou "2797" → vira "2.797"; o cursor continua no fim
  assert.equal(caretAfterSignificant("2.797", significantBefore("2797", 4)), 5);
  // cursor depois do "2" em "21.797" (inseriu 1 no meio)
  assert.equal(caretAfterSignificant("21.797", significantBefore("21797", 2)), 2);
  assert.equal(caretAfterSignificant("1.234,5", 0), 0);
});
