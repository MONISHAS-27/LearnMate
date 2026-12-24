import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  use: {
    baseURL: 'http://127.0.0.1:4315',
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE },
  },
  webServer: {
    command: 'npm start',
    url: 'http://127.0.0.1:4315/api/health',
    env: {
      PORT: '4315', DATABASE_PATH: ':memory:', DATABASE_URL: process.env.STUDIEBERRY_E2E_DATABASE_URL ?? '',
      NVIDIA_API_KEY: '', OPENROUTER_API_KEY: '', OLLAMA_MODEL: '',
      OPENAI_API_KEY: '', OPENAI_MODEL: '', SMTP_HOST: '', SMTP_FROM: '',
    },
  },
});
