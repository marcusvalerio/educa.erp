// Máscara de valores em dinheiro no padrão brasileiro: ponto separa o
// milhar e vírgula separa os centavos (R$ 2.797,90). Quem digita "2797,9"
// vê "2.797,9"; o formulário recebe "2797.9" (ponto decimal, como a API espera).

/** Texto digitado → { display: o que aparece no campo, value: número para a API ("" se vazio) }. */
export function maskMoneyInput(raw: string, decimals = 2): { display: string; value: string } {
  const cleaned = raw.replace(/[^\d,]/g, "");
  const commaAt = cleaned.indexOf(",");
  const hasComma = commaAt >= 0 && decimals > 0;
  const intDigits = (hasComma ? cleaned.slice(0, commaAt) : cleaned).replace(/,/g, "");
  const decDigits = hasComma ? cleaned.slice(commaAt + 1).replace(/,/g, "").slice(0, decimals) : "";
  if (!intDigits && !hasComma) return { display: "", value: "" };
  const intNorm = intDigits.replace(/^0+(?=\d)/, "") || "0";
  const grouped = intNorm.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const display = hasComma ? `${grouped},${decDigits}` : grouped;
  const value = decDigits ? `${intNorm}.${decDigits}` : intNorm;
  return { display, value };
}

/** Valor guardado (1752.5, "1752.5") → texto do campo ("1.752,50"). */
export function formatMoneyValue(value: unknown, decimals = 2): string {
  if (value === null || value === undefined || value === "") return "";
  const n = typeof value === "number" ? value : Number(String(value).replace(",", "."));
  if (!Number.isFinite(n)) return "";
  return n.toLocaleString("pt-BR", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** Símbolo da moeda (R$, US$, €...) para o prefixo do campo. */
export function currencySymbol(code = "BRL"): string {
  try {
    const part = new Intl.NumberFormat("pt-BR", { style: "currency", currency: code.toUpperCase() })
      .formatToParts(0)
      .find((p) => p.type === "currency");
    return part?.value ?? code;
  } catch {
    return code;
  }
}

/** Posição do cursor no texto formatado: logo depois do n-ésimo dígito/vírgula (pontos de milhar não contam). */
export function caretAfterSignificant(display: string, count: number): number {
  if (count <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < display.length; i++) {
    if (/[\d,]/.test(display[i])) seen++;
    if (seen === count) return i + 1;
  }
  return display.length;
}

/** Quantos dígitos/vírgulas há antes do cursor no texto digitado. */
export function significantBefore(raw: string, caret: number): number {
  return (raw.slice(0, caret).match(/[\d,]/g) ?? []).length;
}
