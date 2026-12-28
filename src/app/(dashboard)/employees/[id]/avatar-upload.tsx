'use client';

import { Camera, Loader2 } from 'lucide-react';
import Image from 'next/image';
import { useRef, useState, useTransition } from 'react';
import { toast } from 'sonner';

import { uploadAvatarAction } from '../actions';

interface Props {
  employeeId: string;
  fullName: string;
  avatarPath: string | null;
  /**
   * アバターを差し替えられるか（admin 以上）。
   *
   * false のときは押せるボタンとして描画しない。Storage ポリシーと
   * Service Layer の両方で弾いているので押しても失敗するだけだが、
   * 出来ない操作を出しておくのは案内として不親切。
   */
  canUpload: boolean;
}

function getInitials(name: string): string {
  const parts = name.split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

export function AvatarUpload({ employeeId, fullName, avatarPath, canUpload }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const initials = getInitials(fullName);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 2 * 1024 * 1024) {
      toast.error('ファイルサイズは2MB以下にしてください');
      return;
    }

    const url = URL.createObjectURL(file);
    setPreview(url);

    const formData = new FormData();
    formData.append('file', file);

    startTransition(async () => {
      const result = await uploadAvatarAction(employeeId, formData);
      if (result.success) {
        setPreview(result.data.path);
        toast.success('アバターを更新しました');
      } else {
        setPreview(null);
        toast.error(result.error);
      }
    });
  }

  const displaySrc = preview ?? avatarPath;

  const face = displaySrc ? (
    <Image src={displaySrc} alt={fullName} fill className="object-cover" unoptimized />
  ) : (
    <span className="text-muted-foreground text-lg font-semibold">{initials}</span>
  );

  // 写真とボタンを分け、ボタンは写真の上に重ねる。イニシャルは写真の代わりであって
  // ボタンの名前ではない。中に入れると、見えている文字と読み上げられる名前が食い違い、
  // 画面の文字を読んで操作する音声入力から押せない（WCAG 2.5.3）。
  return (
    <div className="relative h-16 w-16 shrink-0">
      <div className="bg-muted absolute inset-0 flex items-center justify-center overflow-hidden rounded-full">
        {face}
      </div>
      {/* 権限が無いときは見た目だけ。押せない操作を button として置くと、
          フォーカスが当たってスクリーンリーダーに読み上げられる。 */}
      {canUpload && (
        <>
          <button
            type="button"
            aria-label="プロフィール写真を変更"
            className="absolute inset-0 flex items-center justify-center rounded-full bg-black/40 opacity-0 transition-opacity hover:opacity-100 focus-visible:opacity-100"
            onClick={() => inputRef.current?.click()}
            disabled={isPending}
          >
            {isPending ? (
              <Loader2 className="h-5 w-5 animate-spin text-white" />
            ) : (
              <Camera className="h-5 w-5 text-white" />
            )}
          </button>
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={handleFileChange}
          />
        </>
      )}
    </div>
  );
}
