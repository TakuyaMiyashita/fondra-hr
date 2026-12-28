import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { InvitationLinkDialog } from '@/app/(dashboard)/settings/members/invitation-link-dialog';
import { InviteDialog } from '@/app/(dashboard)/settings/members/invite-dialog';
import { inviteMemberAction } from '@/app/(dashboard)/settings/actions';
import { err, ok } from '@/lib/result';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/app/(dashboard)/settings/actions', () => ({ inviteMemberAction: vi.fn() }));

const LINK = `${window.location.origin}/invite/tok-1`;
const writeText = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }));
});
afterEach(() => vi.unstubAllGlobals());

describe('InvitationLinkDialog', () => {
  const open = () =>
    render(
      <InvitationLinkDialog
        invitation={{ email: 'new@example.com', token: 'tok-1' }}
        onClose={vi.fn()}
      />,
    );

  it('招待が無いあいだは何も出さない', () => {
    render(<InvitationLinkDialog invitation={null} onClose={vi.fn()} />);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('受諾画面のリンクと、誰に渡すものかを表示する', () => {
    open();

    expect(screen.getByRole('textbox', { name: 'リンク' })).toHaveValue(LINK);
    expect(screen.getByText('new@example.com')).toBeInTheDocument();
  });

  it('コピーを押すとリンクをクリップボードに入れる', async () => {
    writeText.mockResolvedValue(undefined);
    open();

    fireEvent.click(screen.getByRole('button', { name: 'コピー' }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('招待リンクをコピーしました'));
    expect(writeText).toHaveBeenCalledWith(LINK);
  });

  it('コピーできなかったら、成功したことにせず手で選ぶよう案内する', async () => {
    writeText.mockRejectedValue(new Error('NotAllowedError'));
    open();

    fireEvent.click(screen.getByRole('button', { name: 'コピー' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe('InviteDialog', () => {
  const submit = (onSuccess: () => void) => {
    render(<InviteDialog open onOpenChange={vi.fn()} onSuccess={onSuccess} />);
    fireEvent.change(screen.getByLabelText('メールアドレス'), {
      target: { value: 'new@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: '招待する' }));
  };

  it('作った招待のメールアドレスとトークンを呼び出し側に渡す', async () => {
    vi.mocked(inviteMemberAction).mockResolvedValue(ok({ token: 'tok-1' }));
    const onSuccess = vi.fn();
    submit(onSuccess);

    await waitFor(() =>
      expect(onSuccess).toHaveBeenCalledWith({ email: 'new@example.com', token: 'tok-1' }),
    );
    // メールは送っていないので「送信しました」とは言わない。
    expect(toast.success).toHaveBeenCalledWith('招待を作成しました');
  });

  it('失敗したらリンクの画面に進まない', async () => {
    vi.mocked(inviteMemberAction).mockResolvedValue(err('既にメンバーです'));
    const onSuccess = vi.fn();
    submit(onSuccess);

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('既にメンバーです'));
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
