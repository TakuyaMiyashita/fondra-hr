import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { CycleDetailView } from '@/app/(dashboard)/evaluations/cycle-detail-view';
import type { Role } from '@/services/auth-context';
import type { CycleStatus, CycleWithEvaluations, Evaluation } from '@/types/evaluation';

// 子ダイアログは自前のフォーム・Server Action を抱えるため差し替える。
// この画面の関心は一覧の描画と空状態であって、ダイアログの中身ではない。
vi.mock('@/app/(dashboard)/evaluations/evaluation-form-dialog', () => ({
  EvaluationFormDialog: () => null,
}));
vi.mock('@/app/(dashboard)/evaluations/evaluation-edit-dialog', () => ({
  EvaluationEditDialog: () => null,
}));
vi.mock('@/app/(dashboard)/evaluations/evaluation-delete-dialog', () => ({
  EvaluationDeleteDialog: () => null,
}));

function makeEvaluation(overrides: Partial<Evaluation> = {}): Evaluation {
  return {
    id: 'e-1',
    cycleId: 'c-1',
    employeeId: 'emp-1',
    employeeName: '山田 太郎',
    employeeCode: 'E-001',
    evaluatorId: 'emp-2',
    evaluatorName: '佐藤 花子',
    ratings: { achievement: 4, teamwork: 5 },
    comment: '期待を上回る成果',
    status: 'confirmed',
    canEdit: true,
    createdAt: new Date('2025-07-01T00:00:00Z'),
    ...overrides,
  };
}

function makeDetail(
  evaluations: Evaluation[],
  cycleStatus: CycleStatus = 'in_progress',
): CycleWithEvaluations {
  return {
    cycle: {
      id: 'c-1',
      name: '2025年上期評価',
      periodStart: '2025-04-01',
      periodEnd: '2025-09-30',
      status: cycleStatus,
      createdAt: new Date('2025-04-01T00:00:00Z'),
      updatedAt: new Date('2025-04-01T00:00:00Z'),
    },
    evaluations,
  };
}

function renderView(detail: CycleWithEvaluations, role: Role = 'admin') {
  const onBack = vi.fn();
  render(
    <CycleDetailView
      role={role}
      detail={detail}
      employees={[]}
      onBack={onBack}
      onRefresh={vi.fn()}
    />,
  );
  return { onBack };
}

describe('CycleDetailView', () => {
  it('サイクル名と期間を表示する', () => {
    renderView(makeDetail([makeEvaluation()]));

    expect(screen.getByRole('heading', { name: '2025年上期評価' })).toBeInTheDocument();
    expect(screen.getByText('2025-04-01 〜 2025-09-30')).toBeInTheDocument();
  });

  it('評価が0件のとき、空状態とCTAを表示し件数を0と示す', () => {
    renderView(makeDetail([]));

    expect(screen.getByText('まだ評価が追加されていません')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '最初の評価を追加' })).toBeInTheDocument();
    expect(screen.getByText('評価一覧（0 件）')).toBeInTheDocument();
  });

  it('評価があるとき、空状態を出さず件数を件数どおりに表示する', () => {
    renderView(makeDetail([makeEvaluation({ id: 'a' }), makeEvaluation({ id: 'b' })]));

    expect(screen.queryByText('まだ評価が追加されていません')).not.toBeInTheDocument();
    expect(screen.getByText('評価一覧（2 件）')).toBeInTheDocument();
  });

  it('評価行に従業員名・社員番号・評価者を表示する', () => {
    renderView(makeDetail([makeEvaluation()]));

    expect(screen.getByText('山田 太郎')).toBeInTheDocument();
    expect(screen.getByText('(E-001)')).toBeInTheDocument();
    expect(screen.getByText('評価者: 佐藤 花子')).toBeInTheDocument();
  });

  it('コメントがマスクされて null のとき、評価行は残したままコメントだけ落とす', () => {
    renderView(makeDetail([makeEvaluation({ comment: null })]));

    expect(screen.getByText('山田 太郎')).toBeInTheDocument();
    expect(screen.queryByText('期待を上回る成果')).not.toBeInTheDocument();
  });

  it('評点の平均を小数第1位まで表示する', () => {
    renderView(makeDetail([makeEvaluation({ ratings: { a: 4, b: 5 } })]));

    expect(screen.getByText('平均 4.5')).toBeInTheDocument();
  });

  it('評点が null のとき平均を表示しない', () => {
    renderView(makeDetail([makeEvaluation({ ratings: null })]));

    expect(screen.queryByText(/平均/)).not.toBeInTheDocument();
  });

  it('評点が空オブジェクトのとき、0除算の NaN を出さず平均を表示しない', () => {
    renderView(makeDetail([makeEvaluation({ ratings: {} })]));

    expect(screen.queryByText(/平均/)).not.toBeInTheDocument();
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
  });

  it('評価ステータスを日本語ラベルに変換する', () => {
    renderView(
      makeDetail([
        makeEvaluation({ id: 'a', status: 'draft' }),
        makeEvaluation({ id: 'b', status: 'in_progress' }),
        makeEvaluation({ id: 'c', status: 'submitted' }),
        makeEvaluation({ id: 'd', status: 'confirmed' }),
        makeEvaluation({ id: 'e', status: 'returned' }),
      ]),
    );

    expect(screen.getByText('下書き')).toBeInTheDocument();
    expect(screen.getByText('入力中')).toBeInTheDocument();
    expect(screen.getByText('提出済')).toBeInTheDocument();
    expect(screen.getByText('確定')).toBeInTheDocument();
    expect(screen.getByText('差戻し')).toBeInTheDocument();
  });

  it('サイクルのステータス（下書き/進行中/完了）をラベルに変換する', () => {
    for (const [status, label] of [
      ['draft', '下書き'],
      ['in_progress', '進行中'],
      ['completed', '完了'],
    ] as const) {
      const { unmount } = render(
        <CycleDetailView
          role="admin"
          detail={makeDetail([], status)}
          employees={[]}
          onBack={vi.fn()}
          onRefresh={vi.fn()}
        />,
      );
      expect(screen.getByText(label)).toBeInTheDocument();
      unmount();
    }
  });

  it('戻るボタンを押すと onBack を呼ぶ', async () => {
    const user = userEvent.setup();
    const { onBack } = renderView(makeDetail([]));

    await user.click(screen.getByRole('button', { name: '評価サイクル一覧に戻る' }));

    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('評価ごとの操作メニューが、誰の評価かを名前に含む', () => {
    // アイコンだけのトリガは名前を与えないと、行が増えるほど読み上げで
    // 区別できなくなる（「ボタン」が並ぶだけになる）
    renderView(makeDetail([makeEvaluation()]));

    expect(
      screen.getByRole('button', { name: `${makeEvaluation().employeeName} の評価の操作` }),
    ).toBeInTheDocument();
  });

  describe('ロールによる出し分け', () => {
    const openMenu = async () => {
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: '山田 太郎 の評価の操作' }));
    };

    it.each(['owner', 'admin', 'member'] as const)('%s には追加ボタンを出す', (role) => {
      renderView(makeDetail([]), role);

      expect(screen.getByRole('button', { name: '評価を追加' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '最初の評価を追加' })).toBeInTheDocument();
    });

    it('viewer には追加ボタンを出さない', () => {
      renderView(makeDetail([]), 'viewer');

      expect(screen.queryByRole('button', { name: /評価を追加/ })).not.toBeInTheDocument();
    });

    it('admin の操作メニューには入力と削除が並ぶ', async () => {
      renderView(makeDetail([makeEvaluation()]), 'admin');
      await openMenu();

      expect(await screen.findByRole('menuitem', { name: '評価を入力' })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: '削除' })).toBeInTheDocument();
    });

    it('member の操作メニューには削除を出さない', async () => {
      renderView(makeDetail([makeEvaluation({ status: 'draft' })]), 'member');
      await openMenu();

      expect(await screen.findByRole('menuitem', { name: '評価を入力' })).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: '削除' })).not.toBeInTheDocument();
    });

    it('編集できない評価には操作メニュー自体を出さない', () => {
      // 他人が評価者の評価は、member が開いても保存で必ず失敗する。
      renderView(makeDetail([makeEvaluation({ canEdit: false })]), 'member');

      expect(screen.getByText('山田 太郎')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /の評価の操作$/ })).not.toBeInTheDocument();
    });
  });
});
