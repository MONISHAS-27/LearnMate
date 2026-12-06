import { expect, test } from '@playwright/test';

test('studies Python and sees persisted activity on the dashboard', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Learning dashboard' })).toBeVisible();
  await page.getByRole('link', { name: 'Explore courses' }).click();
  await expect(page.getByRole('heading', { name: 'Explore courses' })).toBeVisible();
  await expect(page.locator('.course-card')).toHaveCount(10);
  await page.getByRole('button', { name: 'Start Python' }).click();
  await page.getByLabel('What do you want to learn?').fill('Write a short automation script');
  await page.getByRole('button', { name: 'Create classroom' }).click();
  await page.getByRole('button', { name: 'Generate study plan' }).click();
  await expect(page.getByText('Built-in plan', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: /Variables and types/ }).click();
  await expect(page.getByRole('heading', { name: 'Worked example' })).toBeVisible();
  await page.getByRole('button', { name: 'Mark complete and continue' }).click();
  await expect(page.getByRole('heading', { name: 'Conditions and loops' })).toBeVisible();
  await page.getByRole('link', { name: 'Python roadmap' }).click();
  await page.getByRole('link', { name: 'Take quiz' }).click();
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
  await expect(latest.getByRole('cell')).toHaveText(['1', '1']);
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
