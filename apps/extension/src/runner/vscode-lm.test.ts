import { describe, expect, it } from 'vitest';
import { LlmRateLimitError, LlmUnavailableError } from '@aipso/llm';
import { handleVscodeLmRequest, IpcLmProvider, pickLmModel, type LmChatLike, type LmRequestMsg } from './vscode-lm.js';

const baseReq: LmRequestMsg = { type: 'lm.request', id: 'req-1', model: 'gemini-4-hydrogen', system: 'SYS', user: 'HI', maxTokens: 1024 };

const fakeModel = (over: Partial<LmChatLike> = {}, reply = 'OK'): LmChatLike => ({
  id: 'gemini-4-hydrogen',
  name: 'Gemini 4 Hydrogen',
  vendor: 'antigravity',
  family: 'gemini-4',
  sendRequest: async () => ({
    text: (async function* () { yield reply; })(),
  }),
  countTokens: async (s) => s.length,
  ...over,
});

describe('pickLmModel & handleVscodeLmRequest', () => {
  it('ưu tiên khớp exact id/family, rồi slug gemini, rồi model gemini/antigravity đầu tiên', () => {
    const claude = fakeModel({ id: 'claude-1', name: 'Claude', vendor: 'copilot', family: 'claude' });
    const gem = fakeModel({ id: 'antigravity-gemini-4-hydrogen', vendor: 'antigravity', family: 'gemini' });
    expect(pickLmModel([claude, gem], 'gemini-4-hydrogen')?.id).toBe('antigravity-gemini-4-hydrogen');
    expect(pickLmModel([claude], 'gemini-4-hydrogen')?.id).toBe('claude-1');
    expect(pickLmModel([], 'gemini-4-hydrogen')).toBeUndefined();
  });

  it('trả unavailable rõ ràng khi chưa có model nào trong vscode.lm', async () => {
    const r = await handleVscodeLmRequest({ selectChatModels: async () => [] }, baseReq);
    expect(r.ok).toBe(false);
    expect(r.errorKind).toBe('unavailable');
    expect(r.message).toMatch(/antigravity\.google\/cli\/install\.ps1/);
  });

  it('gửi text + ảnh, gom stream text và đếm token', async () => {
    const seen: unknown[][] = [];
    const m = fakeModel({
      sendRequest: async (msgs) => {
        seen.push(msgs);
        return { text: (async function* () { yield 'O'; yield 'K'; })() };
      },
    });
    const r = await handleVscodeLmRequest(
      {
        selectChatModels: async () => [m],
        createTextPart: (t) => ({ t }),
        createImagePart: (buf, mime) => ({ len: buf.byteLength, mime }),
        createUserMessage: (parts) => ({ parts }),
      },
      { ...baseReq, images: [{ mediaType: 'image/png', base64: 'AQID' }] },
    );
    expect(r).toMatchObject({ ok: true, text: 'OK', provider: 'vscode-lm', model: 'gemini-4-hydrogen' });
    expect((seen[0]![0] as { parts: unknown[] }).parts).toHaveLength(2);
  });

  it('IpcLmProvider ánh xạ lỗi unavailable và rate từ IPC', async () => {
    const pUn = new IpcLmProvider('gemini-4-hydrogen', async () => ({ type: 'lm.reply', id: '1', ok: false, errorKind: 'unavailable', message: 'no access' }));
    await expect(pUn.complete({ system: 's', user: 'u', maxTokens: 10 })).rejects.toBeInstanceOf(LlmUnavailableError);

    const pRate = new IpcLmProvider('gemini-4-hydrogen', async () => ({ type: 'lm.reply', id: '1', ok: false, errorKind: 'rate', message: '429' }));
    await expect(pRate.complete({ system: 's', user: 'u', maxTokens: 10 })).rejects.toBeInstanceOf(LlmRateLimitError);
  });
});
