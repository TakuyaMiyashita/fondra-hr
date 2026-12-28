import type { Role } from '@/services/auth-context';

export interface OrgInfo {
  id: string;
  name: string;
  slug: string;
  plan: string;
}

export interface OrgMember {
  id: string;
  userId: string;
  email: string | null;
  role: Role;
  createdAt: Date;
}

export interface PendingInvitation {
  id: string;
  email: string;
  role: Role;
  /** 招待リンクに入る値。知っていれば参加できるので、admin 以上にだけ渡す。 */
  token: string;
  expiresAt: Date;
  createdAt: Date;
}
