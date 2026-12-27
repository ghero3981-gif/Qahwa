import { io } from 'socket.io-client';

export const socket = io({ transports: ['websocket', 'polling'] });

export const storage = {
  get(k: string) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private window */ } },
};

export async function req<T = any>(ev: string, data: object = {}): Promise<T & { ok: boolean; error?: string }> {
  try { return await socket.timeout(8000).emitWithAck(ev, data); }
  catch { return { ok: false, error: 'timeout' } as any; }
}
