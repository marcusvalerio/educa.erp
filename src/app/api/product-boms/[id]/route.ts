import { getBom, updateBom, deleteBom } from "@/lib/api/production-handlers";

export const GET = getBom;
export const PATCH = updateBom;
export const DELETE = deleteBom;
