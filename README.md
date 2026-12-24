# StudieBerry

StudieBerry helps a beginner decide what to study today, practice it, and see their progress. Start with Python, Java, HTML, CSS, JavaScript, DSA, Aptitude, TNPSC Group IV, TNPSC Group II, or TNPSC Group IIA. A configured AI provider can generate a classroom for each subject. The built-in examples provide three lessons, practice activities, and a short quiz when generation is unavailable.

See the [Python study plan](docs/demo/python-study-plan.png), [dashboard with example chart data](docs/demo/learning-dashboard.png), and [mobile TNPSC lesson](docs/demo/tnpsc-mobile-lesson.png) from the release demo.

## Run the release

Use Node.js 24 LTS to develop StudieBerry. The runnable ZIP also supports Node.js 22.12 or newer within the 22.x line. Extract the ZIP and run these commands in the folder containing `package.json`. The ZIP includes both source trees and the production build.

```sh
npm ci --omit=dev
npm start
```

If you cloned the GitHub repository, build from source instead.

```sh
npm ci
npm run build
npm start
```

Open `http://localhost:3000`. Set `DATABASE_URL` to use PostgreSQL. For local SQLite use, leave it empty and StudieBerry creates `data/learnmate.sqlite` on first start. Browser sessions last 30 days. Sign in from another browser to open the same account.

To develop with live reload, run `npm run dev` from the project root. This starts both the frontend and backend. Open the URL printed by Vite. Vite proxies API requests to port 3000.

## Manage classrooms

Use **Search courses** and the category filters in the catalog. In a classroom, **Edit settings** changes the goal or daily study time while keeping completed lessons and quiz scores. Changes to those settings or lesson progress clear the saved plan so you can generate one for your next session.

For catalog subjects, sign in, select **Start course**, and choose **Generate classroom**. StudieBerry creates a roadmap and first lesson for your goal. Select **Add to classroom** when you’re ready to study. When the provider is unavailable or generation fails, StudieBerry opens the built-in example. You can also generate an AI classroom from a previously saved example without losing its progress.

For topics outside the catalog, sign in and open **Courses → Add custom subject**. Enter your goal and daily study time, then select **Generate course**. The AI provider groups related basics into sections and plans lessons around meaningful skills. Review the full roadmap and first lesson in the draft. Select **Add to classroom** to start studying and make the course appear in **Courses → Custom subjects** and on the dashboard. Each new lesson includes explanations and key points, a worked example, a practice exercise, and a way to check your work.

While you read a custom lesson, StudieBerry prepares the next one in the background. Mark the current lesson complete and select **Unlock next lesson** to open it. After the last lesson, open the quiz page and select **Generate final quiz**. In an older custom classroom, **Improve remaining roadmap** reorganizes topics whose lessons haven’t been written yet. Open an existing short lesson and select **Generate a detailed lesson** to expand it in place. These actions preserve saved progress.

In a saved classroom, open a lesson and select **Highlight**. Select as many words or sentences as you want to keep, then click **Save highlights** to save them together. Highlights appear when you reopen the same lesson.

When AI is configured, it can suggest relevant GeeksforGeeks articles. StudieBerry checks the suggested pages from the server and displays available links under **Study more on GeeksforGeeks**. Lessons open while the links are being checked.

When AI is unavailable, you can open saved classrooms and generate built-in study plans for their lessons.

Use **Archive classroom** to put a course aside. Its lessons remain readable, and its study history stays on your dashboard. To resume, open **Dashboard → Archived**, select the classroom, and click **Restore classroom**. After a quiz, the feedback links take you to the lessons for questions you missed.

Use **Delete draft** to discard a generated preview. Use **Delete course** on an added custom classroom to permanently remove its lessons, progress, quiz results, and reminders. Both options ask you to confirm.

## Read your dashboard

**Weekly activity** shows the last seven days in India time below the study journal. Each bar represents one day and uses colored sections to show how many lessons you completed in each subject. Open **View activity counts** for the exact totals and subject breakdown. **My classrooms** still shows overall course progress. After your first quiz attempt, **Quiz results** shows the latest score for each quiz you’ve taken. Expand a result to see up to ten recent attempts, including attempts below the pass mark.

## Keep a Study Journal

Open **Study Journal** from the sidebar or write a quick entry on the dashboard. Choose a date to open its notebook at the earliest saved entry. Use the arrows at the edges of the notebook to turn pages or select an entry directly from the monthly **Entries** list. Select **New entry** to add another page to a date that already has notes. The editor supports an optional title, bold, italic, and bullet lists. Use the month arrows to find earlier dates and **Today** to return to the current date in India time. The journal uses the same account and database as classroom progress.

For a saved note dated today or later, choose **Set reminder** next to **Edit**, select an India time, and save. For today, pick a time later than the current time in India. StudieBerry emails the latest saved text of that note once on its diary date. Verify your email in **Account** and keep the backend running with email delivery configured. Use **Edit reminder** to change the time or remove a pending reminder.

## Accounts and email reminders

The dashboard opens after you sign in. To get started, select **Create an account** on the sign-in page. Creating an account keeps the classrooms and diary from your current guest session. Sign in to the same StudieBerry server from another browser to open that account's work. You can sign out from **Account**.

To recover an account, select **Forgot password?** on the sign-in page, enter the account email, and open the reset link from your inbox. Set a new password, then sign in again. A link expires after 30 minutes and works once. Resetting your password signs your account out on all devices and keeps your study data.

To send email, create or edit `.env` at the repository root. Use your mail provider's sender address and SMTP values. Keep the SMTP password in server configuration.

```dotenv
APP_BASE_URL=http://localhost:3000
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_FROM=studieberry@example.com
SMTP_USER=studieberry@example.com
SMTP_PASS=your-provider-smtp-password
```

Use the deployed HTTPS URL for `APP_BASE_URL` when other devices need to open the links. Port 587 uses STARTTLS, and port 465 uses implicit TLS. If you run a local SMTP test server, you can use its loopback host and port with empty `SMTP_USER` and `SMTP_PASS`.

1. Restart StudieBerry. Open **Account**, select **Send verification email**, then follow the link from your inbox and select **Confirm email**.
2. Open a classroom and use **Daily email reminder** to set a time in India time. The email includes the current saved study plan or a built-in plan for the next lesson.
3. Leave the StudieBerry backend running so it can send reminders. It checks every 30 seconds and stores delivery records in the database to avoid resending a successful reminder on the same day. If StudieBerry starts after the selected time, it can still send that day's reminder. Use **Turn off** to stop reminders for the classroom.

## Use NVIDIA's hosted developer API

1. Sign in to NVIDIA Build and use an NVIDIA Developer API key. [Nemotron 3.5 Super VL](https://build.nvidia.com/nvidia/nemotron-3.5-super-vl-120b-a12b)
2. Add `NVIDIA_API_KEY=your_nvidia_key` to your existing `.env` next to `package.json`, or set it as a secret on your deployment. Restart StudieBerry.
3. Generate a study plan or a custom classroom. StudieBerry defaults to `nvidia/nemotron-3.5-super-vl-120b-a12b` and validates its lesson and study-plan responses before saving.

To use another active NVIDIA chat model, set `NVIDIA_MODEL` to the exact `model` value from its NVIDIA Build API example and restart StudieBerry. HTTP 410 means the configured endpoint has been retired.

NVIDIA developer access is subject to your account's available quota and terms. The backend needs HTTPS access to `integrate.api.nvidia.com`. A configured NVIDIA key takes priority over OpenRouter, Ollama, and OpenAI. [NVIDIA API catalog](https://build.nvidia.com/)

## Use the hosted Muse Ember free model

1. Create an API key in OpenRouter. [OpenRouter API keys](https://openrouter.ai/settings/keys)
2. Add `OPENROUTER_API_KEY=your_openrouter_key` to your existing `.env` next to `package.json`. For deployment, set it as a secret on the backend host. Keep the key private.
3. Restart StudieBerry and select **Generate study plan** in a classroom or **Generate course** for a custom subject. Plans returned by the model are marked **AI-generated plan**.

Leave `NVIDIA_API_KEY` empty to select OpenRouter. StudieBerry uses `meta/muse-ember-1.1:free` with a zero-price routing limit. The OpenRouter key takes priority over Ollama and OpenAI settings. Students use a browser, and requests share the server's OpenRouter quota. The backend needs HTTPS access to `openrouter.ai`. [Muse Ember 1.1 free route](https://openrouter.ai/meta/muse-ember-1.1:free) · [OpenRouter rate limits](https://openrouter.ai/docs/api/reference/limits)

## Use a free local AI model

1. Install [Ollama for Windows](https://ollama.com/download/windows), then run `ollama pull qwen2.5:1.5b` in a terminal. Keep Ollama running.
2. Leave `NVIDIA_API_KEY` and `OPENROUTER_API_KEY` empty and add the following to your existing StudieBerry `.env` next to `package.json`. If you’re setting up a fresh copy, first copy `.env.example` to `.env`.

   ```dotenv
   OLLAMA_MODEL=qwen2.5:1.5b
   OLLAMA_BASE_URL=http://127.0.0.1:11434
   ```

3. Restart StudieBerry, open a classroom, and select **Generate study plan**. A successful model response shows **AI-generated plan**. After the initial model download, Ollama can generate plans on your computer without an AI API key or per-request fee.

For a hosted release, run Ollama on the StudieBerry server or on a private service the backend can reach. Set `OLLAMA_BASE_URL` to that service's internal URL. Users can generate plans from their browsers with the server's shared model. Keep Ollama's API on loopback or a private network.

## Configure OpenAI instead

Leave `NVIDIA_API_KEY`, `OPENROUTER_API_KEY`, and `OLLAMA_MODEL` empty and set `OPENAI_API_KEY` and `OPENAI_MODEL` in the server configuration. Choose a Responses API model that supports structured outputs. The provider's billing is separate from a ChatGPT subscription. Restart StudieBerry after changing the configuration.

StudieBerry validates lesson IDs and time allocations before saving any AI plan. With no AI provider configured, or if the model is unavailable, times out, or sends invalid output, the classroom shows a **Built-in plan**.

## Checks and demo

```sh
npm run lint
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

To use an installed Chromium, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to its absolute path. To enable the SQLite import integration test in `npm test` and run `npm run test:e2e` against PostgreSQL, set `TEST_DATABASE_URL` to a direct connection to a dedicated test database with permission to create schemas. The tests create and drop isolated schemas. Without that setting, the import integration test is skipped and the browser suite uses in-memory SQLite. The browser suite runs with live AI and SMTP disabled.

1. Open **Explore courses**, start Python, and enter a goal and a study time.
2. Generate a study plan, open a lesson, and mark it complete.
3. Take the quiz. Score at least two out of three and review the feedback.
4. Open the dashboard and verify the lesson and quiz counts. Reload to check that the classroom persists.
5. Open a TNPSC classroom and show an exam note and its official syllabus link. These courses cover selected starter topics, and their quizzes contain original practice questions. The [syllabus review](docs/codex-evidence.md#tnpsc-syllabus-review) identifies the official sections used to check the topics.

## Structure and hosting

- `apps/web` contains the React interface and dashboard chart.
- `apps/api` contains the NestJS API, validated course content, SQLite and PostgreSQL persistence, and planner providers.
- `docs/codex-evidence.md` contains the Codex Evidence Pack, test results, and release checks.

For a hosted release, set `PORT` as required by the host. Set `DATABASE_URL` to use PostgreSQL, or leave it empty to use SQLite with `DATABASE_PATH` inside a persistent writable volume. Terminate HTTPS at the hosting proxy. Set `TRUST_PROXY=true` when the app sits directly behind one trusted proxy that supplies the forwarded protocol. `GET /api/health` checks the database connection. Keep the course and quiz definitions versioned with the app.

### PostgreSQL and Neon

Use Node.js 24 and PostgreSQL 14 or newer. Build with `npm ci && npm run build`, and start with `npm start`. Set `DATABASE_URL` in the backend host's private environment settings or in the root `.env` for local development. The Neon CLI may write `.env.local`. The start command reads `.env`. On startup the server applies its versioned schema, so the configured PostgreSQL role needs schema creation and migration permissions. A fresh installation can start with `DATABASE_URL` alone.

To keep existing data, rehearse with a SQLite backup and a dedicated, empty PostgreSQL development database. Verify sign-in, journal entries, course progress, quiz history, and reminders. For the final cutover, pause the SQLite-backed app and its reminder scheduler before taking the backup. Keep them paused through the import and switch so the two databases do not diverge. The SQLite command-line tool can make a consistent copy.

```sh
sqlite3 data/learnmate.sqlite ".backup 'data/studieberry-backup.sqlite'"
```

Set `IMPORT_DATABASE_URL` privately to the **direct** connection for the empty PostgreSQL destination. Run the importer after building the API and before starting the app on that destination.

```sh
npm run db:import-sqlite -- data/studieberry-backup.sqlite
```

The importer reads the backup without changing it, retains IDs and record order, and verifies row counts before committing. A failed import rolls back the copied rows. An occupied destination is rejected. After a successful import, set `DATABASE_URL` to the destination and start the app. Verify `/api/health` and check the migrated learner workflow before reopening to users. Keep the SQLite backup for recovery.

On Render, use `npm ci && npm run build` as the build command, `npm start` as the start command, and `/api/health` as the health check. Set `DATABASE_URL`, `APP_BASE_URL`, and any SMTP or AI settings as private environment variables. Timed reminders need a running backend and access to the configured mail provider.
