import type { NextConfig } from 'next';

/**
 * 全レスポンスに付けるセキュリティヘッダー。
 *
 * - `Content-Security-Policy` — nonce が無くても効く項目だけを先に閉じる。
 *   - `frame-ancestors 'none'` — 他サイトの iframe への埋め込みを禁じる
 *     （メンバー削除・ロール変更などを重ねて押させるクリックジャッキング対策）
 *   - `base-uri 'self'` — `<base>` を差し込まれて相対 URL の行き先を変えられるのを防ぐ
 *   - `form-action 'self'` — フォームの送信先を外部に変えられるのを防ぐ
 *   - `object-src 'none'` — プラグインの埋め込みを使っていないので閉じる
 *
 *   **`script-src` は入れていない。** Next.js はインラインスクリプトを出すため
 *   nonce が要り、全ページが動的レンダリングになる。入れるときは別に設計する。
 * - `X-Frame-Options: DENY` — `frame-ancestors` を解さない古いブラウザ向けの同じ指定。
 * - `X-Content-Type-Options: nosniff` — Content-Type を推測させない。
 * - `Referrer-Policy: strict-origin-when-cross-origin` — 外部へはオリジンだけ送る。
 *   パス（従業員 ID 等）を外部に漏らさない。
 * - `Permissions-Policy` — 使っていないブラウザ機能を明示的に閉じる。
 */
export const securityHeaders = [
  {
    key: 'Content-Security-Policy',
    value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const nextConfig: NextConfig = {
  // X-Powered-By: Next.js を出さない（使っているフレームワークを宣伝しない）。
  poweredByHeader: false,
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
