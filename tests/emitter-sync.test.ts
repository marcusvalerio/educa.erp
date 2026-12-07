import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { emitterPatchFromCompany, splitAddress } from "@/lib/fiscal/emitter-sync";

describe("emitente da NF-e acompanha Dados da empresa", () => {
  test("separa rua, número e bairro", () => {
    assert.deepEqual(splitAddress("R. Azhauri Mascarenhas, 355 - Campo Grande, Rio de Janeiro - RJ"), { address: "R. Azhauri Mascarenhas", addressNumber: "355", neighborhood: "Campo Grande" });
    assert.deepEqual(splitAddress("Avenida Brasil"), { address: "Avenida Brasil" });
  });

  test("leva só o que mudou", () => {
    const before = { name: "Eletromil", legal_name: "Eletromil Ltda", document: "12987654000133", address: "Av. Brasil, 15000 - Penha", city: "Rio de Janeiro", state: "RJ", zip_code: "21012-351" };
    const after = { ...before, name: "Fest", legal_name: "Fest Motores Elétricos", address: "R. Azhauri Mascarenhas, 355 - Campo Grande, Rio de Janeiro - RJ", zip_code: "23078-520" };
    assert.deepEqual(emitterPatchFromCompany(before, after), { name: "Fest Motores Elétricos", address: "R. Azhauri Mascarenhas", address_number: "355", neighborhood: "Campo Grande", zip_code: "23078520" });
    assert.deepEqual(emitterPatchFromCompany(before, { ...before }), {});
  });

  test("ignora CNPJ, UF e CEP inválidos", () => {
    const before = { document: "12987654000133", state: "RJ", zip_code: "21012351" };
    assert.deepEqual(emitterPatchFromCompany(before, { document: "123", state: "Rio", zip_code: "1" }), {});
  });
});
