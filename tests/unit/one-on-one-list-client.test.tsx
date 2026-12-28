import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { OneOnOneListClient } from '@/app/(dashboard)/one-on-ones/one-on-one-list-client';
import type { Role } from '@/services/auth-context';
import type { OneOnOne } from '@/types/one-on-one';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/app/(dashboard)/one-on-ones/actions', () => ({ fetchOneOnOnes: vi.fn() }));
vi.mock('@/app/(dashboard)/one-on-ones/one-on-one-form-dialog', () => ({
  OneOnOneFormDialog: () => null,
}));
vi.mock('@/app/(dashboard)/one-on-ones/one-on-one-delete-dialog', () => ({
  OneOnOneDeleteDialog: () => null,
}));

const record = {
  id: 'o-1',
  employeeId: 'emp-1',
  employeeName: '山田 太郎',
  interviewerId: 'emp-2',
  interviewerName: '佐藤 花子',
  heldOn: '2026-06-01',
  notes: '面談メモ',
  moodScore: 4,
} as OneOnOne;

function renderList(role: Role) {
  render(
    <OneOnOneListClient
      role={role}
      initialRecords={[record]}
      initialTotal={1}
      perPage={20}
      employees={[]}
    />,
  );
}

const TRIGGER = { name: '山田 太郎 の1on1記録の操作' };

describe('OneOnOneListClient — 行ごとの操作の出し分け', () => {
  it.each([
    ['owner', ['編集', '削除']],
    ['admin', ['編集', '削除']],
    ['member', ['編集']],
  ] as const)('%s のメニューには %j が並ぶ', async (role, labels) => {
    const user = userEvent.setup();
    renderList(role);

    await user.click(screen.getByRole('button', TRIGGER));

    const items = await screen.findAllByRole('menuitem');
    expect(items.map((item) => item.textContent?.trim())).toEqual(labels);
  });

  it('viewer には記録だけを見せ、操作メニューを出さない', () => {
    renderList('viewer');

    expect(screen.getByText('面談メモ')).toBeInTheDocument();
    expect(screen.queryByRole('button', TRIGGER)).not.toBeInTheDocument();
  });
});
