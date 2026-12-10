"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { fieldBase } from "@/components/ui/Input";
import { caretAfterSignificant, currencySymbol, formatMoneyValue, maskMoneyInput, significantBefore } from "@/lib/money-input";

// Zero ainda não digitado aparece vazio (placeholder 0,00): quem clica já digita o valor.
const shown = (v: unknown) => (v === 0 || v === "0" ? "" : formatMoneyValue(v));

type MoneyInputProps = {
  value: unknown;
  /** Recebe o número com ponto decimal ("2797.9"), ou "" quando o campo fica vazio. */
  onValueChange: (value: string) => void;
  currency?: string;
  readOnly?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  placeholder?: string;
  className?: string;
  id?: string;
  "aria-label"?: string;
};

// Campo de dinheiro: R$ na frente, milhar com ponto e centavos com vírgula
// enquanto a pessoa digita. Ao sair do campo, completa os centavos (2.797,90).
export function MoneyInput({ value, onValueChange, currency = "BRL", readOnly, disabled, invalid, placeholder = "0,00", className, id, ...aria }: MoneyInputProps) {
  const [display, setDisplay] = useState(() => shown(value));
  const inputRef = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);

  // Depois de reformatar (ex.: entrou o ponto do milhar), o cursor fica logo após o que foi digitado.
  useLayoutEffect(() => {
    if (caret.current === null || !inputRef.current) return;
    const pos = caretAfterSignificant(display, caret.current);
    inputRef.current.setSelectionRange(pos, pos);
    caret.current = null;
  }, [display]);
  const lastSent = useRef<string>(value === null || value === undefined ? "" : String(value));

  // Valor trocado por fora (edição carregada, item recalculado): reflete no campo.
  useEffect(() => {
    const incoming = value === null || value === undefined ? "" : String(value);
    if (Number(incoming || NaN) !== Number(lastSent.current || NaN) && !(incoming === "" && lastSent.current === "")) {
      lastSent.current = incoming;
      setDisplay(shown(value));
    }
  }, [value]);

  return (
    <div className={cn("relative", className)}>
      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-sm text-muted-foreground">
        {currencySymbol(currency)}
      </span>
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        aria-invalid={invalid || undefined}
        aria-label={aria["aria-label"]}
        readOnly={readOnly}
        disabled={disabled}
        placeholder={placeholder}
        value={display}
        className={cn(fieldBase, "h-8 pl-9 pr-2.5 text-right tabular-nums")}
        onFocus={(e) => {
          if (!readOnly) e.currentTarget.select();
        }}
        onChange={(e) => {
          caret.current = significantBefore(e.target.value, e.target.selectionStart ?? e.target.value.length);
          const { display: d, value: v } = maskMoneyInput(e.target.value);
          setDisplay(d);
          lastSent.current = v;
          onValueChange(v);
        }}
        onBlur={() => {
          if (lastSent.current !== "") setDisplay(formatMoneyValue(lastSent.current));
        }}
      />
    </div>
  );
}
