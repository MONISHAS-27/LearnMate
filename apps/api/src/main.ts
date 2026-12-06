import { resolve } from 'node:path';
import { createApp, serverPlanner } from './app';

async function main() {
  const app = await createApp({ webRoot: resolve('apps/web/dist'), planner: serverPlanner() });
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT ?? 3000), '0.0.0.0');
}

main().catch((error: unknown) => {
  console.error('Failed to start LearnMate:', error);
  process.exitCode = 1;
});
