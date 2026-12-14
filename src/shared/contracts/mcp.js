// The MCP endpoint: JSON-RPC envelope, and the arguments of each tool.
import { z } from 'zod';
import { tidy } from './common.js';

export const rpcMessage = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number()]).optional(), // no id = notification
  method: z.string().min(1).max(100),
  params: z.record(z.string(), z.unknown()).optional(),
});

export const initializeParams = z.object({ protocolVersion: z.string().max(20).optional() });
export const toolCall = z.object({ name: z.string().min(1).max(60), arguments: z.record(z.string(), z.unknown()).optional() });

export const checkDeliveryArgs = z.object({
  suburb: z.preprocess((v) => tidy(v), z.string({ error: 'Tell me which suburb.' }).min(1, 'Tell me which suburb.').max(80)),
});
