# LearnMate AI development guide

Use the existing checkout. Run commands from the repository root with Node.js 24 and the checked-in npm lockfile.

- Run `npm ci`, `npm run lint`, `npm test`, and `npm run build`. Run `npm run test:e2e` against that production build. Use `npm run dev` for local development.
- Keep React UI in `apps/web` and curriculum, persistence, grading, and OpenAI calls in `apps/api`. Use the existing validation schemas and API patterns.
- Keep quiz answers server-side until submission. Check classroom ownership on every operation. Preserve first completion and pass times, including repeated writes and quiz attempts.
- Keep API keys in server-side environment settings. Test AI with stubs and preserve the usable built-in plan when live generation fails.
- Review course examples and quiz answers. Reference authoritative sources for exam scope and label original practice questions.
- Record actual prompts, model settings when available, tests, review decisions, and commit references in the Evidence Pack.
