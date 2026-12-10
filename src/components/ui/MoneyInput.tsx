"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { fieldBase } from "@/components/ui/Input";
import { currencySymbol, formatMoneyValue, maskMoneyInput } from "@/lib/money-input";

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
  const [display, setDisplay] = useState(() => formatMoneyValue(value));
  const lastSent = useRef<string>(value === null || value === undefined ? "" : String(value));

  // Valor trocado por fora (edição carregada, item recalculado): reflete no campo.
  useEffect(() => {
    const incoming = value === null || value === undefined ? "" : String(value);
    if (Number(incoming || NaN) !== Number(lastSent.current || NaN) && !(incoming === "" && lastSent.current === "")) {
      lastSent.current = incoming;
      setDisplay(formatMoneyValue(value));
    }
  }, [value]);

  return (
    <div className={cn("relative", className)}>
      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-sm text-muted-foreground">
        {currencySymbol(currency)}
      </span>
      <input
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
        onChange={(e) => {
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
