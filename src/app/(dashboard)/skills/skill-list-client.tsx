'use client';

import { MoreHorizontal, Pencil, Plus, Search, Sparkles, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { ListPagination } from '@/components/shared/list-pagination';
import { usePagedList } from '@/hooks/use-paged-list';
import { ok } from '@/lib/result';
import { roleAtLeast } from '@/lib/roles';
import type { Role } from '@/services/auth-context';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { SkillWithCount } from '@/types/skill';

import { fetchSkills } from './actions';
import { SkillDeleteDialog } from './skill-delete-dialog';
import { SkillFormDialog } from './skill-form-dialog';

interface Props {
  /** ボタンの出し分けに使う。防御の本体は Service Layer。 */
  role: Role;
  initialSkills: SkillWithCount[];
  initialTotal: number;
  perPage: number;
  categories: string[];
}

export function SkillListClient({ initialSkills, initialTotal, perPage, categories, role }: Props) {
  // スキルの作成・編集は member 以上、削除は admin 以上
  // （docs/database/authorization-matrix.md）。viewer は閲覧のみ。
  const canWrite = roleAtLeast(role, 'member');
  const canDelete = roleAtLeast(role, 'admin');
  const router = useRouter();
  const {
    items: skills,
    total,
    page,
    load,
  } = usePagedList({ items: initialSkills, total: initialTotal }, perPage);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [editSkill, setEditSkill] = useState<SkillWithCount | null>(null);
  const [deleteSkill, setDeleteSkill] = useState<SkillWithCount | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(null);

  function loadPage(targetPage: number, filters = { search, category: categoryFilter }) {
    // 入力の確定待ちで残っている検索は、これから行う取得で置き換わる。
    if (debounceRef.current) clearTimeout(debounceRef.current);

    return load(targetPage, async (p) => {
      const result = await fetchSkills({
        page: p,
        perPage,
        search: filters.search || undefined,
        category: filters.category || undefined,
      });
      return result.success ? ok({ items: result.data.skills, total: result.data.total }) : result;
    });
  }

  // 条件を変えたら1ページ目から見せる。
  function handleSearchChange(value: string) {
    setSearch(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      void loadPage(1, { search: value, category: categoryFilter });
    }, 300);
  }

  function handleCategoryChange(value: string) {
    setCategoryFilter(value);
    void loadPage(1, { search, category: value });
  }

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  function handleSuccess() {
    setCreateOpen(false);
    setEditSkill(null);
    setDeleteSkill(null);
    void loadPage(page);
    router.refresh();
  }

  return (
    <div className="mt-4 space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <InputGroup className="w-64">
            <InputGroupAddon align="inline-start">
              <Search className="h-4 w-4" />
            </InputGroupAddon>
            <InputGroupInput
              placeholder="スキル名で検索"
              aria-label="スキル名で検索"
              value={search}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                handleSearchChange(e.target.value)
              }
            />
          </InputGroup>
          {categories.length > 0 && (
            <Select
              items={{ __all__: 'すべて', ...Object.fromEntries(categories.map((c) => [c, c])) }}
              value={categoryFilter || '__all__'}
              onValueChange={(val) => handleCategoryChange(!val || val === '__all__' ? '' : val)}
            >
              <SelectTrigger className="w-40" aria-label="カテゴリで絞り込み">
                <SelectValue placeholder="カテゴリ" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">すべて</SelectItem>
                {categories.map((cat) => (
                  <SelectItem key={cat} value={cat}>
                    {cat}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
        {canWrite && (
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="mr-1.5 h-4 w-4" />
            スキルを追加
          </Button>
        )}
      </div>

      {skills.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 text-center">
          <Sparkles className="text-muted-foreground/50 h-12 w-12" />
          <h3 className="mt-4 text-lg font-semibold">スキルが登録されていません</h3>
          <p className="text-muted-foreground mt-2 text-sm">
            組織のスキルを定義して、従業員に割り当てましょう。
          </p>
          {canWrite && (
            <Button className="mt-6" onClick={() => setCreateOpen(true)}>
              <Plus className="mr-1.5 h-4 w-4" />
              最初のスキルを追加
            </Button>
          )}
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>スキル名</TableHead>
                  <TableHead>カテゴリ</TableHead>
                  <TableHead className="text-right">割当人数</TableHead>
                  {canWrite && <TableHead className="w-12" />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {skills.map((skill) => (
                  <TableRow key={skill.id} className="hover:bg-muted/50">
                    <TableCell className="font-medium">{skill.name}</TableCell>
                    <TableCell>
                      {skill.category ? (
                        <Badge variant="secondary">{skill.category}</Badge>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {skill.employeeCount > 0 ? (
                        <Badge variant="outline">{skill.employeeCount}人</Badge>
                      ) : (
                        <span className="text-muted-foreground">0人</span>
                      )}
                    </TableCell>
                    {canWrite && (
                      <TableCell>
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            aria-label={`${skill.name} の操作`}
                            render={<Button variant="ghost" size="icon-sm" />}
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => setEditSkill(skill)}>
                              <Pencil className="mr-2 h-4 w-4" />
                              編集
                            </DropdownMenuItem>
                            {canDelete && (
                              <DropdownMenuItem onClick={() => setDeleteSkill(skill)}>
                                <Trash2 className="mr-2 h-4 w-4" />
                                削除
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ListPagination page={page} perPage={perPage} total={total} onPageChange={loadPage} />
        </>
      )}

      <SkillFormDialog
        mode="create"
        open={createOpen}
        onOpenChange={setCreateOpen}
        categories={categories}
        onSuccess={handleSuccess}
      />

      {editSkill && (
        <SkillFormDialog
          mode="edit"
          open={true}
          categories={categories}
          onOpenChange={(open) => {
            if (!open) setEditSkill(null);
          }}
          defaultValues={editSkill}
          onSuccess={handleSuccess}
        />
      )}

      {deleteSkill && (
        <SkillDeleteDialog
          open={true}
          onOpenChange={(open) => {
            if (!open) setDeleteSkill(null);
          }}
          skillId={deleteSkill.id}
          skillName={deleteSkill.name}
          onSuccess={handleSuccess}
        />
      )}
    </div>
  );
}
