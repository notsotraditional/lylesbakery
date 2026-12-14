// MCP server (Model Context Protocol, Streamable HTTP, stateless) so an AI assistant can order for a customer.
// The assistant can browse, check delivery and place an order, and gets back a Yoco payment link for the
// customer to pay themselves. Card details never pass through the assistant.
import { getBatch } from '../../lib/redis.js';
import { sweep } from '../../lib/holds.js';
import { site, SUBURBS } from '../../lib/util.js';
import { placeOrder, orderStatus } from '../../lib/orders.js';
import { rpcMessage, initializeParams, toolCall, checkDeliveryArgs } from '../../shared/contracts/mcp.js';
import { fieldErrors } from '../../shared/contracts/common.js';

export const prerender = false;

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const json = (status, obj, extra = {}) =>
  new Response(obj === null ? null : JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });
const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
const text = (obj, isError = false) => ({ content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2) }], isError });

const TOOLS = [
  {
    name: 'get_menu',
    description: "Lyle's Bakery (Cape Town) donut menu: what is in stock right now, box sizes and prices in rand. Call this before ordering.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'check_delivery',
    description: "Check whether Lyle's delivers to a suburb. Delivery is only within Cape Town and its suburbs (for example Blouberg, Sea Point, Claremont).",
    inputSchema: { type: 'object', properties: { suburb: { type: 'string', description: 'Suburb name, e.g. "Bloubergstrand" or "Sea Point"' } }, required: ['suburb'], additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'create_order',
    description: "Place an order and hold the donuts for 20 minutes. Returns a payment link: show it to the customer so THEY pay on Yoco's page. You cannot pay for them and must never ask for card details. Ask the customer for any missing details first; do not invent a name, email or address. The order only becomes real once the customer has paid.",
    inputSchema: {
      type: 'object',
      properties: {
        size: { type: 'integer', enum: site.boxes, description: 'Donuts per box' },
        qty: { type: 'integer', minimum: 1, maximum: site.maxBoxesPerOrder, description: 'Number of boxes' },
        flavours: { type: 'object', additionalProperties: { type: 'integer', minimum: 0 }, description: 'Donuts per flavour, e.g. {"Cream": 3, "Custard": 3}. Must add up to size x qty and use flavours from get_menu.' },
        name: { type: 'string', description: "Customer's full name" },
        email: { type: 'string', description: "Customer's email, where the confirmation is sent" },
        method: { type: 'string', enum: ['delivery', 'collection'] },
        street: { type: 'string', description: 'Street address (delivery only)' },
        complex: { type: 'string', description: 'Complex / unit (optional)' },
        suburb: { type: 'string', description: 'Suburb (delivery only), must pass check_delivery' },
        instructions: { type: 'string', description: 'Delivery notes (optional)' },
      },
      required: ['size', 'qty', 'flavours', 'name', 'email', 'method'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_order_status',
    description: 'Check an order placed with create_order: awaiting_payment, paid, expired, delivered. Needs the ref and token that create_order returned.',
    inputSchema: { type: 'object', properties: { ref: { type: 'string' }, token: { type: 'string' } }, required: ['ref', 'token'], additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
];

async function menu() {
  await sweep();
  const { cfg, stock, remaining } = await getBatch();
  const min = Math.min(...site.boxes);
  const open = !!(cfg && cfg.open) && remaining >= min;
  return {
    bakery: "Lyle's Bakery, Cape Town",
    open,
    batch: cfg ? cfg.label : null,
    note: open ? undefined : 'Sold out or not taking orders right now. Lyle\'s sells in limited batches.',
    boxes: site.boxes.map((s) => ({ size: s, price_zar: site.prices[s], available: open && remaining >= s })),
    maxBoxesPerOrder: site.maxBoxesPerOrder,
    flavours: open ? Object.entries(stock).filter(([, n]) => n > 0).map(([name, left]) => ({ name, left })) : [],
    delivery: 'Cape Town and suburbs only. Collection is also available.',
  };
}

async function callTool(name, args, origin) {
  const a = args ?? {};
  if (name === 'get_menu') return text(await menu());
  if (name === 'check_delivery') {
    const v = checkDeliveryArgs.safeParse(a);
    if (!v.success) return text({ error: 'invalid', errors: fieldErrors(v.error) }, true);
    const s = SUBURBS.get(v.data.suburb.toLowerCase());
    return text(s ? { delivers: true, suburb: s } : { delivers: false, note: 'Not in our delivery list. Collection in Cape Town is still possible.' });
  }
  if (name === 'create_order') {
    const { status, body } = await placeOrder(a, origin); // placeOrder validates its input
    if (status !== 200) return text({ ordered: false, ...body }, true);
    return text({
      ordered: false, // not until paid
      ref: body.ref,
      token: body.token,
      total_zar: body.total,
      donuts: body.donuts,
      pay_here: body.redirectUrl,
      instructions: `Show the customer this payment link and tell them to pay within ${body.holdMinutes} minutes, or the donuts are released. Keep ref and token to check on the order with get_order_status.`,
      holdExpiresAt: new Date(body.expiresAt).toISOString(),
    });
  }
  if (name === 'get_order_status') {
    const s = await orderStatus(a.ref, a.token); // orderStatus validates ref and token
    return s ? text(s) : text({ error: 'not_found', note: 'Check the ref and token from create_order.' }, true);
  }
  return null;
}

async function handle(msg, origin) {
  const parsed = rpcMessage.safeParse(msg);
  if (!parsed.success) return fail(msg && (typeof msg.id === 'string' || typeof msg.id === 'number') ? msg.id : null, -32600, 'Invalid request');
  const m = parsed.data;
  const id = m.id ?? null;
  if (m.id === undefined) return null; // notification: nothing to answer
  try {
    switch (m.method) {
      case 'initialize': {
        const want = initializeParams.safeParse(m.params ?? {}).data?.protocolVersion;
        return ok(id, {
          protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'lyles-bakery', version: '0.1.0' },
          instructions: "Order donuts from Lyle's Bakery in Cape Town. Flow: get_menu, (check_delivery), ask the customer for anything missing, create_order, give the customer the pay_here link to pay themselves, then get_order_status.",
        });
      }
      case 'ping': return ok(id, {});
      case 'tools/list': return ok(id, { tools: TOOLS });
      case 'tools/call': {
        const call = toolCall.safeParse(m.params);
        if (!call.success) return fail(id, -32602, 'Invalid params');
        const r = await callTool(call.data.name, call.data.arguments, origin);
        return r ? ok(id, r) : fail(id, -32602, 'Unknown tool');
      }
      default: return fail(id, -32601, 'Method not found');
    }
  } catch (e) {
    console.error('mcp_failed', e);
    return ok(id, text('Lyle\'s ordering is unavailable right now. Please try again shortly.', true));
  }
}

export async function POST({ request }) {
  const origin = `${request.headers.get('x-forwarded-proto') || 'https'}://${request.headers.get('host')}`;
  let msg;
  try { msg = await request.json(); } catch { return json(400, fail(null, -32700, 'Parse error')); }
  if (Array.isArray(msg)) {
    const out = (await Promise.all(msg.slice(0, 20).map((m) => handle(m, origin)))).filter(Boolean);
    return out.length ? json(200, out) : json(202, null);
  }
  const out = await handle(msg, origin);
  return out ? json(200, out) : json(202, null);
}

// This server has no streaming or sessions.
export const GET = () => json(405, { error: 'method_not_allowed' }, { Allow: 'POST' });
export const ALL = () => json(405, { error: 'method_not_allowed' }, { Allow: 'POST' });
