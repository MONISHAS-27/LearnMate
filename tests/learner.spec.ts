import { expect, test, type Page } from '@playwright/test';

async function createLearner(page: Page, email: string) {
  const response = await page.request.post('/api/auth/signup', { data: { email, password: 'test-password-2026' } });
  expect(response.status()).toBe(201);
}

test('prefills a custom subject from search and preserves the form when AI is unavailable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 });
  await createLearner(page, 'custom-course@example.test');
  await page.goto('/courses');
  const navigation = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(navigation.getByRole('link', { name: 'custom-course', exact: true })).toHaveAttribute('href', '/account');
  await page.getByRole('searchbox', { name: 'Search courses' }).fill('Digital photography');
  await expect(page.getByRole('heading', { name: 'No matching courses' })).toBeVisible();
  await page.getByRole('button', { name: 'Add custom subject' }).click();
  const form = page.getByRole('form', { name: 'Add custom subject' });
  await expect(form.getByLabel('Subject name')).toHaveValue('Digital photography');
  await form.getByLabel('What do you want to learn?').fill('Learn to photograph moving subjects');
  await form.getByLabel('Daily study time').selectOption('15');
  await form.getByRole('button', { name: 'Generate course' }).click();
  await expect(form.getByRole('alert')).toContainText('An AI provider must be configured');
  await expect(form.getByLabel('Daily study time')).toHaveValue('15');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('studies Python and sees persisted activity on the dashboard', async ({ page }) => {
  await createLearner(page, 'python@example.com');
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Learning dashboard' })).toBeVisible();
  const quizResults = page.getByRole('region', { name: 'Quiz results' });
  await expect(quizResults).toHaveCount(0);
  await expect(page.getByText('Quizzes passed', { exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Explore courses' }).click();
  await expect(page.getByRole('heading', { name: 'Explore courses' })).toBeVisible();
  await expect(page.locator('.course-card')).toHaveCount(10);
  await expect(page.locator('.course-card').getByText('Example course', { exact: true })).toHaveCount(10);
  await expect(page.locator('.course-card').getByText('3 lessons', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Start Python' }).click();
  await page.getByLabel('What do you want to learn?').fill('Write a short automation script');
  await page.getByRole('button', { name: 'Create classroom' }).click();
  const course = page.getByRole('region', { name: 'Complete study plan' });
  await expect(course.locator('svg text').filter({ hasText: 'Day 2' })).toContainText('Locked');
  const classroomUrl = page.url();
  await page.goto(classroomUrl + '/lessons/python-2');
  await expect(page.getByText('Finish the previous lessons to unlock this lesson.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Worked example' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Python roadmap' }).click();
  await page.getByRole('button', { name: 'Generate study plan' }).click();
  await expect(page.getByText('Built-in plan', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: /Variables and types/ }).click();
  await expect(page.getByRole('heading', { name: 'Worked example' })).toBeVisible();
  await page.getByRole('button', { name: 'Highlight', exact: true }).click();
  await page.locator('[data-highlight-block="explanation"]').evaluate((block) => {
    const node = block.firstChild!;
    const range = document.createRange();
    range.setStart(node, 2);
    range.setEnd(node, 10);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.getByRole('button', { name: 'Save highlights', exact: true }).click();
  await expect(page.locator('mark.lesson-highlight')).toHaveText('variable');
  await page.getByRole('button', { name: 'Highlight', exact: true }).click();
  await page.locator('[data-highlight-block="explanation"]').evaluate((block) => {
    const tail = block.lastChild as Text;
    const range = document.createRange();
    range.setStart(block, 0);
    range.setEnd(tail, tail.data.indexOf('.') + 1);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('lesson-highlight-draft')?.size)).toBe(1);
  const example = page.locator('[data-highlight-block="example"]');
  await example.scrollIntoViewIfNeeded();
  const word = await example.evaluate((block) => {
    const node = block.firstChild!;
    const range = document.createRange();
    range.setStart(node, 1);
    range.setEnd(node, 2);
    const rect = range.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  await page.mouse.dblclick(word.x, word.y);
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('lesson-highlight-draft')?.size)).toBe(2);
  await page.getByRole('button', { name: 'Save highlights', exact: true }).click();
  const highlightedSentence = 'A variable is a name bound to a value.';
  await expect(page.locator('mark.lesson-highlight')).toHaveText([highlightedSentence, 'minutes']);
  await page.reload();
  await expect(page.locator('mark.lesson-highlight')).toHaveText([highlightedSentence, 'minutes']);
  await page.getByRole('button', { name: 'Mark complete and continue' }).click();
  await expect(page.getByRole('heading', { name: 'Conditions and loops' })).toBeVisible();
  await page.getByRole('link', { name: 'Python roadmap' }).click();
  await page.getByRole('link', { name: 'Take quiz' }).click();
  await page.getByRole('radio', { name: '"123"', exact: true }).check();
  await page.getByRole('radio', { name: '1, 2, 3', exact: true }).check();
  await page.getByRole('radio', { name: 'result = 0', exact: true }).check();
  await page.getByRole('button', { name: 'Submit quiz' }).click();
  await expect(page.getByText('1/3 correct · Keep practicing')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Review Variables and types' })).toHaveAttribute('href', /\/lessons\/python-1$/);
  await expect(page.getByRole('link', { name: 'Review Conditions and loops' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByRole('radio', { name: '15', exact: true }).check();
  await page.getByRole('radio', { name: '1, 2, 3', exact: true }).check();
  await page.getByRole('radio', { name: 'return result', exact: true }).check();
  await page.getByRole('button', { name: 'Submit quiz' }).click();
  await expect(page.getByText('3/3 correct · Passed')).toBeVisible();
  await page.getByRole('link', { name: 'View dashboard' }).click();
  await page.reload();
  await expect(page.getByText('1 of 3 lessons · Quiz 3/3')).toBeVisible();
  await page.getByText('View activity counts').click();
  const latest = page.getByRole('table', { name: 'Weekly activity' }).locator('tbody tr').last();
  await expect(latest.getByRole('cell')).toHaveText(['1', 'Python 1']);
  await expect(page.getByRole('heading', { name: 'Classrooms by status' })).toHaveCount(0);
  await quizResults.getByText('Python', { exact: true }).click();
  const marks = quizResults.getByRole('table', { name: 'Python quiz marks' }).locator('tbody tr');
  await expect(marks).toHaveCount(2);
  await expect(marks.first().getByRole('cell').last()).toHaveText('Below pass');
  await expect(marks.last().getByRole('cell')).toHaveText([/\S/, '3/3', 'Passed']);

  await page.getByRole('link', { name: 'Explore courses' }).click();
  await page.getByRole('button', { name: 'Start Java', exact: true }).click();
  await page.getByLabel('What do you want to learn?').fill('Learn Java classes');
  await page.getByRole('button', { name: 'Create classroom' }).click();
  await expect(page).toHaveURL(/\/classrooms\/[^/]+$/);
  await expect(page.getByRole('heading', { name: 'Java', exact: true })).toBeVisible();
  const javaPath = new URL(page.url()).pathname;
  const completion = await page.request.put(`/api${javaPath}/lessons/java-1/completion`, { data: {} });
  await expect(completion).toBeOK();
  await page.getByRole('link', { name: 'Courses', exact: true }).click();
  const courseNames = page.locator('.course-card h2');
  await expect(courseNames.nth(0)).toHaveText('Java');
  await expect(courseNames.nth(1)).toHaveText('Python');
  await page.goto('/');
  await expect(page.locator('.stat').filter({ hasText: 'Subjects enrolled' }).locator('strong')).toHaveText('2');
  await expect(quizResults.getByText('Python', { exact: true })).toBeVisible();
  await expect(quizResults.getByText('Java', { exact: true })).toHaveCount(0);
  const activity = page.getByRole('region', { name: 'Weekly activity' });
  await expect(activity.locator('.recharts-bar-rectangle')).toHaveCount(2);
  await activity.getByText('View activity counts').click();
  await expect(latest.getByRole('cell').first()).toHaveText('2');
  await expect(latest.getByRole('cell').last()).toContainText('Java 1');
  await expect(latest.getByRole('cell').last()).toContainText('Python 1');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('collapses and restores the sidebar across pages and viewport sizes', async ({ page }) => {
  await createLearner(page, 'sidebar-toggle@example.com');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const navigation = page.locator('#main-navigation');
  const content = page.getByRole('main');
  const close = page.getByRole('button', { name: 'Close sidebar', exact: true });
  const open = page.getByRole('button', { name: 'Open sidebar', exact: true });
  await expect(close).toHaveAttribute('aria-expanded', 'true');
  await expect(navigation).toBeVisible();
  const expandedWidth = await content.evaluate((element) => element.getBoundingClientRect().width);

  await close.focus();
  await close.press('Enter');
  await expect(open).toBeFocused();
  await expect(open).toHaveAttribute('aria-expanded', 'false');
  await expect(navigation).toBeHidden();
  await expect.poll(() => content.evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThan(expandedWidth);

  await page.getByRole('link', { name: 'Explore courses' }).click();
  await expect(page.getByRole('heading', { name: 'Explore courses' })).toBeVisible();
  await expect(navigation).toBeHidden();
  await page.reload();
  await expect(open).toBeVisible();
  await expect.poll(() => content.evaluate((element) => element.getBoundingClientRect().width)).toBe(1440);

  await open.click();
  await expect(navigation.getByRole('link', { name: 'Courses', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect.poll(() => content.evaluate((element) => element.getBoundingClientRect().width)).toBe(expandedWidth);

  await page.setViewportSize({ width: 320, height: 800 });
  await close.click();
  await expect(navigation).toBeHidden();
  await open.click();
  await expect(navigation).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('finds a course and updates, archives, and restores a classroom on mobile', async ({ page }) => {
  await createLearner(page, 'classroom@example.com');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/courses');
  await page.getByRole('button', { name: 'Programming' }).click();
  await page.getByRole('searchbox', { name: 'Search courses' }).fill('TNPSC');
  await expect(page.getByText('No matching courses')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.locator('.course-card')).toHaveCount(10);
  await page.getByRole('searchbox', { name: 'Search courses' }).fill('python');
  await expect(page.locator('.course-card')).toHaveCount(1);

  await page.getByRole('button', { name: 'Start Python' }).click();
  await page.getByLabel('What do you want to learn?').fill('Learn simple automation');
  await page.getByRole('button', { name: 'Create classroom' }).click();
  await page.getByRole('button', { name: 'Generate study plan' }).click();
  await expect(page.getByText('Built-in plan', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Edit settings' }).click();
  await expect(page.getByLabel('What do you want to learn?')).toHaveValue('Learn simple automation');
  await page.getByLabel('What do you want to learn?').fill('Practice Python loops');
  await page.getByLabel('Daily study time').selectOption('15');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Classroom settings saved.')).toBeVisible();
  await expect(page.getByText('15 minutes per day')).toBeVisible();
  await expect(page.getByText('Built-in plan', { exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: /Variables and types/ }).click();
  await page.getByRole('button', { name: 'Mark complete and continue' }).click();
  await expect(page.getByRole('heading', { name: 'Conditions and loops' })).toBeVisible();
  await page.getByRole('link', { name: 'Python roadmap' }).click();
  await page.getByRole('button', { name: 'Generate study plan' }).click();
  await expect(page.getByRole('link', { name: 'Open lesson' }).first()).toHaveAttribute('href', /\/lessons\/python-2$/);

  await page.getByRole('button', { name: 'Archive classroom' }).click();
  await expect(page.getByRole('heading', { name: 'Classroom archived' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('link', { name: 'Dashboard', exact: true }).last().click();
  await expect(page.getByText('No current classrooms')).toBeVisible();
  await page.getByRole('button', { name: 'Archived', exact: true }).click();
  await page.getByRole('link', { name: 'Python', exact: true }).click();
  await page.getByRole('button', { name: 'Restore classroom' }).click();
  await expect(page.getByText('Classroom restored.')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Practice Python loops')).toBeVisible();
  await expect(page.getByText('1 of 3 lessons complete')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open lesson' }).first()).toHaveAttribute('href', /\/lessons\/python-2$/);
});

test('opens an exam lesson on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/courses');
  await page.getByRole('button', { name: 'Exam preparation' }).click();
  await expect(page.locator('.course-card')).toHaveCount(3);
  await page.getByRole('button', { name: 'Start TNPSC Group IV', exact: true }).click();
  await page.getByLabel('What do you want to learn?').fill('Review General Studies basics');
  await page.getByLabel('Daily study time').selectOption('15');
  await page.getByRole('button', { name: 'Create classroom' }).click();
  await page.getByRole('link', { name: /General Studies orientation/ }).click();
  await expect(page.getByRole('link', { name: 'TNPSC official syllabus index' }))
    .toHaveAttribute('href', 'https://www.tnpsc.gov.in/English/syllabus.html');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('pages through saved notebook notes and keeps editing and reminders available', async ({ page }) => {
  await createLearner(page, 'diary@example.com');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const diary = page.getByRole('region', { name: 'Study Journal' });
  const savedNote = diary.getByRole('article', { name: 'Saved note' });
  const previousPage = diary.getByRole('button', { name: 'Previous page' });
  const nextPage = diary.getByRole('button', { name: 'Next page' });
  const current = diary.locator('button[aria-current="date"]');
  const selected = diary.locator('.diary-day[aria-pressed="true"]');
  const month = diary.locator('#diary-month-heading');
  const originalMonth = await month.textContent();
  const first = 'Today I completed the first chapter in Java.\nNext, I will practise loops.';
  await diary.getByRole('textbox', { name: 'Add a note' }).fill(first);
  await diary.getByRole('button', { name: 'Save entry' }).click();
  await expect(current).toHaveAttribute('data-level', '1');
  await expect(savedNote).toHaveText(first);
  await expect(diary.getByRole('group', { name: 'Notebook pages' }).getByRole('button')).toHaveCount(0);
  await diary.getByRole('button', { name: 'New entry' }).click();
  await diary.getByRole('textbox', { name: 'Add a note' }).fill('I also reviewed variables.');
  await diary.getByRole('button', { name: 'Save entry' }).click();
  await expect(current).toHaveAccessibleName(/2 notes$/);
  await expect(current).toHaveAttribute('data-level', '2');
  await expect(diary.getByText('Page 2 of 2', { exact: true })).toBeVisible();
  await expect(savedNote).toHaveText('I also reviewed variables.');
  await expect(nextPage).toHaveCount(0);
  await expect(diary.getByRole('button', { name: 'Set reminder' })).toBeVisible();
  await previousPage.click();
  await expect(diary.getByText('Page 1 of 2', { exact: true })).toBeVisible();
  await expect(savedNote).toHaveText(first);
  await expect(previousPage).toHaveCount(0);
  await expect(nextPage).toBeFocused();
  await nextPage.press('Enter');
  await expect(savedNote).toHaveText('I also reviewed variables.');
  await expect(previousPage).toBeFocused();

  await current.focus();
  await current.press('ArrowLeft');
  await diary.getByRole('textbox', { name: 'Add a note' }).fill('Reviewed Java yesterday.');
  await diary.getByRole('button', { name: 'Save entry' }).click();
  await expect(diary.getByText('Reviewed Java yesterday.')).toBeVisible();
  await expect(diary.getByRole('button', { name: 'Set reminder' })).toHaveCount(0);
  await diary.getByRole('button', { name: 'Today', exact: true }).click();

  await current.focus();
  await current.press('ArrowRight');
  await expect(selected).toBeFocused();
  await expect(savedNote).toHaveCount(0);
  await diary.getByRole('textbox', { name: 'Add a note' }).fill('Review the Java chapter tomorrow.');
  await diary.getByRole('button', { name: 'Save entry' }).click();
  await diary.getByRole('button', { name: 'Set reminder' }).click();
  await expect(diary.getByText('Email delivery is unavailable until SMTP is configured.')).toBeVisible();
  await diary.getByRole('button', { name: 'Cancel', exact: true }).click();
  await diary.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(savedNote).toHaveText(first);
  await diary.getByRole('button', { name: 'Edit note' }).click();
  await expect(diary.getByRole('textbox', { name: 'Edit note' })).toHaveText(first.replace('\n', ''));
  await diary.getByRole('textbox', { name: 'Edit note' }).fill('Finished the Java chapter and ran the example.');
  await diary.getByRole('button', { name: 'Save entry' }).click();
  await expect(diary.getByText('Note updated.')).toBeVisible();

  await page.reload();
  await expect(current).toHaveAttribute('data-level', '2');
  await expect(savedNote).toHaveText('Finished the Java chapter and ran the example.');
  await nextPage.click();
  await expect(savedNote).toHaveText('I also reviewed variables.');
  await diary.getByRole('button', { name: 'Previous month' }).click();
  await expect(month).not.toHaveText(originalMonth ?? '');
  await diary.getByRole('button', { name: 'Next month' }).click();
  await expect(month).toHaveText(originalMonth ?? '');
  await expect(current).toHaveAccessibleName(/2 notes$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('opens the journal from the sidebar and saves formatted entries', async ({ page }) => {
  await createLearner(page, 'journal@example.com');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Small bites, Big shine' })).toBeVisible();
  const navigation = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(navigation.getByRole('link').last()).toHaveAttribute('href', '/account');
  await navigation.getByRole('link', { name: 'Study Journal' }).click();
  await expect(page).toHaveURL(/\/journal$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Study Journal' })).toBeVisible();
  await expect(navigation.getByRole('link', { name: 'Study Journal' })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.diary-day[aria-current="date"]')).toContainText('Today');

  await page.getByLabel('Entry title').fill('Revision notes');
  const editor = page.getByRole('textbox', { name: 'Add a note' });
  const bold = page.getByRole('button', { name: 'Bold', exact: true });
  const italic = page.getByRole('button', { name: 'Italic', exact: true });
  await bold.click();
  await editor.pressSequentially('Key idea');
  await bold.click();
  await editor.press('Enter');
  await italic.click();
  await editor.pressSequentially('Review tomorrow');
  await italic.click();
  await editor.press('Enter');
  await page.getByRole('button', { name: 'Bullet list', exact: true }).click();
  await editor.pressSequentially('Try an example');
  await expect(editor.locator('strong')).toHaveText('Key idea');
  await expect(editor.locator('em')).toHaveText('Review tomorrow');
  await expect(editor.locator('[data-list="bullet"]')).toContainText('Try an example');
  await page.getByRole('button', { name: 'Save entry' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Note saved.' })).toBeVisible();
  await page.getByRole('button', { name: 'New entry' }).click();
  await page.getByRole('textbox', { name: 'Add a note' }).fill('Second note for the same day');
  await page.getByRole('button', { name: 'Save entry' }).click();
  await expect(page.getByText('Page 2 of 2', { exact: true })).toBeVisible();
  await page.reload();
  const index = page.getByRole('region', { name: 'Entries' });
  await index.getByRole('button', { name: /Second note/ }).click();
  await expect(page.getByText('Page 2 of 2', { exact: true })).toBeVisible();
  await index.getByRole('button', { name: /Revision notes/ }).click();
  const savedNote = page.getByRole('article', { name: 'Saved note' });
  await expect(savedNote.locator('strong')).toHaveText('Key idea');
  await expect(savedNote.locator('[data-list="bullet"]')).toContainText('Try an example');
  await page.getByRole('button', { name: 'Edit note' }).click();
  const reopened = page.getByRole('textbox', { name: 'Edit note' });
  await expect(page.getByLabel('Entry title')).toHaveValue('Revision notes');
  await expect(reopened.locator('strong')).toHaveText('Key idea');
  await expect(reopened.locator('em')).toHaveText('Review tomorrow');
  await expect(reopened.locator('[data-list="bullet"]')).toContainText('Try an example');
});

test('requires sign-in for the dashboard and preserves guest notes on sign-up', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const day = new Intl.DateTimeFormat('en-CA', { dateStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date());
  const note = 'Practised Java before creating my account.';
  const saved = await page.request.post(`/api/diary/${day}`, { data: { note } });
  expect(saved.status()).toBe(201);
  await page.goto('/');
  await expect(page).toHaveURL(/\/signin$/);
  await expect(page.getByRole('link', { name: 'Dashboard', exact: true })).toHaveCount(0);
  const diary = page.getByRole('region', { name: 'Study Journal' });
  await expect(diary).toHaveCount(0);

  await page.getByRole('link', { name: 'Create an account' }).click();
  const signup = page.getByRole('region', { name: 'Create your account' });
  const navigation = page.getByRole('navigation', { name: 'Main navigation' });
  await signup.getByLabel('Display name (optional)').fill('Java Learner');
  await signup.getByLabel('Email address').fill('learner@example.com');
  await signup.getByLabel('Password', { exact: true }).fill('test-password-2026');
  await signup.getByLabel('Confirm password', { exact: true }).fill('different-password');
  await signup.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(signup.getByRole('alert')).toHaveText('The passwords do not match.');
  await signup.getByLabel('Confirm password', { exact: true }).fill('test-password-2026');
  await signup.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Your account' })).toBeVisible();
  await expect(page.getByText('learner@example.com')).toBeVisible();
  const accountLink = navigation.getByRole('link', { name: 'Java Learner', exact: true });
  await expect(accountLink).toBeVisible();
  await expect(accountLink).toHaveText('Java Learner');
  await page.getByLabel('Display name', { exact: true }).fill('தமிழ் Learner');
  await page.getByRole('button', { name: 'Save name', exact: true }).click();
  await expect(navigation.getByRole('link', { name: 'தமிழ் Learner', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();

  const signin = page.getByRole('region', { name: 'Sign in to StudieBerry' });
  await expect(signin).toBeVisible();
  await expect(navigation.getByRole('link', { name: 'Sign in', exact: true })).toBeVisible();
  await page.goto('/');
  await expect(page).toHaveURL(/\/signin$/);
  await expect(diary).toHaveCount(0);
  await signin.getByLabel('Email address').fill('unregistered@example.test');
  await signin.getByLabel('Password', { exact: true }).fill('wrong-password');
  await signin.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(signin.getByRole('alert')).toHaveText('No account was found for this email on this StudieBerry server. Check your email or select Create an account.');
  await signin.getByLabel('Email address').fill('learner@example.com');
  await signin.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(signin.getByRole('alert')).toHaveText('The email or password is incorrect.');
  await signin.getByLabel('Password', { exact: true }).fill('test-password-2026');
  await signin.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(diary.getByText(note)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await page.getByRole('link', { name: 'Courses', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Explore courses' })).toBeVisible();
  await page.reload();
  await navigation.getByRole('link', { name: 'தமிழ் Learner', exact: true }).click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByLabel('Display name', { exact: true })).toHaveValue('தமிழ் Learner');
  expect((await page.request.post('/api/auth/signout', { data: {} })).status()).toBe(200);
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
  await expect(signin).toBeVisible();
  await expect(diary).toHaveCount(0);
});

test('toggles password visibility and opens password recovery on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 });
  await page.goto('/signin');
  const signin = page.getByRole('region', { name: 'Sign in to StudieBerry' });
  const password = signin.getByLabel('Password', { exact: true });
  await password.fill('example-password');
  await expect(password).toHaveAttribute('type', 'password');
  await signin.getByRole('button', { name: 'Show password' }).press('Enter');
  await expect(password).toHaveAttribute('type', 'text');
  await signin.getByRole('button', { name: 'Hide password' }).click();
  await expect(password).toHaveAttribute('type', 'password');
  await expect(password).toHaveValue('example-password');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  await signin.getByRole('link', { name: 'Create an account' }).click();
  const signup = page.getByRole('region', { name: 'Create your account' });
  const confirmation = signup.getByLabel('Confirm password', { exact: true });
  await signup.getByRole('button', { name: 'Show confirm password' }).click();
  await expect(confirmation).toHaveAttribute('type', 'text');
  await expect(signup.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'password');
  await signup.getByRole('link', { name: 'Sign in', exact: true }).click();

  await signin.getByRole('link', { name: 'Forgot password?' }).click();
  const forgot = page.getByRole('region', { name: 'Forgot your password?' });
  await expect(forgot.getByRole('alert')).toContainText('Password reset by email is unavailable');
  await expect(forgot.getByRole('button', { name: 'Send reset link' })).toBeDisabled();
  await forgot.getByRole('link', { name: 'Back to sign in' }).click();
  await expect(signin).toBeVisible();

  await page.goto('/reset-password');
  const reset = page.getByRole('region', { name: 'Reset your password' });
  await expect(reset.getByText('Open the reset link from your email, or request a new one.')).toBeVisible();
  await reset.getByRole('link', { name: 'Request a new link' }).click();
  await expect(forgot).toBeVisible();
});

test('disables password recovery for an unknown email until it is edited', async ({ page }) => {
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { account: null, mailConfigured: true } }));
  const requests: string[] = [];
  const missingAccountMessage = 'No account was found for this email on this StudieBerry server. Check your email address and try again.';
  await page.route('**/api/auth/forgot-password', async (route) => {
    const { email } = route.request().postDataJSON();
    requests.push(email);
    if (email === 'unknown@example.test') {
      await route.fulfill({ status: 404, json: { message: missingAccountMessage } });
    } else if (requests.length === 2) {
      await route.fulfill({ status: 503, json: { message: 'Password reset email is unavailable.' } });
    } else {
      await route.fulfill({ status: 200, json: {} });
    }
  });

  await page.goto('/forgot-password');
  const forgot = page.getByRole('region', { name: 'Forgot your password?' });
  const email = forgot.getByLabel('Email address');
  const send = forgot.getByRole('button', { name: 'Send reset link' });
  await email.fill('unknown@example.test');
  await send.click();
  await expect(forgot.getByRole('alert')).toHaveText(missingAccountMessage);
  await expect(send).toBeDisabled();
  await expect(email).toBeEditable();
  await email.press('Enter');
  expect(requests).toEqual(['unknown@example.test']);

  await email.fill('learner@example.test');
  await expect(forgot.getByRole('alert')).toHaveCount(0);
  await expect(send).toBeEnabled();
  await send.click();
  await expect(forgot.getByRole('alert')).toHaveText('Password reset email is unavailable.');
  await expect(send).toBeEnabled();
  await send.click();
  await expect(forgot.getByRole('status')).toContainText('Password reset requested.');
  expect(requests).toEqual(['unknown@example.test', 'learner@example.test', 'learner@example.test']);
});
