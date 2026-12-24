# StudieBerry Codex Evidence Pack

## Scope and decisions

Beginners often know what they want to learn but have to find a roadmap, choose today’s task, and track progress across different tools. LearnMate brings those steps into one classroom. The user selected ten starter courses and approved runtime AI for study planning. The release uses one course format, SQLite persistence, and a built-in fallback for generation failures.

## Development lifecycle

The intermediate stage names below describe the work performed. Confirm the organizer’s exact stage labels and Evidence Pack format against the workshop starter kit. The public program page confirms the month-long challenge and directs participants to their invite and starter kit. [GeeksforGeeks Build with Codex](https://www.geeksforgeeks.org/build-with-codex)

| Stage | Prompt or requirement | Decision and evidence |
|---|---|---|
| Understand | Help beginners decide what to study and make progress in short sessions. | Defined the learner journey around one next lesson and a daily time budget. |
| Plan | Build a basic course library and include an AI feature. | Selected ten courses, three lessons and a quiz per course, and a study planner grounded in the course content. |
| Design | Keep progress across visits and support a runnable release. | Chose React and NestJS, a single SQLite database, and a per-browser session. Defined a structured response for the optional AI provider. |
| Build | “Please implement the plan.” | Built the catalog, classrooms, study planner, lessons, quiz grading, and weekly activity in [the implementation commit](https://github.com/MONISHAS-27/geeksproject/commit/a9919ba70d23c6f6defd2e4216b361683ab52c4e). |
| Test | “verify the live LearnMate Study Planner” | Ran 10 automated tests and two Chromium scenarios. Tested OpenAI through the production build and verified its fallback, lesson link, and saved plan. |
| Review | Check endpoint boundaries, quiz feedback, and exam sources. | Reviewed all 30 lesson examples and keyed answers. Verified selected TNPSC topics against official PDFs. Automated tests cover answer visibility, classroom ownership, and idempotent progress. |
| Release | “ok do the project complete it” | Prepared a runnable ZIP with the production build, source, and demo evidence. [Public project repository](https://github.com/MONISHAS-27/geeksproject) |
| Automate | Make release checks repeatable. | GitHub Actions installs the lockfile, type-checks, tests, builds, and runs Chromium on pushes and pull requests. The implementation commit passed this workflow. [Verification workflow](../.github/workflows/ci.yml) |

## Model settings

The API planner used `gpt-4.1-mini` in the live verification attempt below. The Codex development interface did not expose a verifiable model and reasoning-effort record for the earlier work. Add those settings from the original sessions where they are visible.

## Demo

1. Open the catalog, create a Python classroom, set a 15-minute budget, and generate a plan. [Study plan in Chromium](demo/python-study-plan.png)
2. Open the first lesson, mark it complete, and pass the quiz. Return to the dashboard and expand the activity counts to see one lesson completion and one quiz pass. [Dashboard in Chromium with example data](demo/learning-dashboard.png)
3. Open a TNPSC Group IV classroom on a narrow screen and follow the official syllabus reference from a lesson. [Mobile lesson in Chromium](demo/tnpsc-mobile-lesson.png)

## TNPSC syllabus review

On December 6, 2026, the official syllabus index and all four referenced PDFs loaded successfully. The courses use selected topics from the syllabus and original quiz questions. Candidates should use the notification for their recruitment cycle to confirm the applicable exam scope. [TNPSC syllabus index](https://www.tnpsc.gov.in/English/syllabus.html)

| Course | Scope checked |
|---|---|
| Group IV | Tamil Nadu history and Sangam literature align with General Studies. Percentage calculations align with Aptitude and Mental Ability. [Group IV syllabus](https://www.tnpsc.gov.in/static_pdf/syllabus/10_%20General%20Studies_Comb.pdf) |
| Group II | Parliament and local government align with Indian Polity in the shared preliminary syllabus and the Group II mains syllabus. [Shared preliminary syllabus](https://www.tnpsc.gov.in/static_pdf/syllabus/7_General%20Studies_UG_std.pdf) · [Group II mains](https://www.tnpsc.gov.in/static_pdf/syllabus/469_Group%20II%20mains.pdf) |
| Group IIA | The inflation example introduces the shared preliminary syllabus’s economy and monetary-policy topics. Number series appear in preliminary reasoning and fit the Group IIA mains reasoning scope. [Shared preliminary syllabus](https://www.tnpsc.gov.in/static_pdf/syllabus/7_General%20Studies_UG_std.pdf) · [Group IIA mains](https://www.tnpsc.gov.in/static_pdf/syllabus/CCSE_Gr_IIA_583_Mains_Syllabus.pdf) |

## Live planner check on December 6, 2026

- Built commit `a9919ba70d23c6f6defd2e4216b361683ab52c4e` in Codex Cloud with Node.js 24. Dependency installation, type checks, all 10 automated tests, the production build, and both Chromium scenarios passed.
- In Chromium, created a Python classroom with a 15-minute budget and the goal “Write a short Python script that totals weekly study minutes.” The app returned HTTP 200 and displayed a **Built-in plan** with three steps totaling 15 minutes. The same plan loaded after a page reload, and **Open lesson** led to **Variables and types**.
- Repeated the provider call through the compiled planner with the same input. The configured model was `gpt-4.1-mini`, with strict JSON schema output, a maximum of 800 output tokens, `store: false`, a 12-second timeout, and zero SDK retries. The system instructions are recorded in the [planner source](../apps/api/src/planner.ts). The endpoint returned HTTP 429 with `insufficient_quota` and `credit_balance_exhausted`, which explains the fallback.
- Retried in a fresh app instance using the same Python goal and budget. The provider returned the same quota error during the browser request. Chromium again displayed and reloaded the saved three-step **Built-in plan**, and its lesson link opened **Variables and types**.

## Frontend and backend startup

The user asked to prepare both source trees after sharing a Windows terminal screenshot that showed `npm start` failing on Node.js 22.12.0. The shared API launcher enables the SQLite flag required by that version and applies environment proxy support when Node provides it. `npm run dev` served React and proxied the NestJS API on Node.js 22.12.0 and 24.22.3. Both Chromium scenarios passed with each runtime, and the Node.js 24 type checks, production build, and 10 automated tests passed.

## Classroom improvements on December 8, 2026

The user asked to improve LearnMate while leaving AI integration for later. Added catalog search, editable study goals and time budgets, a reversible archive, and links from missed quiz answers to the relevant lessons. SQLite adds the archive table to existing databases. Settings changes and new lesson completions clear stale plans while preserving completed lessons, quiz history, and first activity timestamps.

The test suite covers ownership, read-only archives, archive and restore across restarts, earlier database schemas, and an in-flight plan arriving after a settings change. Chromium covered quiz review links and the search, edit, archive, and restore workflow. The production UI fit at 320px and 1360px during inspection.

## Dashboard charts on December 8, 2026

The user requested a subject count, a separate progress chart for each subject, and a chart of quiz test marks. The dashboard reads the saved SQLite lesson and quiz records. The charts show cumulative lesson counts over seven days in India time and the latest ten quiz attempts per subject, including zero marks. The breakdown includes archived subjects so earlier progress remains visible. Every chart has exact values in a legend, table, or progress label.

The API tests cover earlier database schemas, India-time boundaries, attempts with the same timestamp, browser-session isolation, and subjects without attempts. Chromium verified separate charts for multiple subjects and the subject links. The production dashboard was inspected with example data at widths from 320px to 1440px. [Dashboard screenshot](demo/learning-dashboard.png)

## Study diary on December 8, 2026

The user asked for a day-wise calendar where a learner could save a note such as “today i completed first chapter in java” and click the date to read it in full. The dashboard now shows a monthly heatmap shaded by each date's note count. Learners can add and edit multiple notes per day. SQLite stores the note text under the browser session, and the month endpoint returns counts alone.

API tests verified browser-session isolation, previous database compatibility, date validation, multiline text, month counts, and persistence after restart. Chromium verified adding, editing, changing dates, and reopening notes. The calendar and note pane fit at widths from 320px to 1440px. [Study diary screenshot with example notes](demo/study-diary.png)

## Accounts and email reminders on December 8, 2026

The user asked for working sign-up and sign-in pages and “the reminder notification in mail for that plan.” LearnMate added accounts with salted scrypt password hashes, opaque sessions, email verification, and a per-classroom daily reminder. A new account keeps the browser's guest classroom and diary data. The scheduler uses India time, checks course progress before sending, and records attempts and successful delivery in SQLite.

API tests verified authorization, account persistence, email verification, retry behavior, and duplicate prevention across restarts. Chromium verified sign-up, sign-in, and preservation of the guest diary. A separate browser run used a local SMTP capture server to receive a verification link and a scheduled Java plan email, and verified turning reminders off. Real inbox delivery depends on the SMTP settings of the installation. [Sign-up screen](demo/sign-up.png) · [Reminder settings](demo/email-reminder.png)

## Dashboard sign-in on December 9, 2026

The user asked, “if user is not signin then dont show the app dashboard page.” The dashboard checks for an active account before rendering and sends signed-out visitors to the sign-in page. The dashboard API requires an authenticated session. Visitors can create an account from the sign-in page.

Type checks, the production build, 18 API tests, and five Chromium scenarios passed. The tests verified direct visits while signed out, dashboard access after sign-in, rejection of revoked sessions, and preservation of existing guest diary notes at sign-up.

## Node.js CI coverage on December 11, 2026

The user asked “can we do one commit here today”. The commit `Test LearnMate CI on Node 22 and 24` adds CI coverage for the minimum Node.js version supported by `7b1c49c`. On Node.js 22.12.0, Vitest needs `--experimental-sqlite` because it imports the database module directly. With the change applied on top of `5c665a9`, both Node.js 22.12.0 and 24.22.3 passed a clean dependency install, type checks, 18 API tests, the production build, and five Chromium scenarios in Codex Cloud. [Verification workflow](../.github/workflows/ci.yml)

## Password visibility and recovery on December 12, 2026

The user asked for a password visibility eye on sign-in and a forgot-password option that lets users reset their password. Sign-in, sign-up, and reset fields now have independent visibility buttons. Password recovery uses the existing SMTP settings and sends a one-time link that expires in 30 minutes. Resetting a password revokes the account's existing sessions and preserves study data.

The production build, type checks, 20 API tests, and six Chromium scenarios passed. API checks covered generic reset replies, link replacement and expiry, concurrent attempts, and session revocation. An additional Chromium run at 320px used a local SMTP capture server to open an actual reset email and verify the new password, blocked link reuse, and retained classroom.

## Local AI planner on December 12, 2026

The user asked, “next step we have to connect the free ai.” LearnMate can now send study-plan requests to a local or private Ollama server. The documented Windows setup uses `qwen2.5:1.5b` without a provider key or per-request fee. The request asks for three steps with equal time allocations and curriculum lesson IDs. Existing validation checks the focus lesson and total time before saving. The OpenAI configuration remains available, and an unavailable model produces a built-in plan.

Type checks, the production build, 23 API tests, and six Chromium scenarios passed. An additional production browser check used a local Ollama API test server. Chromium displayed and reloaded an **AI-generated plan**, then displayed a **Built-in plan** after the test server returned a model-not-found error. The Cloud network denied the model registry request, so the Qwen model itself was not run in this check.

## Custom subjects on December 12, 2026

The user approved adding custom subjects so learners can search for a topic outside the catalog and generate their own course and plan. Course search prefills the topic in the creation form. A signed-in learner provides a goal and daily budget. The configured AI returns three lessons, three practice questions, and three first-session tasks in one structured response. The server validates that response, assigns lesson IDs and minutes, and saves the course and plan together. Custom classrooms are private to the learner and appear in their dashboard and course search. [Course-generation prompt and schema](../apps/api/src/custom-course.ts)

Type checks, the production build, 26 API tests, and seven Chromium scenarios passed. API tests covered account isolation, hidden quiz answers, restart persistence, failed generation, and concurrent duplicate requests. A separate production browser check at 320px created a photography course using a local Ollama API test server, reopened the saved plan, found the course through search, and passed its quiz. The Cloud network blocked access to the Ollama model registry, so the Qwen model itself was not exercised.

## Hosted Muse Ember on December 12, 2026

The user asked how to connect Meta Muse Ember 1.1. LearnMate accepts a server-side `OPENROUTER_API_KEY` and sends structured requests to `meta/muse-ember-1.1:free`. The requests cap prompt, completion, and request prices at zero, require JSON-schema support, and use the existing plan and course prompts. The OpenRouter key takes priority when multiple providers are configured. [Provider implementation](../apps/api/src/ai.ts)

Type checks, the production build, 29 API tests, and seven Chromium scenarios passed. The API tests verified the free route for both generation flows, built-in plans for rate limits, and the absence of partial custom classrooms after provider failure. A production Chromium check used a local OpenRouter API test server to create a course, reopen its saved plan, and pass its quiz. The Cloud network blocked access to OpenRouter, so the live model was not exercised.

## Full course roadmaps and lesson sequence on December 12, 2026

The user asked for a full custom course, ordered lesson unlocking, visible lesson titles, and an ECharts flowchart. Custom generation now requests a 12-lesson path in four modules, with measurable outcomes and a capstone. The full plan allocates one daily session to each lesson. The roadmap shows every title, while the API withholds locked lesson material and rejects out-of-order completion. Existing three-lesson custom courses can be expanded in place, preserving their original lessons, completions, and quiz history. The expanded final quiz unlocks after all lessons are complete. [Course-generation prompt](../apps/api/src/custom-course.ts) · [ECharts flowchart](../apps/web/src/course-flowchart.tsx)

The production build, type checks, 30 API tests, and seven Chromium scenarios passed. A separate production Chromium run with a simulated Piano course checked the 12-session flowchart, click navigation, responsive layout at 320px and 1440px, and direct-link locking before and after completion. The AI generation tests used simulated responses.

## Course generation recovery and NVIDIA on December 12, 2026

After seeing an error generating a baking course, the user asked if LearnMate could use NVIDIA's free AI. Custom-course generation now validates two smaller requests for foundations and applied lessons, retries an incomplete draft once within the course deadline, and saves a classroom only after both drafts are valid. User-facing errors distinguish limits, access problems, timeouts, and invalid output. A server-side NVIDIA Developer API key selects hosted Nemotron 3 Super. [Course prompts](../apps/api/src/custom-course.ts) · [Provider code](../apps/api/src/ai.ts)

Type checks, the production build, 33 API tests, and seven Chromium scenarios passed. A separate production browser check used simulated NVIDIA responses to recover from a truncated draft, open the full 12-session flowchart, and verify that a later quota error left the form intact and saved no partial classroom. The Cloud network blocked access to the live NVIDIA endpoint.

## NVIDIA model retirement on December 12, 2026

The user reported HTTP 410 during custom-course creation and shared NVIDIA Build's deprecation screen for Nemotron 3 Super. LearnMate now defaults to Nemotron 3.5 Super VL using the full NVIDIA Build API ID. Operators can override it with `NVIDIA_MODEL`. HTTP 410 identifies a retired NVIDIA endpoint and directs the operator to update the model ID. [NVIDIA Build API reference](https://build.nvidia.com/nvidia/nemotron-3.5-super-vl-120b-a12b/apireference)

The production build, type checks, 35 API tests, and seven Chromium scenarios passed. Tests verified the new model ID, an explicit override, and an HTTP 410 response that leaves no partial classroom. A production browser run completed both custom-course drafts using the new ID with a simulated NVIDIA API. Cloud network access to the live NVIDIA endpoint was unavailable.

## Display names in navigation

The user asked to show the signed-in user's name in the top navigation. The account link now uses the saved display name. Learners can enter a name at sign-up or edit it on the account page. If the account has no saved name, the link shows the part of the email address before `@`.

The account tests checked that an existing database and session still work after the schema update and that saving a name requires sign-in. Chromium checked the name at sign-up, after editing, and after signing back in and reloading. An 80-character name fit in the header at 11 viewport widths from 320px to 1440px. The change was made on top of `8da62b4`.

## Progressive custom courses

The user asked to remove the three-minute course deadline, show the full set of topic and subtopic headings in a connected flowchart, and generate lesson content five at a time. The roadmap prompt chooses the scope from the subject and goal, and the server validates the parent references and heading order. Separate prompts write the requested lesson batch and three quiz questions drawn from different stages. [Course prompts and schemas](../apps/api/src/custom-course.ts) · [Flowchart](../apps/web/src/topic-flowchart.tsx)

The API tests exercised a 22-topic course through the final quiz, checked that retries preserve completed lessons, and verified an existing classroom could expand without losing its original lessons or quiz history. Chromium created a 23-topic painting roadmap and studied all five batches, including a three-lesson final batch. A simulated NVIDIA HTTP 504 reproduced the failed unlock and verified that the browser could retry and continue with its saved progress. The diagram fit within the page at widths from 320px to 1440px. The verification used a simulated NVIDIA API. The change was made on top of `8da62b4`.

## Detailed lessons generated individually

The user asked for more explanatory lessons across custom subjects and wanted setup topics grouped together. The roadmap prompt now plans around distinct learning outcomes and puts related basics into sections within a lesson. The lesson prompt asks for full explanations, labeled points, examples, and a way to check practice results. It calls out comparisons of types and techniques explicitly. The provider receives one lesson per request. Older classrooms can improve saved short lessons and replan the topics whose lessons have yet to be generated. [Roadmap and lesson prompts](../apps/api/src/custom-course.ts)

The API tests checked sequential unlocking, timeout retries, stable progress when updating older courses, and a quiz for a one-lesson course. Chromium verified an example with supplies, setup, and five individually explained types of paint on one page. It also verified generating the next lesson and reloading it. The check used a simulated provider response. These changes are based on `c23e766`.

## Course drafts and deletion

The user asked for generated courses to appear in Courses only after adding them to a classroom and for an option to delete them. A generated course opens in a private preview. **Add to classroom** makes the course visible in Courses and on the dashboard. The database migration keeps earlier classrooms visible. Drafts and added custom courses each have a delete confirmation. After confirmation, the server removes the custom course and its related study data in a transaction.

API checks cover draft persistence, ownership, adding a draft twice, deleting archived progress and reminders, and regenerating a previously deleted topic. The browser check used simulated AI to verify the preview, visibility before and after adding, cancelling deletion, and deleting both an added course and a draft. This work builds on `c23e766` and the detailed-lesson changes in the same checkout.

## Example course cards

The user asked to present the built-in subjects as examples and remove the “3 lessons” text. The Courses page labels all ten built-in cards **Example course**. The Chromium catalog check verifies both the labels and the absence of the old text.

## Preparing the next lesson in the background

The user asked LearnMate to prepare the next lesson while the learner reads the current one. Opening the current custom lesson starts a background request for the next lesson when needed. The generated lesson stays private until the learner completes the current lesson and selects **Unlock next lesson**. Unlocking uses the stored result or joins generation already in progress. The course settings and roadmap determine whether a prepared lesson can be reused.

API checks verified that the next lesson stays locked, repeat requests share the same generation, changed settings produce a fresh lesson, and a prepared lesson can be unlocked after restarting without an AI provider. Chromium verified that opening lesson one prepared lesson two, unlocking lesson two used the stored result, and opening lesson two started preparing lesson three. Both checks used simulated AI responses. This work builds on `bcf9341`.

## AI classrooms for catalog subjects

The user asked for **Start course** to use AI for built-in catalog subjects whenever generation is available. The catalog now opens the same draft, detailed lesson, and progress flow used for custom subjects. A generated catalog classroom is linked to its subject so Courses reopens that classroom after the learner adds it. An existing example classroom keeps its own progress. When there is no provider or course generation fails, LearnMate opens the example lessons. Generated exam courses carry the official syllabus reference and label the quiz questions as original practice.

The API checks covered an AI-generated Python draft alongside previously saved example progress, opening the same classroom after it was added, and example lessons with a failed or missing provider. Chromium verified the **Generate classroom** flow and the fallback message with simulated provider responses. This work builds on `bcf9341` and the background lesson preparation changes in the same checkout.

## Saved lesson highlights

The user asked for a pen tool to select text and save it as a highlight. Learners can select words or sentences in an unlocked lesson and save them. Highlights are stored for that lesson and classroom. LearnMate checks the selected text before saving and only displays the highlight where the saved text still matches.

The API checks verified private access, duplicate saves, persistence across a server restart, and saving text from an AI-generated lesson. Chromium highlighted a word, extended it to a full sentence, and showed the saved sentence after reloading. This work builds on `86d6390`.

A follow-up asked for several words or lines to stay marked before saving. The lesson now keeps earlier selections visible while the learner chooses more text. **Save highlights** saves all the selections together. Chromium checks that a sentence in the explanation and a word in the code example are visible before saving and remain highlighted after reloading. The follow-up builds on `7fc7018`.

## GeeksforGeeks further reading

The user asked for relevant GeeksforGeeks references at the bottom of lessons and confirmed that the AI should suggest them. New AI lessons save suggested URLs with the lesson. With a configured provider, older lessons can request suggestions in the background. LearnMate checks the article response and displays its page title. The original lesson opens independently of those checks.

The API tests used simulated GeeksforGeeks responses for an available article, a missing page, and a redirect outside GeeksforGeeks. Chromium checked that an available article appeared at the bottom of a lesson and a missing page stayed hidden. Live access to GeeksforGeeks from the Cloud workspace returned HTTP 403. The change builds on `86d6390` and the saved lesson highlights in the same checkout.

## Recently added courses

The user asked for newly added subjects at the top of Explore courses. Added classrooms now appear first, with the most recently added at the top. Newly published drafts are ordered by when the learner selects **Add to classroom**. The catalog keeps one card for each subject and applies search and category filters to the ordered list.

The API test publishes drafts in the opposite order from generation and checks that adding one twice keeps its original position. Chromium checks the card order after adding Java and Python. This work builds on `4b76f38`.

## Study diary note reminders

The user asked for a reminder beside **Edit** on a saved diary note. The note's calendar date is the delivery date. Learners can choose or change the time in India time before that date. The scheduler sends the latest saved text to the verified email address and records delivery in SQLite.

API tests cover future dates around midnight in India, note ownership, cancellation, the latest saved text, SMTP retry, and duplicate prevention across restarts. A Chromium smoke test used a capture mailer to verify scheduling, reopening, changing and removing the time, and delivery of the selected note. This work builds on `abd1837`.

The follow-up allows reminders later on the current India date. The server rejects the current minute and earlier times, and the browser uses the next India minute as the earliest choice. The API test verifies same-day scheduling, rescheduling, cancellation, and protection of sent reminders. A Chromium smoke test used a browser in a different time zone and a capture mailer to verify the picker, same-day delivery, and the cutoff at 23:59 India time. The follow-up builds on `e170bac`.

A later follow-up gives diary reminders five subject lines suggested by the user. Each note keeps the same subject when delivery retries. The email opens with a message from the learner's past self, includes the full saved note, and identifies LearnMate in the footer. The capture-mail test checks the subject and complete email text.

## Sign-in feedback on December 23, 2026

The user clarified, “not only empty if the mail is not matched it should tell”. Sign-in now tells learners when their email has no account on the current LearnMate server and directs them to **Create an account**. A wrong password still displays the original error. Both failures return HTTP 401.

Type checks, the production build, 45 API tests, and seven Chromium scenarios passed on top of `00f95fc`. The API tests covered unknown emails on empty and populated databases. Chromium checked the unknown-email message, a wrong password, and successful sign-in.

## Forgot Password feedback on December 23, 2026

The user asked Forgot Password to check “if that emil is present or not” before confirming the request. An unknown email now returns HTTP 404 and leaves the form open for corrections. A registered email can request a reset link, and the existing cooldown prevents duplicate sends.

Type checks, the production build, 45 API tests, and seven Chromium scenarios passed on top of `d2e5fdc`. A separate Chromium check used an in-memory mailer to verify that an unknown address triggered no email, then corrected the address in the same form and captured one reset link.

The user followed up with “Disable the send link button once no match is found”. The form disables **Send reset link** after the API returns HTTP 404, including keyboard submission attempts. Editing the email clears the error and enables another attempt. Temporary server failures still allow retries. A Chromium regression test simulates these responses and verifies the corrected email reaches the success state. On Node.js 24.22.3, npm installation, type checks, all 45 API tests, the production build, and all eight Chromium scenarios passed. This change builds on `f9ccc55`.

## StudieBerry rebrand on December 24, 2026

The user requested: “improve the ui with berrie based colors and style dont use fruits and only change the name to StudieBerry dont add themes now suggest image after confirming i will tell later”. The dashboard and shared UI use a single plum, raspberry, and lilac palette. The dashboard uses its existing book illustration. The rebrand covers the app, account screens, and notification emails. Existing cookie names and the default database path continue to support prior sessions and study data.

On top of commit `8da62b4`, the production build, type checks, 35 API tests, and seven Chromium scenarios passed. An additional Chromium check verified the brand, weekly activity chart, and calendar controls, and checked for horizontal overflow at 320, 390, 600, 768, and 1440 pixels. [Web styles](../apps/web/src/style.css)

After rebasing onto `ab4f31a`, the production build, type checks, 45 API tests, and eight Chromium scenarios passed. The browser check also confirmed that a long account display name fit in the header at the same viewport widths.

## Blush & Sage sidebar and Study Journal on December 24, 2026

The user approved the second mockup and asked to “implement the ui put the account in bottom of sidebar in banner add text as Small bites, Big shine”. The follow-up asked to “add quill editor like bold, itallic, pointers”. The dashboard and dedicated journal use a shared sidebar, folded-paper notebook banner, and pink, peach, and sage palette. The image prompt requested only the notebook artwork from the approved mockup with abstract paper shapes.

Quill supports bold, italic, and lists. The journal stores optional titles and formatting alongside the original plain text, which existing reminders continue to use. The monthly entries list follows the same session ownership as the existing diary. Existing databases add the optional journal fields without rewriting prior notes. [Journal editor](../apps/web/src/journal-editor.tsx)

On top of `7d07f62`, dependency installation, type checks, the production build, 46 API tests, and nine Chromium scenarios passed. The browser scenarios checked that a formatted entry reopens after refreshing `/journal`. A production layout check covered 320–1440px and verified the desktop account position, banner artwork, and journal toolbar.

## Notebook pages on December 24, 2026

The user requested “show each saved notes in notebook page first saved note in first page and add right arroe in edge to slide to next page which will show next notes”. The journal shows one saved note per page in save order for the selected date. The edge arrows turn pages, and the monthly entries list opens a specific note. Editing and reminders follow the visible note.

On top of `7009c4c`, dependency installation, type checks, the production build, 46 API tests, and nine Chromium scenarios passed. An additional production browser check verified formatted bullets, page order, focus, and layouts from 320 to 1440 pixels. [Journal UI](../apps/web/src/study-diary.tsx)

## Sidebar display name on December 24, 2026

The user requested “remove account word only show name”. The sidebar shows the signed-in display name beside the profile icon. The link opens the account page, and long names still truncate to fit the sidebar.

On top of `7009c4c` and the local notebook changes, type checks, the production build, 46 API tests, and nine Chromium scenarios passed. A separate browser check confirmed the visible name and account navigation on desktop and mobile.

## Handwritten notebook pages on December 24, 2026

The user asked to make the page arrows smaller, show only the right arrow on the first page, and make the letters sit on the lines in a handwritten font. The editor and saved notes use the locally bundled Caveat font. The saved page has cream paper, layered edges, and a folded corner. Each arrow appears only when there is a page in that direction. The visible arrow is smaller and retains a larger click target.

On top of `6a4f7ba`, type checks, the production build, 46 API tests, and nine Chromium scenarios passed. A separate browser check verified the text baselines against the ruled lines, the first, middle, and last page controls, keyboard focus, and layouts from 320 to 1440 pixels.

## Simplified dashboard on December 24, 2026

The user asked for a white page background and to “put study journal full width put the weekly activitiy below it remove classroom chart” and “combine all subjects in one bar with weekly period”. They also asked to show quiz results only after a quiz is taken. The sidebar, banner, and cards keep their existing color accents. One stacked bar per day shows the number of lessons completed for each subject. The classroom cards still show lifetime progress. The quiz section shows each attempted subject’s latest result and keeps its recent attempts available in a table.

The dashboard API now reports daily counts alongside cumulative progress. The first day excludes older completions even when the learner has progress from an earlier week. [Weekly chart](../apps/web/src/activity.tsx)

On top of `6a4f7ba` and the local journal and sidebar updates, type checks, the production build, 46 API tests, and nine Chromium scenarios passed. A separate browser check verified the white canvas, full-width journal, a seven-day chart with completions in four subjects, and conditional quiz results at widths from 320 to 1440 pixels.

## Collapsible sidebar on December 24, 2026

The user asked to “add option to close the sidebar it its closed dashboard and other page should responsize to that”. The shared layout releases the full sidebar column when closed and keeps the reopen control in a compact header. The browser remembers the choice across pages and reloads. A production browser check verified that the dashboard chart expands with the layout and that the preference carries to the journal.

On top of `6a4f7ba` and the local dashboard changes, dependency installation, type checks, the production build, 46 API tests, and ten Chromium scenarios passed. The new browser scenario checked keyboard toggling, layout width, navigation, and reload persistence.

## PR #13 browser test fix

The push and pull request workflows for `0f28199` failed in the same browser scenario. With classroom creation delayed, the Java heading matched the course catalog and the lesson completion request returned HTTP 404. The test now waits for the classroom route before sending the request. A Chromium check with the same delay confirmed HTTP 200 after navigation. [Failed pull request run](https://github.com/MONISHAS-27/StudieBerry/actions/runs/51511718582)

On Node.js 24.22.3, dependency installation, type checks, the production build, all 46 API tests, and all ten Chromium scenarios passed.

## Pastel dashboard cards and journal

The user requested “behind the calendar that study diary container add color and in kpi cards show colors each card in pastel color light pink, yellow, green”. The dashboard journal uses a peach surround. Subjects enrolled uses blush pink, Lessons completed uses butter yellow, and Quizzes passed uses sage green when a quiz has been attempted. The follow-up “dont add calendar background color” restored the calendar's original paper surface.

On top of `9f06c2e`, dependency installation, type checks, the production build, 46 API tests, and ten Chromium scenarios passed. A production browser check verified the card and journal colors, the white page background, and layouts from 320 to 1600 pixels. [Dashboard styles](../apps/web/src/style.css)

## Single-line dashboard banner subtitle

The user asked to show “Build a study plan that fits your day. Note it and Make it !!!” on one line. The dashboard banner gives the subtitle room to fit at desktop widths and lets it wrap on narrow screens. A production Chromium check verified one line at sampled widths from 620 to 1600 pixels, with the sidebar open and closed at 1600 pixels. The same check verified wrapping and no horizontal overflow at 320 and 390 pixels. This change builds on `1f4f07d`.

Dependency installation, type checks, the production build, all 46 API tests, and all ten Chromium scenarios passed.

## Reminder pickers and email subject

The user asked to “change the ui of time picker and date picker where reminder is there”. The journal reminder form shows the scheduled journal date and links it to the keyboard-enabled calendar. Journal and classroom reminders share a pastel 12-hour picker with hour and minute fields, step buttons, and AM/PM selection. The forms still save India time in 24-hour format. The follow-up replaces one of the rotating journal reminder email subjects with “You wrote it for a reason. Make it happen!”.

On top of `1f4f07d` and the dashboard banner changes, dependency installation, type checks, the production build, all 46 API tests, and all ten Chromium scenarios passed. A production browser check covered keyboard date navigation, noon and midnight conversion, today's earliest reminder time in India, scheduling and removing reminders, and layout at 320 and 390 pixels. A capture mailer verified the exact new subject and the saved note text.

## Neon setup

The user requested the setup documented at `https://neon.com/get-started/prompt.md` for project `wild-glade-32807157` in organization `org-damp-cake-55391826`. Neon CLI 9.23.0 ran with agent `codex` and generated the local Postgres configuration and dependencies. The CLI also installed the project-local Neon and Neon Postgres skills, wrote a project-scoped MCP configuration that uses OAuth, and pinned `production` in the ignored `.neon` file.

After the user connected the Neon plugin, it verified the organization, project, default branch, and `neondb` with a read-only query. The direct `DATABASE_URL` was saved in the ignored `.env` file with owner-only permissions. The Cloud workspace could not reach the database endpoint directly. The NestJS server still uses the SQLite persistence layer.

On top of `348d160`, a clean npm install, type checks including `neon.ts`, the production build, 46 API tests, and ten Chromium scenarios passed. The project-scoped MCP configuration contains the project ID and no credential.

## PostgreSQL migration verification

The user asked, “studieberry-postgres this branch have sqllite to postgres qsl changes complete the process of it analyze fully and complete”. On top of `c43af75`, the importer copies rows in batches, checks the backup schema and destination counts, and restarts the quiz identity inside the import transaction. PostgreSQL upgrades the quiz identity to 64-bit so it can retain SQLite IDs. Browser tests use a separate PostgreSQL schema on each run.

On Node.js 24 and PostgreSQL 18, type checks, the production build, all 47 API and migration tests, and two consecutive runs of all ten PostgreSQL-backed Chromium scenarios passed. The ten Chromium scenarios also passed with SQLite. A separate PostgreSQL run exercised 40 existing test cases and excluded six that edit SQLite fixtures directly. The import rehearsal verified rollback on an invalid foreign key, an older journal schema, continuity of an existing sign-in session, saved plans, exact quiz IDs, and reminder claims across two app instances. The built importer also imported a backup of the Cloud workspace's empty SQLite database, and the dev API connected to the PostgreSQL destination. Automated checks used provider stubs where applicable. The hosted database and its production data were outside this rehearsal.

The user asked “should merge in work branch”. The merge of `7d1f63c` into `work` at `f6ee103` kept the Study Journal capitalization and the latest reminder picker. Node.js 24 and PostgreSQL 18 checks passed the type checks, the production build, all 47 API and migration tests, and all ten Chromium scenarios. The PostgreSQL integration test reached its five-second timeout on the initial run and passed on rerun.

On PR #17 at `af8cae9`, the Node.js 22.12.0 job failed at `npm test`. The migration test reproduced the failure locally because that version's SQLite API does not implement `StatementSync.iterate()`. The importer now uses bounded queries that seek by row ID. All 47 tests passed locally on Node.js 22.12.0 and Node.js 24 with PostgreSQL 18.

## Pending checks

- Verify that the browser shows and saves an **AI-generated plan** once the configured OpenAI API project has available credits.
- Confirm the official stage labels, evidence format, and submission deadline from the workshop starter kit or invitation. The workshop materials supplied so far describe a public repository with `AGENTS.md`, an Evidence Pack, and either a live URL or a runnable release.
