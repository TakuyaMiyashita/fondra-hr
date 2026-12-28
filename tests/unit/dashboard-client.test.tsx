import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DashboardClient } from '@/app/(dashboard)/dashboard/dashboard-client';

afterEach(() => {
  vi.useRealTimers();
});

describe('DashboardClient', () => {
  it('相対時刻はブラウザの現在時刻ではなく、サーバーから渡された now で計算する', () => {
    const createdAt = new Date('2026-12-28T03:00:00.000Z');
    const now = new Date('2026-12-28T03:00:59.000Z');
    // ハイドレーションが1秒以上遅れて分の境目をまたいだ状況。
    // ブラウザの時計を見ていると「1分前」になり、サーバーの HTML と食い違う。
    vi.useFakeTimers({ now: new Date('2026-12-28T03:01:01.000Z'), toFake: ['Date'] });

    render(
      <DashboardClient
        now={now}
        stats={{ employeeCount: 0, departmentCount: 0, skillCount: 0, activeCycleCount: 0 }}
        recentActivity={[
          {
            id: 'a1',
            action: 'employee.create',
            resourceType: 'employee',
            actorEmail: null,
            createdAt,
          },
        ]}
        departmentHeadcounts={[]}
        skillCategories={[]}
        employeeStatuses={[]}
      />,
    );

    expect(screen.getByText('たった今')).toBeInTheDocument();
  });
});
