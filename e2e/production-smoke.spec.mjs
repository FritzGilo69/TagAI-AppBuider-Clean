import { test, expect } from '@playwright/test';

test('production server serves the built TagAI application', async ({ page }) => {
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(page.locator('#root')).toBeVisible();
  await expect(page.locator('#root')).not.toBeEmpty();
  await expect(page.locator('body')).not.toContainText('Internal Server Error');
});

test('production health endpoint is reachable without exposing server internals to the page', async ({ request }) => {
  const response = await request.get('/api/health');
  expect(response.status()).toBe(200);
  const health = await response.json();
  expect(health.status).toBe('ok');
});

test('API routes reject requests without the injected session token', async ({ request }) => {
  const response = await request.post('/api/agent/tool', {
    data: { projectPath: '.', mode: 'Auto', tool: 'list_files', input: {} },
  });
  expect([401, 403]).toContain(response.status());
});
