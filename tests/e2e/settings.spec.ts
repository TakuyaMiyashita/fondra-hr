import { test, expect } from '@playwright/test';

import { deleteInvitation } from './admin-api';

test.describe('設定', () => {
  test('displays settings page', async ({ page }) => {
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: '設定' })).toBeVisible();
  });

  test('shows organization name input', async ({ page }) => {
    await page.goto('/settings');
    await expect(page.locator('#org-name')).toBeVisible();
  });

  test('navigates to members page', async ({ page }) => {
    await page.goto('/settings');
    await page.getByRole('link', { name: 'メンバー' }).click();
    await expect(page).toHaveURL(/\/settings\/members/);
  });

  // **exact を付ける。** 保留中の招待があると1件ごとに
  // 「<メール> への招待を取り消す」ボタンが並び、部分一致では複数に当たる。
  const inviteButton = (page: import('@playwright/test').Page) =>
    page.getByRole('button', { name: '招待', exact: true });

  test('members page shows invite button', async ({ page }) => {
    await page.goto('/settings/members');
    await expect(inviteButton(page)).toBeVisible();
  });

  test('opens invite dialog', async ({ page }) => {
    await page.goto('/settings/members');
    await inviteButton(page).click();
    await expect(page.locator('#invite-email')).toBeVisible();
  });

  /**
   * メールは送っていないので、画面に出るリンクが相手に渡す唯一の手段になる。
   * 以前は「招待を送信しました」と出るだけで、リンクはどこにも出ていなかった。
   */
  test('招待するとリンクが表示され、コピーしたリンクから受諾画面を開ける', async ({
    page,
    context,
    browser,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const email = `invite-link-${Date.now()}@example.com`;

    await page.goto('/settings/members');
    await page.waitForLoadState('networkidle');
    await inviteButton(page).click();
    await page.locator('#invite-email').fill(email);
    await page.getByRole('button', { name: '招待する' }).click();

    const dialog = page.getByRole('dialog', { name: '招待リンク' });
    const linkInput = dialog.getByRole('textbox', { name: 'リンク' });
    await expect(linkInput).toHaveValue(/\/invite\/[0-9a-f-]{36}$/);
    const link = await linkInput.inputValue();

    // 残すとメンバー管理画面に行が増え、他スペックのセレクタが曖昧になる。
    try {
      await dialog.getByRole('button', { name: 'コピー' }).click();
      await expect(page.getByText('招待リンクをコピーしました')).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);

      // 受け取った人は未ログインで開く。
      const guest = await browser.newContext({ storageState: { cookies: [], origins: [] } });
      const guestPage = await guest.newPage();
      await guestPage.goto(link);
      await expect(guestPage.locator('#password')).toBeVisible();
      await guest.close();

      // 閉じたあとでも、保留中の招待から同じリンクを出せる。
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await page.getByRole('button', { name: `${email} への招待リンクを表示` }).click();
      await expect(linkInput).toHaveValue(link);
    } finally {
      await deleteInvitation(link.split('/').pop()!);
    }
  });
});
