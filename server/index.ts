import { startServer } from './app.ts';

const port = Number(process.env.PORT ?? 3000);
// timings can be shortened for testing, e.g. WAITER_ARRIVE_MS=3000
const timing = Object.fromEntries(Object.entries({
  shuffle: 'SHUFFLE_MS', arrive: 'WAITER_ARRIVE_MS', walk: 'WAITER_WALK_MS', handle: 'WAITER_HANDLE_MS',
  deliver: 'WAITER_DELIVER_MS', collect: 'WAITER_COLLECT_MS',
}).flatMap(([k, v]) => (Number(process.env[v]) > 0 ? [[k, Number(process.env[v])]] : [])));
const app = await startServer({ port, timing });
console.log(`قهوة ماشي on http://localhost:${port}`);
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { app.close().then(() => process.exit(0)); });
