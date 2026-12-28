/**
 * CSV の1セルを組み立てる。
 *
 * **引用符で囲むだけでは足りない。** Excel や Google スプレッドシートは、
 * `=` `+` `-` `@` で始まるセルを数式として評価する。氏名や役職に
 * `=HYPERLINK("https://…")` のような値を登録されると、CSV を開いた人の手元で
 * 式が動く（CSV インジェクション）。登録できる人と開く人は別人なので、
 * 入力を信用せず出力側で無害化する。
 *
 * 先頭に `'` を足すと表計算ソフトは文字列として扱う。
 */

/**
 * 数式の開始とみなされる先頭文字。
 *
 * - タブと復帰は、読み込み時に読み飛ばされて次の文字が先頭になりうる
 * - 全角の `＝＋－＠` は、日本語環境の Excel が半角と同じに扱うことがある
 */
const FORMULA_PREFIX = /^[=+\-@\t\r＝＋－＠]/;

export function escapeCsv(value: string | null | undefined): string {
  if (value == null) return '';
  const text = FORMULA_PREFIX.test(value) ? `'${value}` : value;
  // 改行は \r 単体でも行区切りとして扱われるため、\n と同じく囲む。
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
