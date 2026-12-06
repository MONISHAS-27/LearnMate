# LearnMate AI development evidence

## Scope and decisions

The project was planned around a beginner's next study action. The user selected ten fixed subjects and approved runtime AI for study planning. The earlier project plan selected one shared course format, SQLite for a runnable release, and a built-in fallback for generation failures.

| Work | Prompt or requirement | Decision and evidence |
|---|---|---|
| Understand and plan | Build a basic course library and include an AI feature before the December 25 target. | Use three lessons and one quiz per subject. Use AI for individual study sessions based on reviewed lessons. |
| Implement | “Please implement the plan.” | Built the catalog, classroom flow, SQLite progress, seven-day activity, grading, and the two study-planner providers. |
| Test | Verify the core journey, restart persistence, access boundaries, India-time aggregation, and AI fallback. | A fresh indexed checkout passed `npm ci`, TypeScript checks, 10 HTTP and logic tests, the production build, and 2 Chromium scenarios. The CI workflow is configured to run those checks on GitHub. |
| Review | Confirm endpoint boundaries and learner-facing feedback. | Pre-submission responses exclude quiz answer keys, completion writes are idempotent, and fallback output is labeled. |

The exact workshop lifecycle names and submission template still need to be checked against the official workshop materials. The execution interface did not expose the selected reasoning-effort setting. Add the actual UI settings and any human review notes from the session before submission.

## Demo

Show the catalog, create a Python classroom, generate a plan, complete a lesson, and pass the quiz. Return to the dashboard and expand the activity counts. Open a TNPSC classroom to show a different kind of teaching content. Capture the live AI label only after a live provider call succeeds.

## Outstanding verification

- Run the live OpenAI provider with an authorized project key and accessible model. The cloud proxy denied `api.openai.com` during implementation.
- Check the current official TNPSC syllabus documents. The cloud proxy denied the official domain during implementation.
- Confirm the official Evidence Pack and submission requirements from the workshop material.
