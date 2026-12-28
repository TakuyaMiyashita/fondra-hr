# ER図

## 全体図

```mermaid
erDiagram
    organizations ||--o{ memberships : has
    organizations ||--o{ invitations : has
    organizations ||--o{ departments : has
    organizations ||--o{ employees : has
    organizations ||--o{ skills : has
    organizations ||--o{ employee_skills : has
    organizations ||--o{ one_on_ones : has
    organizations ||--o{ evaluation_cycles : has
    organizations ||--o{ evaluations : has
    organizations ||--o{ audit_logs : has
    auth_users ||--o{ memberships : belongs_to
    auth_users |o--o{ employees : linked_to
    auth_users |o--o{ audit_logs : actor

    departments |o--o{ departments : parent
    departments |o--o{ employees : belongs_to
    employees ||--o{ employee_skills : has
    skills ||--o{ employee_skills : has
    employees ||--o{ one_on_ones : as_employee
    employees ||--o{ one_on_ones : as_interviewer
    evaluation_cycles ||--o{ evaluations : contains
    employees ||--o{ evaluations : evaluated
    employees ||--o{ evaluations : evaluator

    organizations {
        uuid id PK
        text name
        text slug UK
        text plan
        boolean is_demo
        timestamptz created_at
        timestamptz updated_at
    }

    memberships {
        uuid id PK
        uuid user_id FK
        uuid org_id FK
        text role
        timestamptz created_at
        timestamptz updated_at
    }

    invitations {
        uuid id PK
        uuid org_id FK
        text email
        text role
        uuid token UK
        timestamptz expires_at
        timestamptz accepted_at
        timestamptz created_at
    }

    departments {
        uuid id PK
        uuid org_id FK
        text name
        uuid parent_id FK
        timestamptz created_at
        timestamptz updated_at
    }

    employees {
        uuid id PK
        uuid org_id FK
        uuid user_id FK
        uuid department_id FK
        text employee_code
        text full_name
        text full_name_kana
        text email
        text position
        date hired_on
        date birth_date
        text avatar_path
        text status
        timestamptz created_at
        timestamptz updated_at
    }

    skills {
        uuid id PK
        uuid org_id FK
        text name
        text category
        timestamptz created_at
        timestamptz updated_at
    }

    employee_skills {
        uuid id PK
        uuid org_id FK
        uuid employee_id FK
        uuid skill_id FK
        int level
        date certified_at
        timestamptz created_at
        timestamptz updated_at
    }

    one_on_ones {
        uuid id PK
        uuid org_id FK
        uuid employee_id FK
        uuid interviewer_id FK
        date held_on
        text notes
        text ai_summary
        int mood_score
        timestamptz created_at
        timestamptz updated_at
    }

    evaluation_cycles {
        uuid id PK
        uuid org_id FK
        text name
        date period_start
        date period_end
        text status
        timestamptz created_at
        timestamptz updated_at
    }

    evaluations {
        uuid id PK
        uuid org_id FK
        uuid cycle_id FK
        uuid employee_id FK
        uuid evaluator_id FK
        jsonb ratings
        text comment
        text status
        timestamptz created_at
        timestamptz updated_at
    }

    audit_logs {
        uuid id PK
        uuid org_id FK
        uuid actor_user_id FK
        text action
        text resource_type
        uuid resource_id
        jsonb changes
        text ip
        timestamptz created_at
    }
```

## ユニーク制約

複数カラムにまたがるもの。単一カラムのユニーク制約（`organizations.slug` /
`invitations.token`）は図の `UK` で示した。

| テーブル          | カラム                                          | 用途                                         |
| ----------------- | ----------------------------------------------- | -------------------------------------------- |
| `memberships`     | `(user_id, org_id)`                             | ユーザーは1組織に1メンバーシップ             |
| `employees`       | `(org_id, employee_code)`                       | 組織内で社員番号は一意                       |
| `skills`          | `(org_id, name)`                                | 組織内でスキル名は一意                       |
| `employee_skills` | `(employee_id, skill_id)`                       | 1人1スキルにつき1レコード                    |
| `evaluations`     | `(org_id, cycle_id, employee_id, evaluator_id)` | 同一サイクルで同じ被評価者×評価者の評価は1件 |

**「存在を確かめてから書く」処理は、DB の一意制約とセットにすること。**
確認と書き込みの間に別のリクエストが入ると、アプリ側のチェックだけでは
重複を防げない。Service Layer は一意制約違反（`23505`）を拾って、
事前チェックと同じ文言に変換する（`src/services/db-errors.ts`）。

## 従業員の削除は外部キーで止める

`employees` を参照する外部キーのうち、**評価と 1on1 は `on delete restrict`**。

| 参照元                                       | 削除規則   | 理由                                                     |
| -------------------------------------------- | ---------- | -------------------------------------------------------- |
| `evaluations.employee_id` / `evaluator_id`   | `restrict` | 評価は**他人が書いた記録**でもある                       |
| `one_on_ones.employee_id` / `interviewer_id` | `restrict` | 面談者として実施した部下の記録が道連れになる             |
| `employee_skills.employee_id`                | `cascade`  | その従業員自身の属性でしかなく、他人の記録は損なわれない |

cascade のままだと、**従業員を1人消すだけでその人が評価者として書いた他人の評価と、
面談者として実施した部下の 1on1 まで黙って消える**。ローカルのデモデータでは、
1人の削除で計65件（本人が受けた評価・1on1 の7件を含む）が消えた。
Service Layer の `deleteEmployee` も件数を数えて拒否するが、Service Layer を
通らない経路のために DB 側でも止める（[ADR 0016](../adr/0016-employee-delete-is-blocked-anonymize-instead.md)）。

削除できない従業員の個人情報は `anonymizeEmployee` で落とす。

## ビュー

### employee_risk_scores

`security_invoker = true` で RLS がビュー経由でも適用される。

対象は `status = 'active'` の従業員。4軸スコア（各0-25点、合計0-100点）:

- **在籍期間**: 短いほど高リスク
- **1on1頻度**: 直近90日の回数が少ないほど高リスク
- **mood推移**: 直近3回の平均が低いほど高リスク
- **スキル変化**: 直近の更新が古いほど高リスク

リスクレベル: 0-33 = low, 34-66 = medium, 67-100 = high
