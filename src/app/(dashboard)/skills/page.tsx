import type { Metadata } from 'next';

import { getAuthContext } from '@/lib/auth';
import { getDepartmentsForOrg } from '@/services/employee';
import { getCategories, listSkills } from '@/services/skill';

import { SkillPageClient } from './skill-page-client';

export const metadata: Metadata = {
  title: 'スキル管理',
};

const PER_PAGE = 50;

export default async function SkillsPage() {
  const ctx = await getAuthContext();

  const [result, categories, departments] = await Promise.all([
    listSkills(ctx, { page: 1, perPage: PER_PAGE }),
    getCategories(ctx),
    getDepartmentsForOrg(ctx),
  ]);

  return (
    <SkillPageClient
      initialSkills={result.skills}
      initialTotal={result.total}
      perPage={PER_PAGE}
      categories={categories}
      departments={departments}
      role={ctx.role}
    />
  );
}
