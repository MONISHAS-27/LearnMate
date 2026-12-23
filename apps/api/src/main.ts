import { resolve } from 'node:path';
import { createApp } from './app';
import { serverAI } from './ai';
import { smtpMailer } from './mail';

async function main() {
  const app = await createApp({ webRoot: resolve('apps/web/dist'), studyAI: serverAI(), mailer: smtpMailer(), scheduleReminders: true });
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT ?? 3000), '0.0.0.0');
}

main().catch((error: unknown) => {
  console.error('Failed to start StudieBerry:', error);
  process.exitCode = 1;
});
