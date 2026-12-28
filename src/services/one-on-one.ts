import { and, asc, count, desc, eq, ilike, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { employees } from '@/db/schema/employees';
import { oneOnOnes } from '@/db/schema/one-on-ones';
import { type Result, err, ok } from '@/lib/result';
import type {
  CreateOneOnOneInput,
  OneOnOneListQuery,
  UpdateOneOnOneInput,
} from '@/lib/validations/one-on-one';
import { writeAuditLog } from '@/services/audit-log';
import type { AuthContext } from '@/services/auth-context';
import { authorize, hasMinRole } from '@/services/authorize';
import { getOneOnOneScope, getOwnEmployeeId } from '@/services/self';
import type {
  EmployeeOption,
  OneOnOne,
  OneOnOneDetail,
  OneOnOneListResult,
} from '@/types/one-on-one';

const employee = (alias: string) =>
  db
    .select({
      id: employees.id,
      fullName: employees.fullName,
      employeeCode: employees.employeeCode,
    })
    .from(employees)
    .as(alias);

export async function listOneOnOnes(
  ctx: AuthContext,
  query: OneOnOneListQuery,
): Promise<OneOnOneListResult> {
  authorize(ctx, 'read', 'one_on_one');

  // member / viewer には自分が当事者の記録だけを返す。作成・編集を当事者に
  // 絞っていても、閲覧が開いていれば他人の面談メモを全件読めてしまう。
  const scope = await getOneOnOneScope(ctx);
  if (scope.kind === 'none') {
    return { records: [], total: 0 };
  }

  const emp = employee('emp');
  const interviewer = employee('interviewer');

  const conditions = [eq(oneOnOnes.orgId, ctx.orgId)];

  if (scope.kind === 'party') {
    conditions.push(
      or(
        eq(oneOnOnes.employeeId, scope.employeeId),
        eq(oneOnOnes.interviewerId, scope.employeeId),
      )!,
    );
  }

  if (query.employeeId) {
    conditions.push(eq(oneOnOnes.employeeId, query.employeeId));
  }
  if (query.interviewerId) {
    conditions.push(eq(oneOnOnes.interviewerId, query.interviewerId));
  }
  if (query.search) {
    conditions.push(
      or(
        ilike(sql`${emp.fullName}`, `%${query.search}%`),
        ilike(sql`${interviewer.fullName}`, `%${query.search}%`),
      )!,
    );
  }

  const where = and(...conditions);

  const [totalRow] = await db
    .select({ count: count() })
    .from(oneOnOnes)
    .innerJoin(emp, eq(oneOnOnes.employeeId, emp.id))
    .innerJoin(interviewer, eq(oneOnOnes.interviewerId, interviewer.id))
    .where(where);

  const offset = (query.page - 1) * query.perPage;
  const orderCol = query.sort === 'heldOn' ? oneOnOnes.heldOn : oneOnOnes.createdAt;
  const orderFn = query.order === 'asc' ? asc : desc;

  const rows = await db
    .select({
      id: oneOnOnes.id,
      employeeId: oneOnOnes.employeeId,
      employeeName: sql<string>`${emp.fullName}`,
      employeeCode: sql<string>`${emp.employeeCode}`,
      interviewerId: oneOnOnes.interviewerId,
      interviewerName: sql<string>`${interviewer.fullName}`,
      heldOn: oneOnOnes.heldOn,
      notes: oneOnOnes.notes,
      aiSummary: oneOnOnes.aiSummary,
      moodScore: oneOnOnes.moodScore,
      createdAt: oneOnOnes.createdAt,
    })
    .from(oneOnOnes)
    .innerJoin(emp, eq(oneOnOnes.employeeId, emp.id))
    .innerJoin(interviewer, eq(oneOnOnes.interviewerId, interviewer.id))
    .where(where)
    // heldOn / createdAt は一意ではない。タイブレーカーが無いと
    // ページ間で行の重複・欠落が起きるため id を併用する。
    .orderBy(orderFn(orderCol), asc(oneOnOnes.id))
    .limit(query.perPage)
    .offset(offset);

  return {
    records: rows as OneOnOne[],
    total: totalRow.count,
  };
}

export async function getOneOnOne(ctx: AuthContext, id: string): Promise<Result<OneOnOneDetail>> {
  authorize(ctx, 'read', 'one_on_one');

  // 一覧と同じ範囲に揃える。ここを開けたままだと ID を直接叩けば
  // 他人の記録が読めてしまう。
  const scope = await getOneOnOneScope(ctx);
  if (scope.kind === 'none') {
    return err('1on1記録が見つかりません');
  }

  const emp = employee('emp');
  const interviewer = employee('interviewer');

  const conditions = [eq(oneOnOnes.id, id), eq(oneOnOnes.orgId, ctx.orgId)];

  if (scope.kind === 'party') {
    conditions.push(
      or(
        eq(oneOnOnes.employeeId, scope.employeeId),
        eq(oneOnOnes.interviewerId, scope.employeeId),
      )!,
    );
  }

  const [row] = await db
    .select({
      id: oneOnOnes.id,
      employeeId: oneOnOnes.employeeId,
      employeeName: sql<string>`${emp.fullName}`,
      employeeCode: sql<string>`${emp.employeeCode}`,
      interviewerId: oneOnOnes.interviewerId,
      interviewerName: sql<string>`${interviewer.fullName}`,
      heldOn: oneOnOnes.heldOn,
      notes: oneOnOnes.notes,
      aiSummary: oneOnOnes.aiSummary,
      moodScore: oneOnOnes.moodScore,
      createdAt: oneOnOnes.createdAt,
      updatedAt: oneOnOnes.updatedAt,
    })
    .from(oneOnOnes)
    .innerJoin(emp, eq(oneOnOnes.employeeId, emp.id))
    .innerJoin(interviewer, eq(oneOnOnes.interviewerId, interviewer.id))
    .where(and(...conditions))
    .limit(1);

  // 当事者でない場合も「見つかりません」で返す。存在の有無を伝えると、
  // 誰と誰が 1on1 をしたかが ID の総当たりで分かってしまう。
  if (!row) {
    return err('1on1記録が見つかりません');
  }

  return ok(row as OneOnOneDetail);
}

export async function createOneOnOne(
  ctx: AuthContext,
  input: CreateOneOnOneInput,
): Promise<Result<{ id: string }>> {
  authorize(ctx, 'create', 'one_on_one');

  // 1on1 は本人の悩みや評価に関わる。member は自分が当事者の記録だけ扱える。
  // admin 以上は人事・マネジメントの立場で全件を扱う。
  if (!hasMinRole(ctx, 'admin')) {
    const ownId = await getOwnEmployeeId(ctx);
    if (!ownId || (input.employeeId !== ownId && input.interviewerId !== ownId)) {
      return err('自分が対象者または面談者の1on1記録のみ作成できます');
    }
  }

  const [emp] = await db
    .select({ id: employees.id })
    .from(employees)
    .where(and(eq(employees.id, input.employeeId), eq(employees.orgId, ctx.orgId)))
    .limit(1);

  if (!emp) {
    return err('対象従業員が見つかりません');
  }

  const [inter] = await db
    .select({ id: employees.id })
    .from(employees)
    .where(and(eq(employees.id, input.interviewerId), eq(employees.orgId, ctx.orgId)))
    .limit(1);

  if (!inter) {
    return err('面談者が見つかりません');
  }

  // 本体と監査ログは同じトランザクションで書く（update / delete も同じ）。
  // 監査ログの INSERT だけが落ちると「記録の無い変更」が残るため（F-08）。
  const created = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(oneOnOnes)
      .values({
        orgId: ctx.orgId,
        employeeId: input.employeeId,
        interviewerId: input.interviewerId,
        heldOn: input.heldOn,
        notes: input.notes || null,
        // 0 は UI の「未評価」センチネル。DB の CHECK 制約は 1〜5 なので null に落とす。
        moodScore: input.moodScore || null,
      })
      .returning({ id: oneOnOnes.id });

    await writeAuditLog(
      ctx,
      'one_on_one.create',
      'one_on_one',
      row.id,
      {
        employeeId: input.employeeId,
        interviewerId: input.interviewerId,
        heldOn: input.heldOn,
      },
      tx,
    );

    return row;
  });

  return ok({ id: created.id });
}

export async function updateOneOnOne(
  ctx: AuthContext,
  input: UpdateOneOnOneInput,
): Promise<Result<void>> {
  authorize(ctx, 'update', 'one_on_one');

  const [current] = await db
    .select()
    .from(oneOnOnes)
    .where(and(eq(oneOnOnes.id, input.id), eq(oneOnOnes.orgId, ctx.orgId)))
    .limit(1);

  if (!current) {
    return err('1on1記録が見つかりません');
  }

  // 変更前と変更後の両方で当事者であることを求める。変更後だけを見ると
  // 他人同士の記録を自分の記録に見せかけて奪えるし、変更前だけを見ると
  // 自分が入った記録を作ってから他人同士の記録に付け替えられる。
  if (!hasMinRole(ctx, 'admin')) {
    const ownId = await getOwnEmployeeId(ctx);
    const isPartyBefore =
      !!ownId && (current.employeeId === ownId || current.interviewerId === ownId);
    const isPartyAfter = !!ownId && (input.employeeId === ownId || input.interviewerId === ownId);

    if (!isPartyBefore || !isPartyAfter) {
      return err('自分が対象者または面談者の1on1記録のみ編集できます');
    }
  }

  const changes: Record<string, { from: unknown; to: unknown }> = {};
  const updateData: Record<string, unknown> = { updatedAt: new Date() };

  const fields: [string, unknown, unknown][] = [
    ['employeeId', current.employeeId, input.employeeId],
    ['interviewerId', current.interviewerId, input.interviewerId],
    ['heldOn', current.heldOn, input.heldOn],
    ['notes', current.notes, input.notes || null],
    // create と同じく 0 は未評価。?? だと 0 がそのまま渡り
    // DB の CHECK 制約（1〜5）に違反する。
    ['moodScore', current.moodScore, input.moodScore || null],
  ];

  for (const [key, from, to] of fields) {
    if (to !== undefined && String(from) !== String(to)) {
      changes[key] = { from, to };
      updateData[key] = to;
    }
  }

  if (Object.keys(changes).length === 0) {
    return ok(undefined);
  }

  await db.transaction(async (tx) => {
    await tx
      .update(oneOnOnes)
      .set(updateData)
      .where(and(eq(oneOnOnes.id, input.id), eq(oneOnOnes.orgId, ctx.orgId)));

    await writeAuditLog(ctx, 'one_on_one.update', 'one_on_one', input.id, changes, tx);
  });

  return ok(undefined);
}

export async function deleteOneOnOne(ctx: AuthContext, id: string): Promise<Result<void>> {
  // 1on1 記録は本人の悩みや評価に関わる機微な情報を含み、認可マトリクス
  // (docs/database/authorization-matrix.md) でも member に削除権限を与えていない。
  // 既定の authorize() は viewer 以外の書き込みを通すため、明示的に admin 以上を要求する。
  // これが無いと member が他人の 1on1 記録を削除できてしまう。
  authorize(ctx, 'delete', 'one_on_one', (c) => hasMinRole(c, 'admin'));

  const [target] = await db
    .select({ id: oneOnOnes.id })
    .from(oneOnOnes)
    .where(and(eq(oneOnOnes.id, id), eq(oneOnOnes.orgId, ctx.orgId)))
    .limit(1);

  if (!target) {
    return err('1on1記録が見つかりません');
  }

  await db.transaction(async (tx) => {
    await tx.delete(oneOnOnes).where(and(eq(oneOnOnes.id, id), eq(oneOnOnes.orgId, ctx.orgId)));

    await writeAuditLog(ctx, 'one_on_one.delete', 'one_on_one', id, undefined, tx);
  });

  return ok(undefined);
}

export async function getEmployeesForOrg(ctx: AuthContext): Promise<EmployeeOption[]> {
  authorize(ctx, 'read', 'one_on_one');

  return db
    .select({
      id: employees.id,
      fullName: employees.fullName,
      employeeCode: employees.employeeCode,
    })
    .from(employees)
    .where(and(eq(employees.orgId, ctx.orgId), eq(employees.status, 'active')))
    .orderBy(asc(employees.fullName));
}
