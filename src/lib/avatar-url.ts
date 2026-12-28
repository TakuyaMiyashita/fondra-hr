import { createClient } from '@/lib/supabase/server';

/** 署名 URL の有効期間（秒）。画面を描画するたびに作り直す。 */
const EXPIRES_IN_SECONDS = 60 * 60;

/**
 * アバターを表示するための期限付き URL を作る。
 *
 * `avatars` は非公開バケットなので、公開 URL（`getPublicUrl`）では読めない。
 * 署名はログイン中のユーザーの権限で行うため、他組織の画像は Storage の
 * ポリシーで弾かれる。
 *
 * 作れなければ null を返す。画像が出ないだけで画面ごと落とす理由は無く、
 * 呼び出し側はイニシャルを表示する。
 */
export async function getAvatarUrl(avatarPath: string | null): Promise<string | null> {
  if (!avatarPath) return null;

  const supabase = await createClient();
  const { data, error } = await supabase.storage
    .from('avatars')
    .createSignedUrl(avatarPath, EXPIRES_IN_SECONDS);

  if (error) {
    console.error('[getAvatarUrl] createSignedUrl failed', error);
    return null;
  }

  return data.signedUrl;
}
