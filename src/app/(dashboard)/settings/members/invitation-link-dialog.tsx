'use client';

import { Copy } from 'lucide-react';
import { toast } from 'sonner';

import { FormField, FormLabel } from '@/components/shared/form-field';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

export interface InvitationLink {
  email: string;
  token: string;
}

interface Props {
  /** null のあいだは閉じている。 */
  invitation: InvitationLink | null;
  onClose: () => void;
}

/**
 * 招待リンクを見せる。メールは送っていないので、リンクは招待した人が自分で渡す。
 */
export function InvitationLinkDialog({ invitation, onClose }: Props) {
  // 開くのは操作の後だけなので、サーバーでの描画時に window を読むことはない。
  const link = invitation ? `${window.location.origin}/invite/${invitation.token}` : '';

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(link);
      toast.success('招待リンクをコピーしました');
    } catch {
      // ブラウザが拒否したときや、https でない環境（API 自体が無い）。
      toast.error('コピーできませんでした。リンクを選択してコピーしてください');
    }
  }

  return (
    <Dialog open={!!invitation} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>招待リンク</DialogTitle>
          <DialogDescription>
            メールは送られません。このリンクを <strong>{invitation?.email ?? ''}</strong>{' '}
            さんに渡してください。リンクを知っている人は誰でも参加できるので、本人以外には見せないでください。
          </DialogDescription>
        </DialogHeader>
        <FormField>
          <FormLabel htmlFor="invitation-link">リンク</FormLabel>
          <div className="flex gap-2">
            <Input
              id="invitation-link"
              readOnly
              value={link}
              onFocus={(e) => e.currentTarget.select()}
            />
            <Button type="button" onClick={handleCopy}>
              <Copy className="mr-2 h-4 w-4" />
              コピー
            </Button>
          </div>
        </FormField>
      </DialogContent>
    </Dialog>
  );
}
