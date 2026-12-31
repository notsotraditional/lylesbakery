// Fixed-window limits kept in Redis.
import { cmd } from './redis.js';

export async function allow(key, max, seconds) {
  const n = Number(await cmd('INCR', 'rl:' + key));
  if (n === 1) await cmd('EXPIRE', 'rl:' + key, seconds);
  return n <= max;
}

export const clientIp = (request) => (request.headers.get('x-forwarded-for') || 'unknown').split(',')[0].trim();
