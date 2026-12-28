import { useCallback, useState } from 'react';
import { toast } from 'sonner';

import { escapeCsv } from '@/lib/csv';
import { fetchAllPages } from '@/lib/fetch-all-pages';
import { formatDateOnly } from '@/lib/format-date';
import { ok } from '@/lib/result';

import { fetchEmployees } from './actions';
import type { EmployeeStatus } from '@/types/employee';

interface CsvExportParams {
  search?: string;
  status?: EmployeeStatus;
  departmentId?: string;
}

/** 1回の取得件数。一覧の上限（`perPageField`）に合わせる。 */
const PER_PAGE = 100;

const BOM = '﻿';

const statusLabels: Record<string, string> = {
  active: '在籍',
  inactive: '休職',
  retired: '退職',
};

export function useEmployeeCsvExport() {
  const [isExporting, setIsExporting] = useState(false);

  const exportCsv = useCallback(async (params: CsvExportParams) => {
    setIsExporting(true);
    try {
      const result = await fetchAllPages(async (page) => {
        const res = await fetchEmployees({
          page,
          perPage: PER_PAGE,
          sort: 'employeeCode',
          order: 'asc',
          search: params.search,
          status: params.status,
          departmentId: params.departmentId,
        });
        return res.success ? ok({ items: res.data.employees, total: res.data.total }) : res;
      });

      if (!result.success) {
        toast.error(result.error);
        return;
      }

      const headers = [
        '社員番号',
        '氏名',
        'フリガナ',
        'メール',
        '部署',
        '役職',
        'ステータス',
        '入社日',
      ];
      const rows = result.data.map((emp) => [
        escapeCsv(emp.employeeCode),
        escapeCsv(emp.fullName),
        escapeCsv(emp.fullNameKana),
        escapeCsv(emp.email),
        escapeCsv(emp.departmentName),
        escapeCsv(emp.position),
        escapeCsv(statusLabels[emp.status] ?? emp.status),
        escapeCsv(emp.hiredOn),
      ]);

      const csv = BOM + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `employees_${formatDateOnly(new Date())}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error('CSV を出力できませんでした。時間をおいてやり直してください');
    } finally {
      setIsExporting(false);
    }
  }, []);

  return { exportCsv, isExporting };
}
