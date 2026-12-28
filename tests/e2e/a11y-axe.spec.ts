import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';

import { test, expect, type Page } from '@playwright/test';

import { createInvitation, deleteInvitation } from './admin-api';
import { FIXTURES_FILE, type Fixtures } from './authorization-fixtures';
import type { Result } from 'axe-core';

/**
 * axe による横断検査。
 *
 * `accessible-names.spec.ts` が「名前があるか」だけを見るのに対し、
 * こちらはラベルの関連付け・aria の整合・重複 id といった標準ルールを見る。
 * 両方を残しているのは検出集合が違うためで、失敗時のメッセージは
 * 前者のほうが読みやすい（違反した HTML をそのまま出す）。
 *
 * **最大の目的はダイアログの中を見ること。** フォームは全てダイアログ /
 * シートの中にあり、`accessible-names.spec.ts` は開かないので未走査だった。
 */

/**
 * **除外を増やすときは、なぜ増やすのかをここに書くこと。**
 */
const DISABLED_RULES = [
  // 配色はスコープ内（ADR 0010 が ADR 0009 のスコープ判断を上書きした）。
  // それでもこのルールを外すのは、**axe が lab() を誤読して false positive を
  // 出す**ため。配色トークンは oklch で書いてあり、Chrome の
  // getComputedStyle はこれを lab() のまま返す。
  //
  //   実測（/settings/members の招待ダイアログ、dialog-description）
  //     ブラウザが描く実際の色: lab(48.496 0 0) → #737373 / 白地に 4.74:1（合格）
  //     axe が読み取った色:     #7c7c7c / 背景 #fdfdfd → 4.1:1（不合格と報告）
  //
  // ADR 0010 が canvas で描いて測る手段を選んだのと同じ理由。文字列から数値を
  // 拾う実装は oklch/lab で狂う。非テキスト（フォーカスリング・系列色）と
  // 併せて a11y-contrast.spec.ts が担当する。
  //
  // axe-core を上げたときは、ここを一度外して false positive が消えたか試す。
  'color-contrast',
];

function axe(page: Page) {
  return (
    new AxeBuilder({ page })
      // best-practice / experimental は入れない。上流の axe-core 更新で
      // 新ルールが増え、無関係な PR が落ちるのを防ぐ。
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .disableRules(DISABLED_RULES)
      // Recharts が描く svg は装飾。同じ数値は統計カードとテーブルで
      // 別に提供している。
      .exclude('.recharts-wrapper')
  );
}

/** axe 既定の出力は CI ログから原因が読めないので、要点だけ組み立てる。 */
function format(violations: Result[]): string {
  return violations
    .map((v) => {
      const nodes = v.nodes
        .slice(0, 3)
        .map((n) => `    ${n.html.slice(0, 160)}\n      → ${n.failureSummary ?? ''}`)
        .join('\n');
      return `[${v.id}] ${v.help}\n${nodes}`;
    })
    .join('\n\n');
}

const fixtures = (): Fixtures => JSON.parse(readFileSync(FIXTURES_FILE, 'utf-8'));

const PAGES = [
  '/dashboard',
  '/employees',
  '/departments',
  '/skills',
  '/one-on-ones',
  '/evaluations',
  '/audit-logs',
  '/settings',
  '/settings/members',
  '/ai-assistant',
];

for (const path of PAGES) {
  test(`${path}: axe 違反が無い`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState('networkidle');

    const { violations } = await axe(page).analyze();

    expect(violations, format(violations)).toEqual([]);
  });
}

test('/employees/[id]: axe 違反が無い', async ({ page }) => {
  // 詳細は PAGES に入れられない（id が要る）。一覧だけ見ていると
  // アバター・タブ・操作ボタンがまとめて素通りする。
  await page.goto(`/employees/${fixtures().othersEmployeeId}`);
  await page.waitForLoadState('networkidle');

  const { violations } = await axe(page).analyze();

  expect(violations, format(violations)).toEqual([]);
});

/**
 * 空状態のときは CTA のラベルが変わる（「スキルを追加」→「最初のスキルを追加」）。
 * e2e 用組織はシードデータを持たないため、両方に対応する必要がある。
 */
async function openDialog(page: Page, primary: string, empty: string) {
  const button = page.getByRole('button', { name: primary, exact: true });
  if ((await button.count()) > 0) {
    await button.first().click();
    return;
  }
  await page.getByRole('button', { name: empty, exact: true }).first().click();
}

const DIALOGS = [
  { path: '/skills', primary: 'スキルを追加', empty: '最初のスキルを追加', title: 'スキルを追加' },
  { path: '/departments', primary: '部署を追加', empty: '部署を追加', title: '部署を追加' },
  {
    path: '/one-on-ones',
    primary: '1on1を記録',
    empty: '最初の1on1を記録',
    title: '1on1を記録',
  },
  {
    path: '/evaluations',
    primary: '評価サイクルを作成',
    empty: '最初の評価サイクルを作成',
    title: '評価サイクルを作成',
  },
  {
    path: '/settings/members',
    primary: '招待',
    empty: '招待',
    title: 'メンバーを招待',
  },
];

for (const d of DIALOGS) {
  test(`${d.path}: ${d.title} ダイアログに axe 違反が無い`, async ({ page }) => {
    await page.goto(d.path);
    await page.waitForLoadState('networkidle');
    await openDialog(page, d.primary, d.empty);

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    // 開いたダイアログだけを見る。背後のページは上のテストが見ている。
    const { violations } = await axe(page).include('[role="dialog"]').analyze();

    expect(violations, format(violations)).toEqual([]);
  });
}

test('/settings/members: 招待リンクのダイアログに axe 違反が無い', async ({ page }) => {
  const token = await createInvitation(fixtures().orgId);
  try {
    await page.goto('/settings/members');
    await page.waitForLoadState('networkidle');
    await page
      .getByRole('button', { name: / への招待リンクを表示$/ })
      .first()
      .click();
    await expect(page.getByRole('dialog', { name: '招待リンク' })).toBeVisible();

    const { violations } = await axe(page).include('[role="dialog"]').analyze();

    expect(violations, format(violations)).toEqual([]);
  } finally {
    await deleteInvitation(token);
  }
});

/**
 * 従業員のシートとダイアログ。
 *
 * **アプリで一番大きいフォームがここにある**（9項目・Select 2つ・日付2つ）。
 * `DIALOGS` は「一覧のヘッダーから開くもの」だけを並べており、
 * 従業員だけは Sheet で、削除・匿名化は詳細画面にあるため漏れていた。
 * このスペックの目的が「ダイアログの中を見ること」である以上、
 * 一番中身の多いフォームが外れているのは本末転倒だった。
 *
 * Sheet も `role="dialog"` を持つので、走査の仕組みはそのまま使える。
 */
test('/employees: 従業員登録シートに axe 違反が無い', async ({ page }) => {
  await page.goto('/employees');
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: '新規登録' }).click();

  await expect(page.getByRole('dialog')).toBeVisible();

  const { violations } = await axe(page).include('[role="dialog"]').analyze();

  expect(violations, format(violations)).toEqual([]);
});

for (const { label, title } of [
  { label: '削除', title: '従業員の削除' },
  { label: '匿名化', title: '従業員の匿名化' },
] as const) {
  test(`/employees/[id]: ${title}ダイアログに axe 違反が無い`, async ({ page }) => {
    await page.goto(`/employees/${fixtures().othersEmployeeId}`);
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: label, exact: true }).click();

    await expect(page.getByRole('dialog')).toBeVisible();

    const { violations } = await axe(page).include('[role="dialog"]').analyze();

    expect(violations, format(violations)).toEqual([]);
  });
}

/**
 * バリデーションエラー表示中の検査。
 *
 * `.tsx` はカバレッジ計測の対象外なので、FormField の配線
 * （aria-invalid / aria-describedby）が生きていることを実アプリで
 * 保証できるのはここだけになる。
 */
test('/skills: エラー表示中のダイアログに axe 違反が無い', async ({ page }) => {
  await page.goto('/skills');
  await page.waitForLoadState('networkidle');
  await openDialog(page, 'スキルを追加', '最初のスキルを追加');

  await page.getByRole('button', { name: '作成', exact: true }).click();
  await expect(page.getByText('スキル名を入力してください')).toBeVisible();

  // 素の <p> を並べるだけでは付かない属性。FormField の成果そのもの。
  await expect(page.locator('#skill-name')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#skill-name')).toHaveAttribute('aria-describedby', /.+/);

  const { violations } = await axe(page).include('[role="dialog"]').analyze();

  expect(violations, format(violations)).toEqual([]);
});

/**
 * 未認証で見えるページ。middleware が認証済みユーザーを飛ばすため、
 * 既定の storageState では走査できず、どの検査にも入っていなかった。
 */
test.describe('未認証ページ', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  for (const path of ['/', '/login', '/signup', '/reset-password']) {
    test(`${path}: axe 違反が無い`, async ({ page }) => {
      await page.goto(path);
      await page.waitForLoadState('networkidle');

      const { violations } = await axe(page).analyze();

      expect(violations, format(violations)).toEqual([]);
    });
  }
});

/**
 * フォールバック画面と、招待の受諾画面。
 *
 * `fallbacks.spec.ts` が機能面（404 が出る・無効トークンで案内が出る）を
 * 見ているが、**a11y の走査には入っていなかった**。
 * とくに有効な招待の受諾画面はパスワード入力のフォームを持つのに、
 * トークンが要るため既定のページ一覧に入れられず一度も検査されていない。
 */
test.describe('未認証のフォールバック画面', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('404 画面に axe 違反が無い', async ({ page }) => {
    await page.goto('/this-page-does-not-exist');
    await page.waitForLoadState('networkidle');

    const { violations } = await axe(page).analyze();

    expect(violations, format(violations)).toEqual([]);
  });

  test('無効な招待トークンの案内画面に axe 違反が無い', async ({ page }) => {
    await page.goto('/invite/00000000-0000-0000-0000-000000000000');
    await page.waitForLoadState('networkidle');

    const { violations } = await axe(page).analyze();

    expect(violations, format(violations)).toEqual([]);
  });

  test('有効な招待の受諾画面に axe 違反が無い', async ({ page }) => {
    // 残すとメンバー管理画面に「取り消す」ボタンが増え、他スペックのセレクタが
    // 曖昧になって落ちる。finally で必ず消す。
    const token = await createInvitation(fixtures().orgId);
    try {
      await page.goto(`/invite/${token}`);
      await page.waitForLoadState('networkidle');
      // 招待が有効なときだけパスワード入力が出る。ここが出ていないと
      // 「案内画面を検査しただけ」になる。
      await expect(page.locator('#password')).toBeVisible();

      const { violations } = await axe(page).analyze();

      expect(violations, format(violations)).toEqual([]);
    } finally {
      await deleteInvitation(token);
    }
  });
});

/** 既定タブ以外も見る。タブを切り替えないと3画面ぶんが素通りする。 */
for (const tab of ['スキル', '1on1', '評価'] as const) {
  test(`/employees/[id]: ${tab}タブに axe 違反が無い`, async ({ page }) => {
    await page.goto(`/employees/${fixtures().othersEmployeeId}`);
    await page.waitForLoadState('networkidle');
    await page.getByRole('tab', { name: tab }).click();
    await expect(page.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true');

    const { violations } = await axe(page).analyze();

    expect(violations, format(violations)).toEqual([]);
  });
}
