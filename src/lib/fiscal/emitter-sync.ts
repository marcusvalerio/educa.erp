// Dados da empresa → emitente da NF-e (fiscal_establishments).
// Só leva o que mudou em "Dados da empresa" nesta gravação, para não
// desfazer ajustes feitos direto em Fiscal › Configuração NF-e.

type Company = { name?: string | null; legal_name?: string | null; document?: string | null; address?: string | null; city?: string | null; state?: string | null; zip_code?: string | null };

const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const clean = (v: unknown) => String(v ?? "").trim();

/** "R. Azhauri Mascarenhas, 355 - Campo Grande, Rio de Janeiro - RJ" → rua, número, bairro. */
export function splitAddress(raw: string): { address: string; addressNumber?: string; neighborhood?: string } {
  const text = raw.trim();
  const m = /^([^,]+),\s*(\d+[\w/-]*|s\/?n)\s*(?:[-–]\s*([^,]+))?/i.exec(text);
  if (!m) return { address: text };
  return { address: m[1].trim(), addressNumber: m[2].trim(), neighborhood: m[3]?.trim() || undefined };
}

/** Campos do emitente a atualizar, a partir do antes/depois da empresa. Vazio = nada a fazer. */
export function emitterPatchFromCompany(before: Company, after: Company): Record<string, string> {
  const patch: Record<string, string> = {};
  const changed = (k: keyof Company) => clean(before[k]) !== clean(after[k]);
  if (changed("legal_name") || changed("name")) {
    const name = clean(after.legal_name) || clean(after.name);
    if (name) patch.name = name;
  }
  if (changed("document") && digits(after.document).length === 14) patch.cnpj = digits(after.document);
  if (changed("address") && clean(after.address)) {
    const a = splitAddress(clean(after.address));
    patch.address = a.address;
    if (a.addressNumber) patch.address_number = a.addressNumber;
    if (a.neighborhood) patch.neighborhood = a.neighborhood;
  }
  if (changed("city") && clean(after.city)) patch.city = clean(after.city);
  if (changed("state") && clean(after.state).length === 2) patch.state = clean(after.state).toUpperCase();
  if (changed("zip_code") && digits(after.zip_code).length === 8) patch.zip_code = digits(after.zip_code);
  return patch;
}
