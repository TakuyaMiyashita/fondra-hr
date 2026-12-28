/** 表示に使うタイムゾーン。サーバー（Vercel は UTC）とブラウザの差を出さないため固定する。 */
export const DISPLAY_TIME_ZONE = 'Asia/Tokyo';

/**
 * 「3分前」のような相対時刻にする。7日以上前は日付を返す。
 *
 * **`now` は必ず呼び出し側から渡す。** ここで `new Date()` を呼ぶと、サーバーの
 * 描画とブラウザのハイドレーションで別々の現在時刻を使うことになり、
 * 「たった今」と「1分前」の境目をまたいだときにハイドレーション不一致になる。
 */
export function formatRelativeTime(date: Date, now: Date): string {
  const diffMin = Math.floor((now.getTime() - date.getTime()) / 60000);
  const diffHour = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHour / 24);

  if (diffMin < 1) return 'たった今';
  if (diffMin < 60) return `${diffMin}分前`;
  if (diffHour < 24) return `${diffHour}時間前`;
  if (diffDay < 7) return `${diffDay}日前`;
  return date.toLocaleDateString('ja-JP', { timeZone: DISPLAY_TIME_ZONE });
}
