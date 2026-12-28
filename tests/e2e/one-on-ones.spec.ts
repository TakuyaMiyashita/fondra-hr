import { test, expect } from '@playwright/test';

import { readFileSync } from 'node:fs';

import { adminDelete, adminInsert } from './admin-api';
import { FIXTURES_FILE, type Fixtures } from './authorization-fixtures';

// 1on1 の登録には従業員が必要だが、他 spec の実行順に依存すると壊れやすいため、
// ここでは画面描画・ダイアログ・バリデーションまでを対象にしている。
test.describe('1on1記録', () => {
  test('displays one-on-one page', async ({ page }) => {
    await page.goto('/one-on-ones');
    // exact 指定がないと空状態の見出し「1on1記録がありません」にも部分一致する。
    await expect(page.getByRole('heading', { name: '1on1記録', exact: true })).toBeVisible();
  });

  test('shows empty state or record list', async ({ page }) => {
    await page.goto('/one-on-ones');
    const emptyHeading = page.getByRole('heading', { name: '1on1記録がありません' });
    const recordButton = page.getByRole('button', { name: '1on1を記録', exact: true });
    await expect(emptyHeading.or(recordButton).first()).toBeVisible();
  });

  test('opens the record dialog', async ({ page }) => {
    await page.goto('/one-on-ones');
    await openRecordDialog(page);

    await expect(page.getByRole('heading', { name: '1on1を記録' })).toBeVisible();
    await expect(page.locator('#oo-held-on')).toBeVisible();
    await expect(page.locator('#oo-notes')).toBeVisible();
  });

  test('validates required employee selection', async ({ page }) => {
    await page.goto('/one-on-ones');
    await openRecordDialog(page);

    await page.locator('#oo-held-on').fill('2026-06-01');
    await page.getByRole('button', { name: '記録', exact: true }).click();

    await expect(page.getByText('対象従業員を選択してください')).toBeVisible();
  });

  test('21件目以降も次のページで見られる', async ({ page }) => {
    const { orgId } = JSON.parse(readFileSync(FIXTURES_FILE, 'utf-8')) as Fixtures;
    const marker = `E2E-PAGING-${Date.now()}`;
    const [employee] = await adminInsert<{ id: string }[]>('employees', {
      org_id: orgId,
      employee_code: marker,
      full_name: marker,
    });

    try {
      await adminInsert(
        'one_on_ones',
        Array.from({ length: 21 }, (_, i) => ({
          org_id: orgId,
          employee_id: employee.id,
          interviewer_id: employee.id,
          held_on: `2001-01-${String(i + 1).padStart(2, '0')}`,
        })),
      );

      await page.goto('/one-on-ones');
      await page.waitForLoadState('networkidle');
      await page.getByLabel('氏名で検索').fill(marker);
      await expect(page.getByText('全 21 件中 1–20 件')).toBeVisible();

      // 実施日の新しい順なので、いちばん古い1件だけが2ページ目に残る。
      const oldest = page.getByText('2001-01-01', { exact: true });
      await expect(oldest).toHaveCount(0);
      await page.getByRole('button', { name: '次のページへ' }).click();
      await expect(oldest).toBeVisible();
      await expect(page.getByText('全 21 件中 21–21 件')).toBeVisible();
    } finally {
      await adminDelete(`one_on_ones?employee_id=eq.${employee.id}`);
      await adminDelete(`employees?id=eq.${employee.id}`);
    }
  });
});

// 空状態では見出し内の CTA、一覧表示時はヘッダーのボタンから開く。
async function openRecordDialog(page: import('@playwright/test').Page) {
  const emptyCta = page.getByRole('button', { name: '最初の1on1を記録' });
  if (await emptyCta.isVisible()) {
    await emptyCta.click();
  } else {
    await page.getByRole('button', { name: '1on1を記録', exact: true }).click();
  }
}
