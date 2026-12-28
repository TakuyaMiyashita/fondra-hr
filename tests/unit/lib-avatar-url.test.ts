import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getAvatarUrl } from '@/lib/avatar-url';

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient }));

const from = vi.fn();
const createSignedUrl = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  from.mockReturnValue({ createSignedUrl });
  createClient.mockResolvedValue({ storage: { from } });
});

describe('getAvatarUrl', () => {
  it('非公開バケットの画像を、期限付きの URL にする', async () => {
    createSignedUrl.mockResolvedValue({ data: { signedUrl: 'https://x/signed' }, error: null });

    expect(await getAvatarUrl('org-1/emp-1/avatar.png')).toBe('https://x/signed');
    expect(from).toHaveBeenCalledWith('avatars');
    expect(createSignedUrl).toHaveBeenCalledWith('org-1/emp-1/avatar.png', 3600);
  });

  it('画像が無ければ Storage に問い合わせない', async () => {
    expect(await getAvatarUrl(null)).toBeNull();
    expect(createClient).not.toHaveBeenCalled();
  });

  it('URL を作れなければ null を返し、理由はサーバー側に残す', async () => {
    // 画像が出ないだけで従業員詳細を丸ごと落とさない。
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    createSignedUrl.mockResolvedValue({ data: null, error: { message: 'Object not found' } });

    expect(await getAvatarUrl('org-1/emp-1/avatar.png')).toBeNull();
    expect(consoleError).toHaveBeenCalledWith(expect.any(String), { message: 'Object not found' });
    consoleError.mockRestore();
  });
});
