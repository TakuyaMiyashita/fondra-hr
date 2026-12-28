import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createCycleAction, updateCycleAction } from '@/app/(dashboard)/evaluations/actions';
import { CycleFormDialog } from '@/app/(dashboard)/evaluations/cycle-form-dialog';
import { ok } from '@/lib/result';
import type { EvaluationCycle } from '@/types/evaluation';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/app/(dashboard)/evaluations/actions', () => ({
  createCycleAction: vi.fn(),
  updateCycleAction: vi.fn(),
}));

const cycle: EvaluationCycle = {
  id: 'c-1',
  name: '2026年上期評価',
  periodStart: '2026-04-01',
  periodEnd: '2026-09-30',
  status: 'draft',
  evaluationCount: 0,
  createdAt: new Date('2026-04-01T00:00:00Z'),
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(updateCycleAction).mockResolvedValue(ok(undefined));
  vi.mocked(createCycleAction).mockResolvedValue(ok({ id: 'c-2' }));
});

describe('CycleFormDialog', () => {
  it('編集で選んだステータスを保存する', async () => {
    // 作成用のスキーマで検証していたころは status が検証で落ち、
    // 何を選んでも元の値のまま「更新しました」と出ていた。
    const user = userEvent.setup();
    render(
      <CycleFormDialog
        mode="edit"
        open
        onOpenChange={vi.fn()}
        defaultValues={cycle}
        onSuccess={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: '完了' }));
    fireEvent.click(screen.getByRole('button', { name: '更新' }));

    await waitFor(() =>
      expect(updateCycleAction).toHaveBeenCalledWith({
        id: 'c-1',
        name: '2026年上期評価',
        periodStart: '2026-04-01',
        periodEnd: '2026-09-30',
        status: 'completed',
      }),
    );
  });

  it('ステータスを触らなければ元の値のまま保存する', async () => {
    render(
      <CycleFormDialog
        mode="edit"
        open
        onOpenChange={vi.fn()}
        defaultValues={{ ...cycle, status: 'in_progress' }}
        onSuccess={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('サイクル名 *'), { target: { value: '改名' } });
    fireEvent.click(screen.getByRole('button', { name: '更新' }));

    await waitFor(() =>
      expect(updateCycleAction).toHaveBeenCalledWith(
        expect.objectContaining({ name: '改名', status: 'in_progress' }),
      ),
    );
  });

  it('作成のときはステータスの欄を出さない', () => {
    render(<CycleFormDialog mode="create" open onOpenChange={vi.fn()} onSuccess={vi.fn()} />);

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });
});
