import { readFileSync } from 'node:fs';

import { test, expect, type Locator, type Page } from '@playwright/test';

import { adminInsert, adminSelect } from './admin-api';
import { AUTH_FILES, FIXTURES_FILE, MARKERS, type Fixtures } from './authorization-fixtures';

/**
 * 書き込みボタンの出し分けが認可マトリクスと一致していることを、
 * 全ロール × 全一覧画面で横断的に確かめる。
 *
 * 防御の本体は Service Layer で、ここは UX の話。ただ「押しても必ず失敗する
 * ボタン」を出しておくのは案内として不親切で、認可マトリクスも UI での
 * 出し分けを責務に挙げている。
 *
 * 実際、導入前は member / viewer に**8箇所**の余計なボタンが出ていた。
 * 画面ごとに直すと再発しやすいので、横断で固定する。
 *
 * owner / admin 側も見るのが要。「出ないこと」だけを検証すると、
 * ボタンを消してしまっても気付けない。
 */

// [画面, ボタン名, その操作ができる最小ロール]
const CASES = [
  ['/employees', '新規登録', 'admin'],
  ['/departments', '部署を追加', 'admin'],
  ['/skills', 'スキルを追加', 'member'],
  ['/one-on-ones', '1on1を記録', 'member'],
  ['/evaluations', '評価サイクルを作成', 'admin'],
  // 招待は member / viewer には無い操作（認可マトリクスの invitations 行が `-`）。
  // screen-inventory は admin と書いているのに、ここから漏れていた。
  ['/settings/members', '招待', 'admin'],
] as const;

const RANK = { owner: 4, admin: 3, member: 2, viewer: 1 } as const;

for (const [role, authFile] of [
  ['owner', AUTH_FILES.owner],
  ['member', AUTH_FILES.member],
  ['viewer', AUTH_FILES.viewer],
] as const) {
  test.describe(`${role} の書き込みボタン`, () => {
    test.use({ storageState: authFile });

    for (const [path, label, minRole] of CASES) {
      const allowed = RANK[role] >= RANK[minRole];

      test(`${path} の「${label}」は${allowed ? '出る' : '出ない'}`, async ({ page }) => {
        await page.goto(path);
        // 一覧が描画されるまで待つ（ボタンはヘッダーにあるので見出しで判定する）
        await expect(page.getByRole('heading').first()).toBeVisible();

        const button = page.getByRole('button', { name: label, exact: true });
        if (allowed) {
          await expect(button).toBeVisible();
        } else {
          await expect(button).toHaveCount(0);
        }
      });
    }
  });
}

/**
 * 一覧だけでなく**従業員詳細**も見る。
 *
 * 詳細画面の編集・削除・匿名化・アバター変更は admin 以上に限っているが、
 * 一覧の CASES からは漏れていた。`docs/design/screen-inventory.md` は
 * admin と書いているのに、それを確かめるものが無い状態だった。
 *
 * とくに匿名化は個人情報を落とす操作で、出し分けが壊れたときの見え方が悪い。
 */
const DETAIL_BUTTONS = ['編集', '削除', '匿名化', 'プロフィール写真を変更'] as const;

const fixtures = (): Fixtures => JSON.parse(readFileSync(FIXTURES_FILE, 'utf-8'));

for (const [role, authFile] of [
  ['owner', AUTH_FILES.owner],
  ['member', AUTH_FILES.member],
  ['viewer', AUTH_FILES.viewer],
] as const) {
  test.describe(`${role} の従業員詳細の操作`, () => {
    test.use({ storageState: authFile });

    // 編集・削除・匿名化・アバター変更はいずれも admin 以上。
    const allowed = RANK[role] >= RANK.admin;

    for (const label of DETAIL_BUTTONS) {
      test(`/employees/[id] の「${label}」は${allowed ? '出る' : '出ない'}`, async ({ page }) => {
        await page.goto(`/employees/${fixtures().othersEmployeeId}`);
        // 詳細が描画されるまで待つ。タブは全ロールに出る。
        await expect(page.getByRole('tab', { name: '基本情報' })).toBeVisible();

        const button = page.getByRole('button', { name: label, exact: true });
        if (allowed) {
          await expect(button).toBeVisible();
        } else {
          await expect(button).toHaveCount(0);
        }
      });
    }
  });
}

/**
 * 一覧の**行ごと**の操作。
 *
 * 作成ボタンだけを出し分けて、行のメニューは viewer を含む全ロールに
 * 出ていた。ヘッダーのボタンしか見ていない CASES では気付けなかった。
 *
 * メニューの中身まで見る。スキルと 1on1 は「編集は member 以上、削除は admin 以上」で、
 * メニューを開くボタンの有無だけでは削除の出し分けが壊れても分からない。
 */
const DEPARTMENT = 'E2E権限テスト部署';

const openCycle = async (page: Page) => {
  await page.goto('/evaluations');
  // SSR 直後のクリックはイベントが付く前に落ちることがある。
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: MARKERS.cycleName, exact: true }).click();
  await expect(page.getByRole('heading', { name: MARKERS.cycleName })).toBeVisible();
};

/** 行が描画されたことを `row` で確かめてから、操作の有無を見る。 */
const ROW_CASES: {
  name: string;
  open: (page: Page) => Promise<void>;
  row: (page: Page) => Locator;
  trigger: (page: Page) => Locator;
  /** メニューの項目と、それを出す最小ロール */
  items: Record<string, keyof typeof RANK>;
}[] = [
  {
    name: '組織図の部署',
    open: async (page) => void (await page.goto('/departments')),
    row: (page) => page.getByText(DEPARTMENT, { exact: true }),
    trigger: (page) => page.getByRole('button', { name: `${DEPARTMENT} の操作` }),
    items: { 子部署を追加: 'admin', 編集: 'admin', 削除: 'admin' },
  },
  {
    name: 'スキル一覧',
    open: async (page) => {
      await page.goto('/skills');
      await page.waitForLoadState('networkidle');
      // 他スペックが作ったスキルで2ページ目に送られていても見つかるようにする。
      await page.getByRole('textbox', { name: 'スキル名で検索' }).fill(MARKERS.skillName);
    },
    row: (page) => page.getByRole('cell', { name: MARKERS.skillName, exact: true }),
    trigger: (page) => page.getByRole('button', { name: `${MARKERS.skillName} の操作` }),
    items: { 編集: 'member', 削除: 'admin' },
  },
  {
    name: '評価サイクル一覧',
    open: async (page) => void (await page.goto('/evaluations')),
    row: (page) => page.getByRole('button', { name: MARKERS.cycleName, exact: true }),
    trigger: (page) => page.getByRole('button', { name: `${MARKERS.cycleName} の操作` }),
    items: { 編集: 'admin', 削除: 'admin' },
  },
];

test.beforeAll(async () => {
  const { orgId } = fixtures();
  const existing = await adminSelect<{ id: string }[]>(
    `departments?org_id=eq.${orgId}&name=eq.${encodeURIComponent(DEPARTMENT)}&select=id`,
  );
  if (existing.length === 0) {
    await adminInsert('departments', { org_id: orgId, name: DEPARTMENT, parent_id: null });
  }
});

/** メニューを開き、項目が `items` のとおりに出し分けられていることを見る。 */
async function expectMenu(
  page: Page,
  role: keyof typeof RANK,
  trigger: Locator,
  items: Record<string, keyof typeof RANK>,
) {
  const allowed = Object.keys(items).filter((label) => RANK[role] >= RANK[items[label]]);
  if (allowed.length === 0) {
    await expect(trigger).toHaveCount(0);
    return;
  }

  await page.waitForLoadState('networkidle');
  await trigger.click();
  await expect(page.getByRole('menuitem')).toHaveText(allowed);
}

for (const [role, authFile] of [
  ['owner', AUTH_FILES.owner],
  ['member', AUTH_FILES.member],
  ['viewer', AUTH_FILES.viewer],
] as const) {
  test.describe(`${role} の行ごとの操作`, () => {
    test.use({ storageState: authFile });

    const isAdmin = RANK[role] >= RANK.admin;
    const isMember = RANK[role] >= RANK.member;

    for (const { name, open, row, trigger, items } of ROW_CASES) {
      test(`${name}: 許可された操作だけが並ぶ`, async ({ page }) => {
        await open(page);
        await expect(row(page)).toBeVisible();

        await expectMenu(page, role, trigger(page), items);
      });
    }

    test('組織図: 並べ替えは admin 以上にだけ出る', async ({ page }) => {
      await page.goto('/departments');
      await expect(page.getByText(DEPARTMENT, { exact: true })).toBeVisible();

      const count = isAdmin ? 1 : 0;
      await expect(page.getByRole('button', { name: `${DEPARTMENT} を並べ替え` })).toHaveCount(
        count,
      );
      await expect(page.getByText('ここにドロップでルート部署に移動')).toHaveCount(count);
    });

    test('スキルマトリクス: セルを押せるのは member 以上', async ({ page }) => {
      await page.goto('/skills');
      await page.waitForLoadState('networkidle');
      await page.getByRole('tab', { name: 'スキルマトリクス' }).click();

      // global-setup が割り当てたレベル3のセル。値は全ロールに見える。
      const cell = page.getByRole('cell', { name: '3', exact: true }).first();
      await expect(cell).toBeVisible();
      await expect(cell.getByRole('button')).toHaveCount(isMember ? 1 : 0);
    });

    test('評価サイクルの詳細: 許可された操作だけが並ぶ', async ({ page }) => {
      await openCycle(page);
      await expect(page.getByText('評価者:').first()).toBeVisible();

      await expect(page.getByRole('button', { name: '評価を追加', exact: true })).toHaveCount(
        isMember ? 1 : 0,
      );

      const triggers = page.getByRole('button', { name: / の評価の操作$/ });
      // global-setup の評価4件のうち、member が評価者なのは1件だけ。
      if (role === 'member') await expect(triggers).toHaveCount(1);
      await expectMenu(page, role, isMember ? triggers.first() : triggers, {
        評価を入力: 'member',
        削除: 'admin',
      });
    });
  });
}

test.describe('member の行ごとの操作（自分が当事者のもの）', () => {
  test.use({ storageState: AUTH_FILES.member });

  // viewer は従業員と紐付いておらず 1on1 が1件も見えないので、ここでは member だけを見る。
  // viewer に出ないことは tests/unit/one-on-one-list-client.test.tsx が見る。
  test('1on1: 編集だけが出て、削除は出ない', async ({ page }) => {
    await page.goto('/one-on-ones');
    await expect(page.getByText(MARKERS.selfNotes)).toBeVisible();

    const trigger = page.getByRole('button', { name: / の1on1記録の操作$/ }).first();
    await expectMenu(page, 'member', trigger, { 編集: 'member', 削除: 'admin' });
  });

  test('評価入力のステータスに「確定」が出ない', async ({ page }) => {
    await openCycle(page);
    await page
      .getByRole('button', { name: / の評価の操作$/ })
      .first()
      .click();
    await page.getByRole('menuitem', { name: '評価を入力' }).click();
    await page.getByRole('dialog').getByRole('combobox').click();

    await expect(page.getByRole('option', { name: '提出' })).toBeVisible();
    await expect(page.getByRole('option', { name: '確定' })).toHaveCount(0);
  });
});
