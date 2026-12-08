import { OutputTruncatedError } from '@aipso/llm';
import { describe, expect, it } from 'vitest';
import { dedupeTestIds, runSplitOnTruncation } from './pipeline';

describe('dedupeTestIds', () => {
  it('id trùng (model đánh số api và e2e riêng) → test sau nhận số trống kế tiếp trong scope, giữ thứ tự', () => {
    const t = (id: string, scope: string, level: string) => ({ id, scope, level });
    const out = dedupeTestIds([
      t('AT-R01-01', 'R01', 'api'), t('AT-R01-02', 'R01', 'api'),
      t('AT-R01-01', 'R01', 'e2e'), t('AT-R01-02', 'R01', 'e2e'),
      t('AT-R02-01', 'R02', 'api'),
    ]);
    expect(out.map((x) => x.id)).toEqual(['AT-R01-01', 'AT-R01-02', 'AT-R01-03', 'AT-R01-04', 'AT-R02-01']);
    expect(out[2]).toMatchObject({ scope: 'R01', level: 'e2e' });
  });

  it('không trùng thì giữ nguyên id (gói mẫu không đổi byte)', () => {
    const tests = [{ id: 'AT-R01-01', scope: 'R01' }, { id: 'AT-R01-05', scope: 'R01' }];
    expect(dedupeTestIds(tests)).toEqual(tests);
  });
});

describe('runSplitOnTruncation', () => {
  it('lô bị cắt thì chia đôi và chạy lại từng nửa, giữ thứ tự yêu cầu', async () => {
    const calls: string[] = [];
    const out = await runSplitOnTruncation(['R05', 'R06', 'R07', 'R08'], async (b) => {
      calls.push(b.join(','));
      if (b.length > 2) throw new OutputTruncatedError('bị cắt');
      return b.map((id) => `T-${id}`);
    });
    expect(out).toEqual([['T-R05', 'T-R06'], ['T-R07', 'T-R08']]);
    expect(calls).toEqual(['R05,R06,R07,R08', 'R05,R06', 'R07,R08']);
  });

  it('lô 1 yêu cầu vẫn bị cắt → ném lỗi (không chia được nữa)', async () => {
    await expect(runSplitOnTruncation(['SEC'], async () => { throw new OutputTruncatedError('bị cắt'); })).rejects.toBeInstanceOf(OutputTruncatedError);
  });

  it('lỗi khác không chia lô, ném ngay', async () => {
    let n = 0;
    await expect(runSplitOnTruncation(['R01', 'R02'], async () => { n += 1; throw new Error('JSON sai'); })).rejects.toThrow('JSON sai');
    expect(n).toBe(1);
  });
});
