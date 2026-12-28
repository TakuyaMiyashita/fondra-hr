import { and, asc, count, desc, eq, ilike, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { departments } from '@/db/schema/departments';
import { employeeSkills } from '@/db/schema/employee-skills';
import { employees } from '@/db/schema/employees';
import { authUsers, memberships } from '@/db/schema/memberships';
import { evaluationCycles } from '@/db/schema/evaluation-cycles';
import { evaluations } from '@/db/schema/evaluations';
import { oneOnOnes } from '@/db/schema/one-on-ones';
import { skills } from '@/db/schema/skills';
import { type Result, err, ok } from '@/lib/result';
import type { CreateEmployeeInput, EmployeeListQuery } from '@/lib/validations/employee';
import { writeAuditLog } from '@/services/audit-log';
import { isUniqueViolation } from '@/services/db-errors';
import type { AuthContext } from '@/services/auth-context';
import { authorize, hasMinRole } from '@/services/authorize';
import {
  canReadBirthDate,
  canReadEvaluationDetail,
  canReadPersonalData,
} from '@/services/field-visibility';
import { getOneOnOneScope, getOwnEmployeeId } from '@/services/self';
import type {
  DepartmentOption,
  Employee,
  EmployeeDetail,
  EmployeeListResult,
  EmployeeSkillRow,
  EvaluationRow,
  OneOnOneRow,
} from '@/types/employee';

export async function listEmployees(
  ctx: AuthContext,
  query: EmployeeListQuery,
): Promise<EmployeeListResult> {
  authorize(ctx, 'read', 'employee');

  const conditions = [eq(employees.orgId, ctx.orgId)];

  if (query.status) {
    conditions.push(eq(employees.status, query.status));
  }
  if (query.departmentId) {
    conditions.push(eq(employees.departmentId, query.departmentId));
  }
  if (query.search) {
    const pattern = `%${query.search}%`;
    conditions.push(
      or(
        ilike(employees.fullName, pattern),
        ilike(employees.fullNameKana, pattern),
        ilike(employees.employeeCode, pattern),
        ilike(employees.email, pattern),
      )!,
    );
  }

  const where = and(...conditions);

  const sortColumnMap = {
    employeeCode: employees.employeeCode,
    fullName: employees.fullName,
    email: employees.email,
    position: employees.position,
    hiredOn: employees.hiredOn,
    status: employees.status,
    createdAt: employees.createdAt,
  } as const;

  const sortCol = sortColumnMap[query.sort];
  const orderFn = query.order === 'asc' ? asc : desc;

  const offset = (query.page - 1) * query.perPage;

  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        id: employees.id,
        employeeCode: employees.employeeCode,
        fullName: employees.fullName,
        fullNameKana: employees.fullNameKana,
        email: employees.email,
        position: employees.position,
        departmentId: employees.departmentId,
        departmentName: departments.name,
        hiredOn: employees.hiredOn,
        status: employees.status,
        avatarPath: employees.avatarPath,
        createdAt: employees.createdAt,
      })
      .from(employees)
      .leftJoin(departments, eq(employees.departmentId, departments.id))
      .where(where)
      // ソート列は一意ではない（createdAt / status / position 等）。
      // タイブレーカーが無いとページ間で行の重複・欠落が起きるため id を併用する。
      .orderBy(orderFn(sortCol), asc(employees.id))
      .limit(query.perPage)
      .offset(offset),
    db.select({ total: count() }).from(employees).where(where),
  ]);

  return {
    employees: rows as Employee[],
    total,
  };
}

export async function getEmployee(ctx: AuthContext, id: string): Promise<Result<EmployeeDetail>> {
  authorize(ctx, 'read', 'employee');

  const [row] = await db
    .select({
      id: employees.id,
      employeeCode: employees.employeeCode,
      fullName: employees.fullName,
      fullNameKana: employees.fullNameKana,
      email: employees.email,
      position: employees.position,
      departmentId: employees.departmentId,
      departmentName: departments.name,
      hiredOn: employees.hiredOn,
      birthDate: employees.birthDate,
      status: employees.status,
      avatarPath: employees.avatarPath,
      userId: employees.userId,
      createdAt: employees.createdAt,
      updatedAt: employees.updatedAt,
    })
    .from(employees)
    .leftJoin(departments, eq(employees.departmentId, departments.id))
    .where(and(eq(employees.id, id), eq(employees.orgId, ctx.orgId)))
    .limit(1);

  if (!row) {
    return err('従業員が見つかりません');
  }

  // 生年月日は admin 以上と本人にだけ返す。従業員の read は全ロールに開いて
  // いるので、ここで落とさないと member / viewer に全員の生年月日が渡る。
  return ok({
    ...row,
    birthDate: canReadBirthDate(ctx, row.userId) ? row.birthDate : null,
  } as EmployeeDetail);
}

/**
 * 従業員レコードに紐付けるべきログインユーザーを、メールアドレスで解決する。
 *
 * 「このログインユーザーはどの従業員か」が分からないと、本人限定の操作
 * （自分が当事者の 1on1 だけ編集する等）を判定できない。招待フローは
 * アカウントのメールを招待レコードのメールに強制しているため、
 * メールアドレスがこのプロダクトでの実質的な結合キーになっている。
 *
 * 検索対象を「同じ組織のメンバー」に限定しているのが要。ここを
 * auth.users 全体にすると、他テナントのユーザーを自組織の従業員に
 * 紐付けられてしまう。
 *
 * 大文字小文字は無視する（ログイン時のメールは正規化されるが、
 * 従業員マスタ側は管理者の手入力で表記が揺れるため）。
 */
/** 事前チェックと一意制約違反の両方で使う。文言がずれると原因が同じでも別物に見える。 */
const DUPLICATE_EMPLOYEE_CODE = 'この社員番号は既に使用されています';

async function resolveLinkedUserId(orgId: string, email: string | null): Promise<string | null> {
  if (!email) return null;

  const [user] = await db
    .select({ id: authUsers.id })
    .from(memberships)
    .innerJoin(authUsers, eq(memberships.userId, authUsers.id))
    .where(and(eq(memberships.orgId, orgId), sql`lower(${authUsers.email}) = lower(${email})`))
    .limit(1);

  return user?.id ?? null;
}

function cleanInput(input: CreateEmployeeInput) {
  return {
    employeeCode: input.employeeCode,
    fullName: input.fullName,
    fullNameKana: input.fullNameKana || null,
    email: input.email || null,
    departmentId: input.departmentId || null,
    position: input.position || null,
    hiredOn: input.hiredOn || null,
    birthDate: input.birthDate || null,
    status: input.status,
  };
}

export async function createEmployee(
  ctx: AuthContext,
  input: CreateEmployeeInput,
): Promise<Result<{ id: string }>> {
  // 従業員レコードのメールアドレスはログインユーザーとの紐付けキーになる
  // （docs/database/authorization-matrix.md）。member が書き換えられると、
  // 任意の従業員レコードを「自分」に付け替えて本人限定の操作を奪えるため、
  // マスタ管理は admin 以上に限定する。
  authorize(ctx, 'create', 'employee', (c) => hasMinRole(c, 'admin'));

  const data = cleanInput(input);

  const existing = await db
    .select({ id: employees.id })
    .from(employees)
    .where(and(eq(employees.orgId, ctx.orgId), eq(employees.employeeCode, data.employeeCode)))
    .limit(1);

  if (existing.length > 0) {
    return err(DUPLICATE_EMPLOYEE_CODE);
  }

  const userId = await resolveLinkedUserId(ctx.orgId, data.email);

  // 上の存在チェックと INSERT の間に別のリクエストが同じ社員番号を
  // 入れることがある。同時実行を止められるのは DB の一意制約だけなので、
  // 違反を拾って事前チェックと同じメッセージに揃える。
  //
  // 本体と監査ログは同じトランザクションで書く。監査ログの INSERT だけが
  // 落ちると「記録の無い従業員」ができるため（F-08）。
  let created: { id: string };
  try {
    created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(employees)
        .values({ ...data, orgId: ctx.orgId, userId })
        .returning({ id: employees.id });

      // 氏名・メール等は writeAuditLog 側で伏せる（F-02）。
      await writeAuditLog(ctx, 'employee.create', 'employee', row.id, data, tx);

      return row;
    });
  } catch (e) {
    if (isUniqueViolation(e)) {
      return err(DUPLICATE_EMPLOYEE_CODE);
    }
    throw e;
  }

  return ok({ id: created.id });
}

export async function updateEmployee(
  ctx: AuthContext,
  id: string,
  input: Partial<CreateEmployeeInput>,
): Promise<Result<void>> {
  // create と同じ理由で admin 以上に限定する。
  authorize(ctx, 'update', 'employee', (c) => hasMinRole(c, 'admin'));

  const [current] = await db
    .select()
    .from(employees)
    .where(and(eq(employees.id, id), eq(employees.orgId, ctx.orgId)))
    .limit(1);

  if (!current) {
    return err('従業員が見つかりません');
  }

  if (input.employeeCode && input.employeeCode !== current.employeeCode) {
    const dup = await db
      .select({ id: employees.id })
      .from(employees)
      .where(and(eq(employees.orgId, ctx.orgId), eq(employees.employeeCode, input.employeeCode)))
      .limit(1);

    if (dup.length > 0) {
      return err(DUPLICATE_EMPLOYEE_CODE);
    }
  }

  const changes: Record<string, { from: unknown; to: unknown }> = {};
  const updateData: Record<string, unknown> = { updatedAt: new Date() };

  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    const cleaned = typeof value === 'string' && value === '' ? null : value;
    const currentVal = current[key as keyof typeof current];
    if (cleaned !== currentVal) {
      changes[key] = { from: currentVal, to: cleaned };
      updateData[key] = cleaned;
    }
  }

  // メールが変わったら紐付けを引き直す。一致するユーザーが居なくなった場合は
  // 解除する（古いメールのまま紐付けが残ると、別人の記録を「自分」として
  // 扱ってしまう）。メールを触っていない更新では紐付けに手を出さない。
  if ('email' in changes) {
    const userId = await resolveLinkedUserId(ctx.orgId, updateData.email as string | null);
    if (userId !== current.userId) {
      changes.userId = { from: current.userId, to: userId };
      updateData.userId = userId;
    }
  }

  if (Object.keys(changes).length === 0) {
    return ok(undefined);
  }

  try {
    await db.transaction(async (tx) => {
      await tx
        .update(employees)
        .set(updateData)
        .where(and(eq(employees.id, id), eq(employees.orgId, ctx.orgId)));

      await writeAuditLog(ctx, 'employee.update', 'employee', id, changes, tx);
    });
  } catch (e) {
    if (isUniqueViolation(e)) {
      return err(DUPLICATE_EMPLOYEE_CODE);
    }
    throw e;
  }

  return ok(undefined);
}

/**
 * 削除を止めるべき参照を数える。
 *
 * **評価と 1on1 は「他人が書いた記録」でもある。** 従業員を消すと、その人が
 * 評価者として書いた他人の評価と、面談者として実施した部下の 1on1 まで
 * 一緒に消える。被評価者側の履歴から欠落するので、削除の巻き添えにしてよい
 * データではない。DB 側も `on delete restrict` にしてあり、ここを外しても
 * 外部キーで止まる。
 *
 * `employee_skills` は数えない。スキル割当はその従業員自身の属性でしかなく、
 * 消えても他人の記録は損なわれない（cascade のまま）。
 */
async function countBlockingReferences(orgId: string, employeeId: string) {
  const [[evaluationRow], [oneOnOneRow]] = await Promise.all([
    db
      .select({ count: count() })
      .from(evaluations)
      .where(
        and(
          eq(evaluations.orgId, orgId),
          or(eq(evaluations.employeeId, employeeId), eq(evaluations.evaluatorId, employeeId)),
        ),
      ),
    db
      .select({ count: count() })
      .from(oneOnOnes)
      .where(
        and(
          eq(oneOnOnes.orgId, orgId),
          or(eq(oneOnOnes.employeeId, employeeId), eq(oneOnOnes.interviewerId, employeeId)),
        ),
      ),
  ]);

  return { evaluations: evaluationRow.count, oneOnOnes: oneOnOneRow.count };
}

export async function deleteEmployee(ctx: AuthContext, id: string): Promise<Result<void>> {
  authorize(ctx, 'delete', 'employee', (c) => hasMinRole(c, 'admin'));

  const [target] = await db
    .select({ id: employees.id, fullName: employees.fullName })
    .from(employees)
    .where(and(eq(employees.id, id), eq(employees.orgId, ctx.orgId)))
    .limit(1);

  if (!target) {
    return err('従業員が見つかりません');
  }

  // 部署・スキルの削除と同じ作法にする。参照が残っているものは消させない。
  const refs = await countBlockingReferences(ctx.orgId, id);
  if (refs.evaluations > 0 || refs.oneOnOnes > 0) {
    const parts: string[] = [];
    if (refs.evaluations > 0) parts.push(`評価${refs.evaluations}件`);
    if (refs.oneOnOnes > 0) parts.push(`1on1記録${refs.oneOnOnes}件`);
    return err(
      `${parts.join('・')}が紐づいているため削除できません。` +
        `退職した従業員はステータスを「退職」に変更してください。` +
        `個人情報を消す必要がある場合は「匿名化」を使ってください`,
    );
  }

  await db.transaction(async (tx) => {
    await tx.delete(employees).where(and(eq(employees.id, id), eq(employees.orgId, ctx.orgId)));

    // fullName は監査ログ側で伏せる（F-02）。キーは「誰を消したか」の
    // 手掛かりとして残すが、値は残さない。
    await writeAuditLog(ctx, 'employee.delete', 'employee', id, { fullName: target.fullName }, tx);
  });

  return ok(undefined);
}

/** 匿名化した従業員に入れる氏名。UI と監査ログの両方で同じ文言を使う。 */
const ANONYMIZED_NAME = '匿名化済みの従業員';

/**
 * 従業員マスタの個人情報を消す（レコードは残す）。
 *
 * **削除の代わりではなく、削除できない場合の受け皿。** 評価や 1on1 が
 * 紐づいた従業員は削除できないが、個人情報の削除請求には応える必要がある。
 * レコードを残したまま、氏名・カナ・メール・生年月日・アバター・
 * ログインユーザーとの紐付けを落とす。
 *
 * `employee_code` も置き換える。他システムとの突き合わせキーになり得るため。
 * NOT NULL かつ組織内で一意なので、id から決まる値を入れて衝突を避ける。
 *
 * **1on1 のメモや評価コメントの本文は消さない。** これらは他人が書いた
 * 記録であり、自動で消すと評価履歴そのものが壊れる。本文に個人情報が
 * 含まれている場合は個別に編集すること（`docs/adr/0016` の「積み残し」）。
 */
export async function anonymizeEmployee(ctx: AuthContext, id: string): Promise<Result<void>> {
  // 個人情報を落とす操作なので、更新権限（admin 以上）と揃える。
  authorize(ctx, 'update', 'employee', (c) => hasMinRole(c, 'admin'));

  const [target] = await db
    .select({ id: employees.id, fullName: employees.fullName, avatarPath: employees.avatarPath })
    .from(employees)
    .where(and(eq(employees.id, id), eq(employees.orgId, ctx.orgId)))
    .limit(1);

  if (!target) {
    return err('従業員が見つかりません');
  }

  if (target.fullName === ANONYMIZED_NAME) {
    return err('この従業員は既に匿名化されています');
  }

  await db.transaction(async (tx) => {
    await tx
      .update(employees)
      .set({
        fullName: ANONYMIZED_NAME,
        fullNameKana: null,
        email: null,
        birthDate: null,
        avatarPath: null,
        // 紐付けを残すと、本人限定の閲覧範囲がアカウント側から生き続ける。
        userId: null,
        employeeCode: `ANON-${id.slice(0, 8)}`,
        status: 'retired',
        updatedAt: new Date(),
      })
      .where(and(eq(employees.id, id), eq(employees.orgId, ctx.orgId)));

    // 監査ログに旧氏名は残さない。何を消したかの記録に個人情報を戻しては
    // 意味が無いため、消した事実と対象 id だけを残す。
    await writeAuditLog(ctx, 'employee.anonymize', 'employee', id, { anonymized: true }, tx);
  });

  return ok(undefined);
}

export async function getEmployeeSkills(
  ctx: AuthContext,
  employeeId: string,
): Promise<EmployeeSkillRow[]> {
  authorize(ctx, 'read', 'employee');

  return db
    .select({
      id: employeeSkills.id,
      skillId: employeeSkills.skillId,
      skillName: skills.name,
      skillCategory: skills.category,
      level: employeeSkills.level,
      certifiedAt: employeeSkills.certifiedAt,
    })
    .from(employeeSkills)
    .innerJoin(skills, eq(employeeSkills.skillId, skills.id))
    .where(and(eq(employeeSkills.employeeId, employeeId), eq(employeeSkills.orgId, ctx.orgId)))
    .orderBy(asc(skills.name));
}

export async function getEmployeeOneOnOnes(
  ctx: AuthContext,
  employeeId: string,
): Promise<OneOnOneRow[]> {
  authorize(ctx, 'read', 'employee');

  const interviewer = db
    .select({ id: employees.id, fullName: employees.fullName })
    .from(employees)
    .as('interviewer');

  // 1on1 一覧と同じ範囲に揃える。従業員詳細から回り込めば他人の面談メモが
  // 読める、という抜け道を作らない。
  const scope = await getOneOnOneScope(ctx);
  if (scope.kind === 'none') {
    return [];
  }

  const conditions = [eq(oneOnOnes.employeeId, employeeId), eq(oneOnOnes.orgId, ctx.orgId)];

  if (scope.kind === 'party') {
    conditions.push(
      or(
        eq(oneOnOnes.employeeId, scope.employeeId),
        eq(oneOnOnes.interviewerId, scope.employeeId),
      )!,
    );
  }

  return db
    .select({
      id: oneOnOnes.id,
      heldOn: oneOnOnes.heldOn,
      interviewerName: sql<string>`${interviewer.fullName}`,
      notes: oneOnOnes.notes,
      aiSummary: oneOnOnes.aiSummary,
      moodScore: oneOnOnes.moodScore,
    })
    .from(oneOnOnes)
    .innerJoin(interviewer, eq(oneOnOnes.interviewerId, interviewer.id))
    .where(and(...conditions))
    .orderBy(desc(oneOnOnes.heldOn));
}

export async function getEmployeeEvaluations(
  ctx: AuthContext,
  employeeId: string,
): Promise<EvaluationRow[]> {
  authorize(ctx, 'read', 'employee');

  const evaluator = db
    .select({ id: employees.id, fullName: employees.fullName })
    .from(employees)
    .as('evaluator');

  const rows = await db
    .select({
      id: evaluations.id,
      cycleName: evaluationCycles.name,
      evaluatorId: evaluations.evaluatorId,
      evaluatorName: sql<string>`${evaluator.fullName}`,
      status: evaluations.status,
      comment: evaluations.comment,
      createdAt: evaluations.createdAt,
    })
    .from(evaluations)
    .innerJoin(evaluationCycles, eq(evaluations.cycleId, evaluationCycles.id))
    .innerJoin(evaluator, eq(evaluations.evaluatorId, evaluator.id))
    .where(and(eq(evaluations.employeeId, employeeId), eq(evaluations.orgId, ctx.orgId)))
    .orderBy(desc(evaluations.createdAt));

  // admin 以上は無条件に見えるので、紐付けの解決（追加クエリ）を省く。
  const ownEmployeeId = canReadPersonalData(ctx) ? null : await getOwnEmployeeId(ctx);

  // evaluatorId は判定にだけ使い、呼び出し側には返さない。
  return rows.map((row) => ({
    id: row.id,
    cycleName: row.cycleName,
    evaluatorName: row.evaluatorName,
    status: row.status,
    comment: canReadEvaluationDetail(
      ctx,
      { evaluatorId: row.evaluatorId, employeeId, status: row.status },
      ownEmployeeId,
    )
      ? row.comment
      : null,
    createdAt: row.createdAt,
  }));
}

/**
 * アバターを差し替えてよいかだけを判定する（書き込みはしない）。
 *
 * Storage へのアップロードは Service Layer の外（Supabase Storage API）で
 * 起きる。`updateEmployeeAvatar` を呼ぶ前にここで弾かないと、権限の無い
 * ユーザーでも「ファイルだけは書き換わって DB は更新されない」状態を作れる。
 * 呼び出し順は「判定 → アップロード → DB 更新」であること。
 */
export async function assertCanUpdateAvatar(
  ctx: AuthContext,
  employeeId: string,
): Promise<Result<void>> {
  // アバターも従業員マスタの一部。更新権限は他のフィールドと揃える。
  authorize(ctx, 'update', 'employee', (c) => hasMinRole(c, 'admin'));

  const [target] = await db
    .select({ id: employees.id })
    .from(employees)
    .where(and(eq(employees.id, employeeId), eq(employees.orgId, ctx.orgId)))
    .limit(1);

  if (!target) {
    return err('従業員が見つかりません');
  }

  return ok(undefined);
}

export async function updateEmployeeAvatar(
  ctx: AuthContext,
  employeeId: string,
  avatarPath: string,
): Promise<Result<void>> {
  // アップロード前にも同じ判定を通しているが、ここでも独立に確かめる。
  // この関数だけを別経路から呼ばれても権限が漏れないようにするため。
  const allowed = await assertCanUpdateAvatar(ctx, employeeId);
  if (!allowed.success) {
    return allowed;
  }

  // Storage へのアップロードは呼び出し側（Server Action）で済んでおり、
  // このトランザクションには入らない。外部サービスの書き込みは DB の
  // ロールバックで戻せず、通信を待つあいだ接続も握り続けるため、入れてもいけない。
  await db.transaction(async (tx) => {
    await tx
      .update(employees)
      .set({ avatarPath, updatedAt: new Date() })
      .where(and(eq(employees.id, employeeId), eq(employees.orgId, ctx.orgId)));

    await writeAuditLog(ctx, 'employee.avatar_update', 'employee', employeeId, { avatarPath }, tx);
  });

  return ok(undefined);
}

export async function getDepartmentsForOrg(ctx: AuthContext): Promise<DepartmentOption[]> {
  authorize(ctx, 'read', 'employee');

  return db
    .select({ id: departments.id, name: departments.name })
    .from(departments)
    .where(eq(departments.orgId, ctx.orgId))
    .orderBy(asc(departments.name));
}
