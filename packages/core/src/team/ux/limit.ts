import { totalmem } from 'node:os';

/**
 * Số trang vẽ + chụp cùng lúc: mỗi trang mở tới 2 tiến trình Edge. Máy từ 12 GB RAM vẽ 3 trang cùng lúc (các trang còn
 * lại sau khi chọn hướng xong một đợt, người dùng 07/12: vẽ nhanh hơn), máy nhỏ hơn 2 trang.
 */
export const UX_CONCURRENCY = totalmem() >= 12 * 2 ** 30 ? 3 : 2;

/**
 * Chạy `fn` cho từng phần tử, tối đa `limit` việc cùng lúc, giữ thứ tự kết quả. Một việc lỗi thì không bắt đầu thêm,
 * chờ các việc đang chạy xong rồi mới ném lỗi đầu tiên (tránh việc chạy ngầm ghi đè mockup khi Agent tổng làm lại).
 */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  let failed: { e: unknown } | null = null;
  const worker = async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        out[i] = await fn(items[i]!, i);
      } catch (e) {
        failed ??= { e };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  if (failed) throw (failed as { e: unknown }).e;
  return out;
}
