/** 表示に使うタイムゾーン。サーバー（Vercel は UTC）とブラウザの差を出さないため固定する。 */
export const DISPLAY_TIME_ZONE = 'Asia/Tokyo';

/**
 * 日付だけを `YYYY-MM-DD` にする。`<input type="date">` の値やファイル名に使う。
 *
 * `toISOString().slice(0, 10)` は UTC の日付なので、日本時間の 0 時から 9 時までは
 * 前日になる。
 */
export function formatDateOnly(date: Date): string {
  // sv-SE は日付を ISO 8601 と同じ並びで返すロケール。
  return date.toLocaleDateString('sv-SE', { timeZone: DISPLAY_TIME_ZONE });
}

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
