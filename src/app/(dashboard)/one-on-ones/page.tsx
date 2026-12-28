import type { Metadata } from 'next';

import { getAuthContext } from '@/lib/auth';
import { getEmployeesForOrg, listOneOnOnes } from '@/services/one-on-one';

import { OneOnOneListClient } from './one-on-one-list-client';

export const metadata: Metadata = {
  title: '1on1記録',
};

const PER_PAGE = 20;

export default async function OneOnOnesPage() {
  const ctx = await getAuthContext();

  const [result, employees] = await Promise.all([
    listOneOnOnes(ctx, { page: 1, perPage: PER_PAGE, sort: 'heldOn', order: 'desc' }),
    getEmployeesForOrg(ctx),
  ]);

  return (
    <OneOnOneListClient
      initialRecords={result.records}
      initialTotal={result.total}
      perPage={PER_PAGE}
      employees={employees}
      role={ctx.role}
    />
  );
}
