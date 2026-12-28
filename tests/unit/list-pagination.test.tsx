import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ListPagination } from '@/components/shared/list-pagination';

function setup(props: { page: number; total: number }) {
  const onPageChange = vi.fn();
  render(<ListPagination {...props} perPage={20} onPageChange={onPageChange} />);
  return {
    onPageChange,
    prev: screen.getByRole('button', { name: '前のページへ' }),
    next: screen.getByRole('button', { name: '次のページへ' }),
  };
}

describe('ListPagination', () => {
  it('途中のページでは前後どちらにも進める', async () => {
    const { onPageChange, prev, next } = setup({ page: 2, total: 45 });

    expect(screen.getByText('全 45 件中 21–40 件')).toBeInTheDocument();
    await userEvent.click(next);
    await userEvent.click(prev);
    expect(onPageChange.mock.calls).toEqual([[3], [1]]);
  });

  it('最後のページでは件数を総数で止め、次へ進めない', () => {
    const { prev, next } = setup({ page: 3, total: 45 });

    expect(screen.getByText('全 45 件中 41–45 件')).toBeInTheDocument();
    expect(prev).toBeEnabled();
    expect(next).toBeDisabled();
  });

  it('0件でもページ数を 1 / 1 と表示する', () => {
    const { prev, next } = setup({ page: 1, total: 0 });

    expect(screen.getByText('全 0 件中 0–0 件')).toBeInTheDocument();
    expect(screen.getByText('1 / 1')).toBeInTheDocument();
    expect(prev).toBeDisabled();
    expect(next).toBeDisabled();
  });
});
