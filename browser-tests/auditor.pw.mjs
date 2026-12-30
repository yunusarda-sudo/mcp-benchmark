import { expect, test } from '@playwright/test';

const tool = {
  name: 'lookup_widget',
  description: 'This tool allows you to look up a widget by its identifier.',
  inputSchema: {
    properties: { id: { type: 'string', description: 'Unique widget identifier.' } },
    required: ['id'],
  },
};
const json = JSON.stringify({ tools: [tool] });

test.beforeEach(async ({ page, baseURL }) => {
  // The site pulls a web font from Google; the audit itself is entirely local.
  // Block every external subresource so browser tests cannot call a live service.
  await page.route('**/*', route =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Paste JSON' })).toBeVisible();
  // Wait for the default example to finish initialization, not arbitrary time.
  await expect(page.locator('#audit-source-status')).toContainText('BetterStack MCP');
});

async function pasteTools(page, text = json) {
  await page.getByRole('button', { name: 'Paste JSON' }).click();
  const editor = page.getByRole('textbox', { name: 'MCP tool definition JSON' });
  await expect(editor).toBeFocused();
  await editor.fill(text);
  return editor;
}

async function expectAudit(page, source) {
  // Fixture has one missing root type and one verbose description. Its
  // independently known dimension scores are 70/70/100: 0.4*70 + 0.35*70
  // + 0.25*100 rounds to 78. Check the result changed from the default preset.
  await expect(page.locator('#audit-source-status')).toContainText(source);
  await expect(page.locator('#char-count')).toHaveText('1 tool');
  await expect(page.locator('#score-tqi')).toHaveText('78 / 100');
  await expect(page.locator('#score-grade')).toHaveText('B');
  await expect(page.locator('#findings-count')).toHaveText('2 issues');
  await expect(page.getByText('lookup_widget', { exact: true })).toBeVisible();
  await expect(page.locator('#findings-list').getByText('schema.root-type', { exact: true })).toBeVisible();
}

test('pasting a tool list updates score and findings; auto-fix updates the input and result', async ({ page }) => {
  const editor = await pasteTools(page);
  await expectAudit(page, 'Your JSON (pasted)');
  await page.getByRole('button', { name: 'Auto-fix schema issues' }).click();
  await expect(page.locator('#score-tqi')).toHaveText('96 / 100');
  await expect(page.locator('#score-grade')).toHaveText('A+');
  await expect(page.getByText('All 1 tool definition(s) pass every check.')).toBeVisible();
  await expect(page.locator('#findings-count')).toHaveText('0 issues');
  const fixed = JSON.parse(await editor.inputValue());
  expect(fixed.tools[0]).toEqual({
    ...tool,
    description: 'Look up a widget by its identifier.',
    inputSchema: { ...tool.inputSchema, type: 'object' },
  });
  await expect(page.getByRole('button', { name: 'Auto-fix schema issues' })).toBeDisabled();
});

test('malformed pasted JSON explains the error, clears the stale score, and recovers', async ({ page }) => {
  const editor = await pasteTools(page, '{"tools":');
  await expect(page.locator('#audit-source-status')).toContainText("Can't read this JSON:");
  await expect(page.locator('#json-error')).toBeVisible();
  await expect(page.locator('#json-error')).not.toHaveText('');
  await expect(page.locator('#result-body')).toBeHidden();
  await expect(page.locator('#char-count')).toHaveText('0 tools');

  await editor.fill(json);
  await expectAudit(page, 'Your JSON (pasted)');
  await expect(page.locator('#json-error')).toHaveText('');
});

test('uploading or dropping a JSON file audits its contents', async ({ page }) => {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Upload JSON' }).click();
  await (await chooser).setFiles({
    name: 'uploaded.json', mimeType: 'application/json', buffer: Buffer.from(json),
  });
  await expectAudit(page, 'uploaded.json (file)');

  const droppedTool = { ...tool, name: 'lookup_other_widget' };
  const dropped = JSON.stringify({ tools: [droppedTool] });
  const dataTransfer = await page.evaluateHandle(text => {
    const data = new DataTransfer();
    data.items.add(new File([text], 'dropped.json', { type: 'application/json' }));
    return data;
  }, dropped);
  const source = page.getByRole('region', { name: 'Audit an MCP server' });
  try {
    await source.dispatchEvent('dragenter', { dataTransfer });
    await expect(page.getByText('Drop tools.json to audit it')).toBeVisible();
    await source.dispatchEvent('drop', { dataTransfer });
    await expect(page.getByText('Drop tools.json to audit it')).toBeHidden();
    await expect(page.locator('#audit-source-status')).toContainText('dropped.json (file)');
    await expect(page.getByText('lookup_other_widget', { exact: true })).toBeVisible();
    await expect(page.getByText('lookup_widget', { exact: true })).toHaveCount(0);
    await expect(page.locator('#score-tqi')).toHaveText('78 / 100');
  } finally {
    await dataTransfer.dispose();
  }
});

test('the tabs support mouse switching and keyboard focus/navigation', async ({ page }) => {
  const tabs = page.getByRole('tablist', { name: 'Sections' });
  const audit = tabs.getByRole('tab', { name: 'Audit' });
  const leaderboard = tabs.getByRole('tab', { name: /^Leaderboard/ });
  const rules = tabs.getByRole('tab', { name: /^Rules/ });

  await leaderboard.click();
  await expect(leaderboard).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel', { name: /^Leaderboard/ })).toBeVisible();
  await expect(page.locator('#tab-auditor-content')).toBeHidden();
  await leaderboard.press('ArrowRight');
  await expect(rules).toBeFocused();
  await expect(rules).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel', { name: /^Rules/ })).toBeVisible();
  await expect(page.locator('#tab-leaderboard-content')).toBeHidden();
  await expect(page.getByRole('tabpanel', { name: /^Rules/ }).getByText('schema.root-type', { exact: true })).toBeVisible();

  await rules.press('Home');
  await expect(audit).toBeFocused();
  await expect(audit).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel', { name: 'Audit' })).toBeVisible();
  await expect(page.locator('#tab-rules-content')).toBeHidden();
});

test('the leaderboard loads the registry data and finds servers by tool name', async ({ page }) => {
  await page.getByRole('tab', { name: /^Leaderboard/ }).click();
  const rows = page.locator('#leaderboard-body tr');
  await expect(rows).toHaveCount(2);
  await expect(page.locator('#leaderboard-summary')).toContainText('Snapshot of 2026-01-02');

  await page.getByRole('textbox', { name: 'Search servers and tools' }).fill('plan_route');
  await expect(rows).toHaveCount(1);
  await rows.getByRole('button', { name: 'Route Server', exact: true }).click();
  await expect(page.locator('#modal-tools-list')).toContainText('plan_route');
});

test.describe('390px viewport', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('pasting still audits and the document fits the phone width', async ({ page }) => {
    await pasteTools(page);
    await expectAudit(page, 'Your JSON (pasted)');
    await expect.poll(() => page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
});
