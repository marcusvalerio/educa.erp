import { getFiscalNcm, updateFiscalNcm, deleteFiscalNcm } from "@/lib/api/fiscal-handlers";

export const GET = getFiscalNcm;
export const PATCH = updateFiscalNcm;
export const DELETE = deleteFiscalNcm;
