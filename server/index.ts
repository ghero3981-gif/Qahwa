import { startServer } from './app.ts';

const port = Number(process.env.PORT ?? 3000);
const app = await startServer({ port });
console.log(`قهوة ماشي on http://localhost:${port}`);
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { app.close().then(() => process.exit(0)); });
