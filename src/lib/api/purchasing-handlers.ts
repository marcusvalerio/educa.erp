import "server-only";

import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getAuthContext, hasPermission } from "@/lib/auth/context";
import { ApiError, forbiddenError, notFoundError, unauthorizedError, validationError, translatePostgresError } from "@/lib/database/errors";
import { jsonError } from "./response";
import { writeAuditLog } from "@/lib/database/table";
import {
  createPurchaseRequestSchema,
  approvePurchaseRequestSchema,
  rejectPurchaseRequestSchema,
  createPurchaseQuoteSchema,
  addQuoteSupplierResponseSchema,
  createPurchaseOrderSchema,
  createPurchaseReceiptSchema,
  updatePurchaseReceiptItemSchema,
  rejectPurchaseReceiptSchema,
} from "@/lib/validations/purchasing";
import { idempotencyActionSchema } from "@/lib/validations/inventory";

// Handlers do domínio de Compras/Suprimentos (supabase/migrations/
// 0014-0018). Mesma arquitetura de src/lib/api/inventory-handlers.ts:
// leitura via cliente admin (depois de checar permissão na API),
// escrita SEMPRE via função RPC chamada com o cliente de sessão do
// usuário (createClient(), cookies reais) — as funções fn_* fazem sua
// própria checagem de has_permission() via auth.uid(), que só resolve
// com uma sessão real. Nenhuma tabela de Compras tem policy de escrita
// para authenticated — só SELECT (RLS) + as funções (ver comentário
// equivalente em inventory-handlers.ts).
//
// Compras não tem estoque próprio: nenhuma linha deste arquivo toca em
// stock_balances/stock_movements — isso só acontece dentro de
// fn_confirm_purchase_receipt (0018), chamada aqui como qualquer outra
// RPC, sem lógica de estoque duplicada nesta camada.

type Access = { companyId: string };

async function requirePurchasingAccess(permissionCode: string): Promise<Access> {
  const ctx = await getAuthContext();
  if (!ctx) throw unauthorizedError();
  const allowed = await hasPermission(ctx.companyId, permissionCode);
  if (!allowed) throw forbiddenError(permissionCode);
  return { companyId: ctx.companyId };
}

function firstIssueMessage(error: { issues: { message: string }[] }) {
  return error.issues[0]?.message ?? "Dados inválidos.";
}

async function parseBody<T>(request: NextRequest, schema: { safeParse: (v: unknown) => { success: boolean; data?: T; error?: { issues: { message: string }[] } } }): Promise<T> {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") throw validationError("Corpo da requisição inválido.");
  const parsed = schema.safeParse(body);
  if (!parsed.success || !parsed.data) throw validationError(firstIssueMessage(parsed.error!));
  return parsed.data;
}

function rpcError(error: { message?: string; code?: string }): ApiError {
  const message = (error.message ?? "").toLowerCase();
  if (message.includes("permissão negada")) return new ApiError("FORBIDDEN", error.message ?? "", 403);
  if (message.includes("excede") || message.includes("saldo")) return new ApiError("EXCEEDS_PENDING", error.message ?? "", 409);
  if (message.includes("não encontrad")) return new ApiError("NOT_FOUND", error.message ?? "", 404);
  if (message.includes("só é possível") || message.includes("não pode mais") || message.includes("já encerrada")) {
    return new ApiError("INVALID_STATUS_TRANSITION", error.message ?? "", 409);
  }
  return translatePostgresError(error);
}

type RouteContext = { params: Promise<{ id: string }> };

// ------------------------------------------------------- purchase-requests
async function fetchRequestWithItems(companyId: string, id: string) {
  const admin = createAdminClient();
  const { data: header, error } = await admin.from("purchase_requests").select("*").eq("company_id", companyId).eq("id", id).maybeSingle();
  if (error) throw translatePostgresError(error);
  if (!header) return null;
  const { data: items, error: itemsError } = await admin.from("purchase_request_items").select("*").eq("request_id", id);
  if (itemsError) throw translatePostgresError(itemsError);
  return { ...header, items: items ?? [] };
}

export async function listPurchaseRequests(request: NextRequest) {
  try {
    const { companyId } = await requirePurchasingAccess("purchase_requests.view");
    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status");
    let query = createAdminClient().from("purchase_requests").select("*").eq("company_id", companyId);
    if (status) query = query.eq("status", status);
    const { data, error } = await query.order("created_at", { ascending: false });
    if (error) throw translatePostgresError(error);
    return NextResponse.json({ success: true, data: data ?? [] });
  } catch (error) {
    return jsonError(error);
  }
}

export async function getPurchaseRequest(_request: NextRequest, context: RouteContext) {
  try {
    const { companyId } = await requirePurchasingAccess("purchase_requests.view");
    const { id } = await context.params;
    const data = await fetchRequestWithItems(companyId, id);
    if (!data) throw notFoundError("Solicitação de compra");
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return jsonError(error);
  }
}

export async function createPurchaseRequest(request: NextRequest) {
  try {
    await requirePurchasingAccess("purchase_requests.create");
    const body = await parseBody(request, createPurchaseRequestSchema);
    const ctx = await getAuthContext();
    if (!ctx) throw unauthorizedError();

    const supabase = await createClient();
    const { data, error } = await supabase.rpc("fn_create_purchase_request", {
      p_company_id: ctx.companyId,
      p_department: body.department ?? null,
      p_priority: body.priority,
      p_justification: body.justification ?? null,
      p_needed_by: body.neededBy ?? null,
      p_items: body.items.map((item) => ({
        product_id: item.productId ?? null,
        description: item.description,
        unit: item.unit ?? null,
        quantity: item.quantity,
        notes: item.notes ?? null,
      })),
      p_notes: body.notes ?? null,
    });
    if (error) throw rpcError(error);
    return NextResponse.json({ success: true, data }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}

async function requestAction(rpcName: string, permission: string, request: NextRequest, context: RouteContext, extraArgs?: Record<string, unknown>) {
  try {
    await requirePurchasingAccess(permission);
    const { id } = await context.params;
    const supabase = await createClient();
    const { data, error } = await supabase.rpc(rpcName, { p_request_id: id, ...(extraArgs ?? {}) });
    if (error) throw rpcError(error);
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return jsonError(error);
  }
}

export const submitPurchaseRequest = (request: NextRequest, context: RouteContext) =>
  requestAction("fn_submit_purchase_request", "purchase_requests.update", request, context);

export async function approvePurchaseRequest(request: NextRequest, context: RouteContext) {
  try {
    await requirePurchasingAccess("purchase_requests.approve");
    const { id } = await context.params;
    const body = await request.json().catch(() => ({}));
    const parsed = approvePurchaseRequestSchema.safeParse(body ?? {});
    const approvedItems = parsed.success && parsed.data.approvedItems
      ? parsed.data.approvedItems.map((i) => ({ item_id: i.itemId, quantity_approved: i.quantityApproved }))
      : null;

    const supabase = await createClient();
    const { data, error } = await supabase.rpc("fn_approve_purchase_request", { p_request_id: id, p_approved_items: approvedItems });
    if (error) throw rpcError(error);
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return jsonError(error);
  }
}

export async function rejectPurchaseRequest(request: NextRequest, context: RouteContext) {
  try {
    await requirePurchasingAccess("purchase_requests.approve");
    const { id } = await context.params;
    const body = await request.json().catch(() => ({}));
    const parsed = rejectPurchaseRequestSchema.safeParse(body ?? {});

    const supabase = await createClient();
    const { data, error } = await supabase.rpc("fn_reject_purchase_request", {
      p_request_id: id,
      p_reason: parsed.success ? parsed.data.reason ?? null : null,
    });
    if (error) throw rpcError(error);
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return jsonError(error);
  }
}

export const cancelPurchaseRequest = (request: NextRequest, context: RouteContext) =>
  requestAction("fn_cancel_purchase_request", "purchase_requests.update", request, context);

// ---------------------------------------------------------- purchase-quotes
async function fetchQuoteWithDetails(companyId: string, id: string) {
  const admin = createAdminClient();
  const { data: header, error } = await admin.from("purchase_quotes").select("*").eq("company_id", companyId).eq("id", id).maybeSingle();
  if (error) throw translatePostgresError(error);
  if (!header) return null;
  const { data: suppliers, error: suppliersError } = await admin.from("purchase_quote_suppliers").select("*").eq("quote_id", id);
  if (suppliersError) throw translatePostgresError(suppliersError);
  const supplierIds = (suppliers ?? []).map((s) => s.id as string);
  const { data: items, error: itemsError } = supplierIds.length
    ? await admin.from("purchase_quote_items").select("*").in("quote_supplier_id", supplierIds)
    : { data: [], error: null };
  if (itemsError) throw translatePostgresError(itemsError);
  // Itens da solicitação de origem (pré-preenchem a resposta do fornecedor)
  // e o pedido de compra já gerado a partir desta cotação, se houver.
  const { data: requestItems, error: requestItemsError } = header.purchase_request_id
    ? await admin.from("purchase_request_items").select("*").eq("request_id", header.purchase_request_id)
    : { data: [], error: null };
  if (requestItemsError) throw translatePostgresError(requestItemsError);
  const { data: order, error: orderError } = await admin.from("purchase_orders").select("id, code, status")
    .eq("company_id", companyId).eq("purchase_quote_id", id).neq("status", "cancelled")
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (orderError) throw translatePostgresError(orderError);
  // Outra cotação da mesma solicitação que já gerou pedido: a tela avisa
  // (não cancela esta automaticamente).
  let siblingOrder: { code: string; quote_code: string } | null = null;
  if (header.purchase_request_id) {
    const { data: siblings, error: siblingsError } = await admin.from("purchase_quotes").select("id, code")
      .eq("company_id", companyId).eq("purchase_request_id", header.purchase_request_id).neq("id", id);
    if (siblingsError) throw translatePostgresError(siblingsError);
    const siblingIds = (siblings ?? []).map((q) => q.id as string);
    if (siblingIds.length) {
      const { data: so, error: soError } = await admin.from("purchase_orders").select("code, purchase_quote_id")
        .eq("company_id", companyId).in("purchase_quote_id", siblingIds).neq("status", "cancelled").limit(1).maybeSingle();
      if (soError) throw translatePostgresError(soError);
      if (so) siblingOrder = { code: so.code as string, quote_code: String((siblings ?? []).find((q) => q.id === so.purchase_quote_id)?.code ?? "") };
    }
  }
  return {
    ...header,
    sibling_order: siblingOrder,
    request_items: requestItems ?? [],
    purchase_order_id: order?.id ?? null,
    purchase_order_code: order?.code ?? null,
    suppliers: (suppliers ?? []).map((s) => ({ ...s, items: (items ?? []).filter((i) => i.quote_supplier_id === s.id) })),
  };
}

export async function listPurchaseQuotes(request: NextRequest) {
  try {
    const { companyId } = await requirePurchasingAccess("purchase_quotes.view");
    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status");
    const admin = createAdminClient();
    let query = admin.from("purchase_quotes").select("*").eq("company_id", companyId);
    if (status) query = query.eq("status", status);
    const { data, error } = await query.order("created_at", { ascending: false });
    if (error) throw translatePostgresError(error);
    const ids = (data ?? []).map((q) => q.id as string);
    const { data: orders, error: ordersError } = ids.length
      ? await admin.from("purchase_orders").select("id, code, purchase_quote_id").eq("company_id", companyId).in("purchase_quote_id", ids).neq("status", "cancelled")
      : { data: [], error: null };
    if (ordersError) throw translatePostgresError(ordersError);
    const byQuote = new Map((orders ?? []).map((o) => [o.purchase_quote_id as string, o]));
    return NextResponse.json({
      success: true,
      data: (data ?? []).map((q) => ({ ...q, purchase_order_id: byQuote.get(q.id)?.id ?? null, purchase_order_code: byQuote.get(q.id)?.code ?? null })),
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function getPurchaseQuote(_request: NextRequest, context: RouteContext) {
  try {
    const { companyId } = await requirePurchasingAccess("purchase_quotes.view");
    const { id } = await context.params;
    const data = await fetchQuoteWithDetails(companyId, id);
    if (!data) throw notFoundError("Cotação");
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return jsonError(error);
  }
}

export async function createPurchaseQuote(request: NextRequest) {
  try {
    await requirePurchasingAccess("purchase_quotes.create");
    const body = await parseBody(request, createPurchaseQuoteSchema);
    const ctx = await getAuthContext();
    if (!ctx) throw unauthorizedError();

    const supabase = await createClient();
    const { data, error } = await supabase.rpc("fn_create_purchase_quote", {
      p_company_id: ctx.companyId,
      p_supplier_ids: body.supplierIds,
      p_purchase_request_id: body.purchaseRequestId ?? null,
      p_notes: body.notes ?? null,
    });
    if (error) throw rpcError(error);
    return NextResponse.json({ success: true, data }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}

export async function addQuoteSupplierResponse(request: NextRequest, context: { params: Promise<{ id: string; supplierId: string }> }) {
  try {
    await requirePurchasingAccess("purchase_quotes.update");
    const { supplierId } = await context.params;
    const body = await parseBody(request, addQuoteSupplierResponseSchema);

    const supabase = await createClient();
    const { data, error } = await supabase.rpc("fn_add_quote_supplier_response", {
      p_quote_supplier_id: supplierId,
      p_payment_terms: body.paymentTerms ?? null,
      p_freight_cost: body.freightCost ?? null,
      p_delivery_days: body.deliveryDays ?? null,
      p_valid_until: body.validUntil ?? null,
      p_items: body.items.map((item) => ({
        product_id: item.productId ?? null,
        description: item.description,
        quantity: item.quantity,
        unit_price: item.unitPrice,
        discount: item.discount ?? 0,
        notes: item.notes ?? null,
      })),
      // p_discount (0139) só vai quando há desconto: sem ele a chamada
      // continua valendo num banco em que a 0139 ainda não foi aplicada.
      ...(body.discount ? { p_discount: body.discount } : {}),
    });
    if (error) throw rpcError(error);
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return jsonError(error);
  }
}

// POST /api/purchase-quotes/:id/suppliers — convida mais um fornecedor para
// uma cotação aberta (fn_add_purchase_quote_supplier, migração 0138).
export async function addPurchaseQuoteSupplier(request: NextRequest, context: RouteContext) {
  try {
    await requirePurchasingAccess("purchase_quotes.update");
    const { id } = await context.params;
    const raw = (await request.json().catch(() => null)) as { supplierId?: unknown } | null;
    const supplierId = typeof raw?.supplierId === "string" ? raw.supplierId : "";
    if (!/^[0-9a-f-]{36}$/i.test(supplierId)) throw validationError("Escolha o fornecedor.");
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("fn_add_purchase_quote_supplier", { p_quote_id: id, p_supplier_id: supplierId });
    if (error) throw rpcError(error);
    return NextResponse.json({ success: true, data }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}

export async function selectPurchaseQuoteSupplier(_request: NextRequest, context: { params: Promise<{ id: string; supplierId: string }> }) {
  try {
    await requirePurchasingAccess("purchase_quotes.approve");
    const { supplierId } = await context.params;
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("fn_select_purchase_quote_supplier", { p_quote_supplier_id: supplierId });
    if (error) throw rpcError(error);
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return jsonError(error);
  }
}

export async function cancelPurchaseQuote(_request: NextRequest, context: RouteContext) {
  try {
    await requirePurchasingAccess("purchase_quotes.update");
    const { id } = await context.params;
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("fn_cancel_purchase_quote", { p_quote_id: id });
    if (error) throw rpcError(error);
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return jsonError(error);
  }
}

// ---------------------------------------------------------- purchase-orders
async function fetchOrderWithItems(companyId: string, id: string) {
  const admin = createAdminClient();
  const { data: header, error } = await admin.from("purchase_orders").select("*").eq("company_id", companyId).eq("id", id).maybeSingle();
  if (error) throw translatePostgresError(error);
  if (!header) return null;
  const { data: items, error: itemsError } = await admin.from("purchase_order_items").select("*").eq("order_id", id);
  if (itemsError) throw translatePostgresError(itemsError);
  return { ...header, items: items ?? [] };
}

export async function listPurchaseOrders(request: NextRequest) {
  try {
    const { companyId } = await requirePurchasingAccess("purchase_orders.view");
    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status");
    const supplierId = searchParams.get("supplierId");
    let query = createAdminClient().from("purchase_orders").select("*").eq("company_id", companyId);
    if (status) query = query.eq("status", status);
    if (supplierId) query = query.eq("supplier_id", supplierId);
    const { data, error } = await query.order("created_at", { ascending: false });
    if (error) throw translatePostgresError(error);
    return NextResponse.json({ success: true, data: data ?? [] });
  } catch (error) {
    return jsonError(error);
  }
}

export async function getPurchaseOrder(_request: NextRequest, context: RouteContext) {
  try {
    const { companyId } = await requirePurchasingAccess("purchase_orders.view");
    const { id } = await context.params;
    const data = await fetchOrderWithItems(companyId, id);
    if (!data) throw notFoundError("Pedido de compra");
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return jsonError(error);
  }
}

export async function createPurchaseOrder(request: NextRequest) {
  try {
    await requirePurchasingAccess("purchase_orders.create");
    const body = await parseBody(request, createPurchaseOrderSchema);
    const ctx = await getAuthContext();
    if (!ctx) throw unauthorizedError();

    const supabase = await createClient();
    const { data, error } = await supabase.rpc("fn_create_purchase_order", {
      p_company_id: ctx.companyId,
      p_supplier_id: body.supplierId,
      p_items: body.items.map((item) => ({
        product_id: item.productId ?? null,
        description: item.description,
        unit: item.unit ?? null,
        quantity: item.quantity,
        unit_price: item.unitPrice,
        discount: item.discount ?? 0,
        notes: item.notes ?? null,
      })),
      p_purchase_request_id: body.purchaseRequestId ?? null,
      p_purchase_quote_id: body.purchaseQuoteId ?? null,
      p_payment_terms: body.paymentTerms ?? null,
      p_freight_cost: body.freightCost ?? 0,
      p_discount: body.discount ?? 0,
      p_expected_delivery_at: body.expectedDeliveryAt ?? null,
      p_notes: body.notes ?? null,
    });
    if (error) throw rpcError(error);
    if (body.currencyCode && body.currencyCode !== "BRL") {
      const created = data as { id: string };
      const { error: curError } = await supabase.rpc("fn_set_order_currency", {
        p_kind: "purchase",
        p_order_id: created.id,
        p_currency_code: body.currencyCode,
        p_exchange_rate: body.exchangeRate ?? null,
      });
      if (curError) throw rpcError(curError);
    }
    return NextResponse.json({ success: true, data }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}

async function orderAction(rpcName: string, permission: string, request: NextRequest, context: RouteContext) {
  try {
    await requirePurchasingAccess(permission);
    const { id } = await context.params;
    const supabase = await createClient();
    const { data, error } = await supabase.rpc(rpcName, { p_order_id: id });
    if (error) throw rpcError(error);
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return jsonError(error);
  }
}

export const submitPurchaseOrderForApproval = (request: NextRequest, context: RouteContext) =>
  orderAction("fn_submit_purchase_order_for_approval", "purchase_orders.update", request, context);
export const approvePurchaseOrder = (request: NextRequest, context: RouteContext) =>
  orderAction("fn_approve_purchase_order", "purchase_orders.approve", request, context);
export const sendPurchaseOrder = (request: NextRequest, context: RouteContext) =>
  orderAction("fn_send_purchase_order", "purchase_orders.update", request, context);
export const cancelPurchaseOrder = (request: NextRequest, context: RouteContext) =>
  orderAction("fn_cancel_purchase_order", "purchase_orders.cancel", request, context);
export const closePurchaseOrder = (request: NextRequest, context: RouteContext) =>
  orderAction("fn_close_purchase_order", "purchase_orders.update", request, context);

// -------------------------------------------------------- purchase-receipts
async function fetchReceiptWithItems(companyId: string, id: string) {
  const admin = createAdminClient();
  const { data: header, error } = await admin.from("purchase_receipts").select("*").eq("company_id", companyId).eq("id", id).maybeSingle();
  if (error) throw translatePostgresError(error);
  if (!header) return null;
  const { data: items, error: itemsError } = await admin.from("purchase_receipt_items").select("*").eq("receipt_id", id);
  if (itemsError) throw translatePostgresError(itemsError);
  return { ...header, items: items ?? [] };
}

export async function listPurchaseReceipts(request: NextRequest) {
  try {
    const { companyId } = await requirePurchasingAccess("purchase_receipts.view");
    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status");
    const orderId = searchParams.get("purchaseOrderId");
    const admin = createAdminClient();
    let query = admin.from("purchase_receipts").select("*").eq("company_id", companyId);
    if (status) query = query.eq("status", status);
    if (orderId) query = query.eq("purchase_order_id", orderId);
    const { data, error } = await query.order("created_at", { ascending: false });
    if (error) throw translatePostgresError(error);
    const rows = (data ?? []) as Array<Record<string, unknown>>;
    // Marca os recebimentos com itens recusados/divergentes (só exibição).
    const divergent = new Set<string>();
    if (rows.length > 0) {
      const { data: bad } = await admin
        .from("purchase_receipt_items")
        .select("receipt_id")
        .eq("company_id", companyId)
        .in("receipt_id", rows.map((r) => String(r.id)))
        .or("rejected_quantity.gt.0,conference_status.eq.divergent");
      for (const item of (bad ?? []) as Array<{ receipt_id: string }>) divergent.add(item.receipt_id);
    }
    return NextResponse.json({ success: true, data: rows.map((r) => ({ ...r, has_divergence: divergent.has(String(r.id)) })) });
  } catch (error) {
    return jsonError(error);
  }
}

export async function getPurchaseReceipt(_request: NextRequest, context: RouteContext) {
  try {
    const { companyId } = await requirePurchasingAccess("purchase_receipts.view");
    const { id } = await context.params;
    const data = await fetchReceiptWithItems(companyId, id);
    if (!data) throw notFoundError("Recebimento");
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return jsonError(error);
  }
}

export async function createPurchaseReceipt(request: NextRequest) {
  try {
    await requirePurchasingAccess("purchase_receipts.create");
    const body = await parseBody(request, createPurchaseReceiptSchema);
    const ctx = await getAuthContext();
    if (!ctx) throw unauthorizedError();

    const supabase = await createClient();
    const { data, error } = await supabase.rpc("fn_create_purchase_receipt", {
      p_company_id: ctx.companyId,
      p_purchase_order_id: body.purchaseOrderId,
      p_items: body.items.map((item) => ({
        purchase_order_item_id: item.purchaseOrderItemId,
        product_id: item.productId ?? null,
        quantity_received: item.quantityReceived,
        unit: item.unit ?? null,
        destination_location_id: item.destinationLocationId,
        lot_id: item.lotId ?? null,
        lot_number: item.lotNumber ?? null,
        expires_at: item.expiresAt ?? null,
        serial_numbers: item.serialNumbers ?? null,
        accepted_quantity: item.acceptedQuantity ?? null,
        rejected_quantity: item.rejectedQuantity ?? null,
        divergence_type: item.divergenceType ?? null,
        divergence_notes: item.divergenceNotes ?? null,
        notes: item.notes ?? null,
      })),
      p_received_at: body.receivedAt ?? null,
      p_notes: body.notes ?? null,
      p_document_type: body.documentType ?? null,
      p_document_number: body.documentNumber ?? null,
      p_document_series: body.documentSeries ?? null,
      p_access_key: body.accessKey ?? null,
      p_document_issued_at: body.documentIssuedAt ?? null,
      p_document_value: body.documentValue ?? null,
    });
    if (error) throw rpcError(error);
    return NextResponse.json({ success: true, data }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}

export async function updatePurchaseReceiptItem(request: NextRequest, context: { params: Promise<{ id: string; itemId: string }> }) {
  try {
    await requirePurchasingAccess("purchase_receipts.update");
    const { itemId } = await context.params;
    const body = await parseBody(request, updatePurchaseReceiptItemSchema);

    const supabase = await createClient();
    const { data, error } = await supabase.rpc("fn_update_purchase_receipt_item", {
      p_item_id: itemId,
      p_accepted_quantity: body.acceptedQuantity,
      p_rejected_quantity: body.rejectedQuantity,
      p_divergence_type: body.divergenceType ?? null,
      p_divergence_notes: body.divergenceNotes ?? null,
    });
    if (error) throw rpcError(error);
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return jsonError(error);
  }
}

export async function confirmPurchaseReceipt(request: NextRequest, context: RouteContext) {
  try {
    await requirePurchasingAccess("purchase_receipts.confirm");
    const { id } = await context.params;
    const body = await request.json().catch(() => ({}));
    const parsed = idempotencyActionSchema.safeParse(body ?? {});

    const supabase = await createClient();
    const { data, error } = await supabase.rpc("fn_confirm_purchase_receipt", {
      p_receipt_id: id,
      p_idempotency_key: parsed.success ? parsed.data.idempotencyKey ?? null : null,
    });
    if (error) throw rpcError(error);
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return jsonError(error);
  }
}

export async function rejectPurchaseReceipt(request: NextRequest, context: RouteContext) {
  try {
    await requirePurchasingAccess("purchase_receipts.reject");
    const { id } = await context.params;
    const body = await request.json().catch(() => ({}));
    const parsed = rejectPurchaseReceiptSchema.safeParse(body ?? {});

    const supabase = await createClient();
    const { data, error } = await supabase.rpc("fn_reject_purchase_receipt", {
      p_receipt_id: id,
      p_reason: parsed.success ? parsed.data.reason ?? null : null,
    });
    if (error) throw rpcError(error);
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return jsonError(error);
  }
}

// POST /api/purchase-quotes/:id/generate-order — pedido de compra a partir
// da proposta vencedora da cotação (0119).
export async function createPurchaseOrderFromQuote(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    await requirePurchasingAccess("purchase_orders.create");
    const { id } = await context.params;
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("fn_create_purchase_order_from_quote", { p_quote_id: id });
    if (error) throw rpcError(error);
    return NextResponse.json({ success: true, data }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}

// POST /api/purchase-orders/:id/entry-invoices — NF de entrada dos
// recebimentos confirmados do pedido (0119).
export async function registerPurchaseOrderEntryInvoices(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    await requirePurchasingAccess("fiscal_documents.create");
    const { id } = await context.params;
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("fn_register_purchase_order_entry_invoices", { p_order_id: id });
    if (error) throw rpcError(error);
    return NextResponse.json({ success: true, data: { invoices: data } });
  } catch (error) {
    return jsonError(error);
  }
}

// POST /api/purchase-orders/:id/discount — desconto sobre o total do pedido
// (purchase_orders.discount), só antes da aprovação: rascunho ou aguardando
// aprovação. Depois de aprovado, mudar o valor contornaria a aprovação. O
// total é recalculado pelo gatilho da 0016 (itens + frete − desconto).
export async function setPurchaseOrderDiscount(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getAuthContext();
    if (!ctx) throw unauthorizedError();
    if (!(await hasPermission(ctx.companyId, "purchase_orders.update"))) throw forbiddenError("purchase_orders.update");
    const companyId = ctx.companyId;
    const { id } = await context.params;
    const body = (await request.json().catch(() => null)) as { discount?: unknown } | null;
    const discount = Number(body?.discount ?? NaN);
    if (!Number.isFinite(discount) || discount < 0) throw validationError("Informe um desconto válido (zero ou mais).");

    const admin = createAdminClient();
    const { data: order, error: orderError } = await admin.from("purchase_orders").select("id, code, status, freight_cost, discount").eq("company_id", companyId).eq("id", id).maybeSingle();
    if (orderError) throw translatePostgresError(orderError);
    if (!order) throw notFoundError("Pedido de compra");
    if (!["draft", "pending_approval"].includes(String(order.status))) {
      throw validationError("O desconto só pode ser alterado com o pedido em rascunho ou aguardando aprovação.");
    }
    const { data: items, error: itemsError } = await admin.from("purchase_order_items").select("line_total").eq("company_id", companyId).eq("order_id", id);
    if (itemsError) throw translatePostgresError(itemsError);
    const gross = (items ?? []).reduce((a, i) => a + Number(i.line_total ?? 0), 0) + Number(order.freight_cost ?? 0);
    if (discount > gross + 0.000001) throw validationError("O desconto não pode ser maior que o valor do pedido (itens + frete).");

    const { data, error } = await admin.from("purchase_orders").update({ discount }).eq("company_id", companyId).eq("id", id).select("*").maybeSingle();
    if (error) throw translatePostgresError(error);
    await writeAuditLog(companyId, { userId: ctx.appUserId, actorLabel: ctx.actorLabel }, {
      entity: "Pedido de compra", entity_id: id, action: "UPDATE",
      old_data: { discount: Number(order.discount ?? 0) }, new_data: { discount },
    });
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return jsonError(error);
  }
}

// POST /api/purchase-orders/:id/schedule-delivery — agenda data e hora
// previstas de entrega de um pedido aprovado/enviado. Grava a data em
// expected_delivery_at (coluna original) e a data/hora em
// delivery_scheduled_at (0135); se a 0135 ainda não estiver aplicada,
// grava só a data.
export async function schedulePurchaseOrderDelivery(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const { companyId } = await requirePurchasingAccess("purchase_orders.update");
    const { id } = await context.params;
    const body = (await request.json().catch(() => null)) as { scheduledAt?: unknown; date?: unknown } | null;
    const raw = typeof body?.scheduledAt === "string" ? body.scheduledAt.trim() : "";
    const when = raw ? new Date(raw) : null;
    if (!when || Number.isNaN(when.getTime())) throw validationError("Informe a data e a hora previstas da entrega.");
    // date: data local escolhida pelo usuário (scheduledAt vem em UTC).
    const date = typeof body?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : raw.slice(0, 10);
    const admin = createAdminClient();
    const { data: order, error: orderError } = await admin.from("purchase_orders").select("id, status").eq("company_id", companyId).eq("id", id).maybeSingle();
    if (orderError) throw translatePostgresError(orderError);
    if (!order) throw notFoundError("Pedido de compra");
    if (!["approved", "sent", "partially_received"].includes(String(order.status))) {
      throw validationError("Só é possível agendar a entrega de pedidos aprovados, enviados ou parcialmente recebidos.");
    }
    let result = await admin.from("purchase_orders").update({ expected_delivery_at: date, delivery_scheduled_at: when.toISOString() })
      .eq("company_id", companyId).eq("id", id).select("*").maybeSingle();
    if (result.error && /delivery_scheduled_at/.test(result.error.message ?? "")) {
      result = await admin.from("purchase_orders").update({ expected_delivery_at: date }).eq("company_id", companyId).eq("id", id).select("*").maybeSingle();
    }
    if (result.error) throw translatePostgresError(result.error);
    return NextResponse.json({ success: true, data: result.data });
  } catch (error) {
    return jsonError(error);
  }
}
