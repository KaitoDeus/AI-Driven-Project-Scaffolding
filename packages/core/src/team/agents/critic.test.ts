import { describe, expect, it } from 'vitest';
import { G1_THRESHOLD, type CriticIssue } from '@aipso/contracts';
import type { AgentContext } from '../types';
import { planArchitecture } from './arch';
import { archStressTask, cleanIssues, CRITIC_MAX_PER_BATCH, CRITIC_PROMPTS, criticTask, qualityTask, scoreQuality } from './critic';
import { sample } from './fixtures';

describe('scoreQuality (chấm 29148 bằng code)', () => {
  it('bộ mẫu đầy đủ đạt 100 điểm, không có phát hiện', () => {
    const s = sample();
    const r = scoreQuality(s.confirmed, s.spec, s.domain, s.acceptance);
    expect(r.findings).toEqual([]);
    expect(r.score).toBe(100);
  });

  it('từ mơ hồ làm mất điểm đơn nghĩa, phát hiện gửi Spec', () => {
    const s = sample();
    s.spec.requirements[0]!.result = 'Hệ thống phản hồi nhanh và thân thiện';
    const r = scoreQuality(s.confirmed, s.spec, s.domain, s.acceptance);
    expect(r.byCriterion.unambiguous).toBe(50);
    expect(r.findings).toContainEqual(expect.objectContaining({ target: 'R01', criterion: 'unambiguous', owner: 'spec' }));
    expect(r.findings[0]!.message).toContain('nhanh');
  });

  it('bắt cả từ Validator bộ khung cấm (tùy chọn, TODO) ở ràng buộc và thông báo lỗi', () => {
    const s = sample();
    s.spec.requirements[0]!.constraints.push('Mật khẩu tùy chọn độ dài');
    s.spec.requirements[1]!.errors[0]!.message = 'TODO viết thông báo';
    const r = scoreQuality(s.confirmed, s.spec, s.domain, s.acceptance);
    expect(r.byCriterion.unambiguous).toBe(0);
    expect(r.findings.filter((f) => f.criterion === 'unambiguous').map((f) => f.target)).toEqual(['R01', 'R02']);
  });

  it('"tốt nghiệp" không bị coi là từ mơ hồ', () => {
    const s = sample();
    s.spec.requirements[0]!.description = 'Lưu năm tốt nghiệp của học viên';
    expect(scoreQuality(s.confirmed, s.spec, s.domain, s.acceptance).byCriterion.unambiguous).toBe(100);
  });

  it('requirement thiếu kịch bản lỗi: mất điểm kiểm chứng được, phát hiện gửi Tiêu chí chấp nhận', () => {
    const s = sample();
    s.acceptance.scenarios = s.acceptance.scenarios.filter((x) => !(x.requirement === 'R02' && x.kind === 'error'));
    const r = scoreQuality(s.confirmed, s.spec, s.domain, s.acceptance);
    expect(r.findings).toContainEqual(expect.objectContaining({ target: 'R02', criterion: 'verifiable', owner: 'acceptance' }));
    expect(r.score).toBeLessThan(100);
  });

  it('chức năng không có requirement và vai trò lạ: mất điểm truy vết', () => {
    const s = sample();
    s.confirmed.features.push({ id: 'F09', name: 'Xuất báo cáo', description: '', module: 'reports', priority: 'Should' });
    s.spec.requirements[1]!.roles = ['ROLE-GHOST'];
    const r = scoreQuality(s.confirmed, s.spec, s.domain, s.acceptance);
    expect(r.findings).toContainEqual(expect.objectContaining({ target: 'F09', criterion: 'traceable', owner: 'spec' }));
    expect(r.findings).toContainEqual(expect.objectContaining({ target: 'R02', criterion: 'traceable', owner: 'spec' }));
  });

  it('trạng thái không có đường vào và requirement không vai trò nào được phép: mất điểm đầy đủ, gửi Mô hình nghiệp vụ', () => {
    const s = sample();
    s.domain.states[0]!.states.push('Lưu trữ');
    s.domain.permissions = s.domain.permissions.filter((p) => p.requirement !== 'R02');
    const r = scoreQuality(s.confirmed, s.spec, s.domain, s.acceptance);
    expect(r.findings).toContainEqual(expect.objectContaining({ target: 'ST-ORDER', criterion: 'complete', owner: 'domain' }));
    expect(r.findings).toContainEqual(expect.objectContaining({ target: 'R02', criterion: 'complete', owner: 'domain' }));
  });

  it(`ngưỡng G1 là ${G1_THRESHOLD}`, () => {
    expect(G1_THRESHOLD).toBe(85);
  });
});

/* ------------------------------------------------------------ Phản biện dùng AI (FR-52, FR-55) */

type Draft = Parameters<AgentContext['openTicket']>[0];

/** Ngữ cảnh giả: AI trả lời theo hàm `reply`, ghi lại phiếu và lời gọi. */
function fakeCtx(inputs: Record<string, unknown>, reply: (promptVersion: string, data: Record<string, unknown>) => unknown) {
  const tickets: Draft[] = [];
  const calls: { promptVersion: string; data: Record<string, unknown> }[] = [];
  const ctx: AgentContext = {
    runId: 'r1',
    taskId: 'critic',
    attempt: 1,
    pass: 0,
    level: 'normal',
    inputs,
    feedback: [], progress: () => {}, usage: () => {},
    openTicket: (t) => tickets.push(t),
    call: async (req) => {
      const data = JSON.parse(req.user.match(/<du_lieu>([\s\S]*?)<\/du_lieu>/)![1]!) as Record<string, unknown>;
      calls.push({ promptVersion: req.promptVersion, data });
      return { text: JSON.stringify(reply(req.promptVersion, data)), tokensIn: 1, tokensOut: 1, cacheHit: false };
    },
  };
  return { ctx, tickets, calls };
}

const issue = (x: Partial<CriticIssue>): CriticIssue => ({ target: 'R01', kind: 'missing', severity: 'major', owner: 'spec', message: 'Thiếu', suggestion: '', ...x });

describe('cleanIssues (lọc lỗ hổng AI ghi)', () => {
  it('bỏ mã không có, chỉnh chủ sở hữu theo mã, bỏ trùng, xếp nặng trước', () => {
    const known = new Set(['R01', 'R02', 'ENT-ORDER', 'AC-R01-2']);
    const out = cleanIssues(
      [
        issue({ target: 'R99', message: 'Bịa mã' }),
        issue({ target: 'R02', severity: 'minor', message: 'Nhỏ' }),
        issue({ target: 'ENT-ORDER', owner: 'spec', message: 'Thiếu trường hủy' }),
        issue({ target: 'AC-R01-2', owner: 'spec', severity: 'critical', message: 'Sai thông báo' }),
        issue({ target: ' R02 ', severity: 'minor', message: 'nhỏ' }),
      ],
      known,
    );
    expect(out.map((x) => [x.target, x.owner, x.severity])).toEqual([
      ['AC-R01-2', 'acceptance', 'critical'],
      ['ENT-ORDER', 'domain', 'major'],
      ['R02', 'spec', 'minor'],
    ]);
  });
});

describe('qualityTask (G1, code chấm, luôn chạy)', () => {
  const inputsOf = (s = sample()) => ({ confirmed: s.confirmed, spec: s.spec, domain: s.domain, acceptance: s.acceptance });

  it('đạt ngưỡng: không mở phiếu, không gọi AI; cổng G1 đạt', async () => {
    const { ctx, tickets, calls } = fakeCtx(inputsOf(), () => ({ issues: [] }));
    const t = qualityTask();
    const r = await t.run(ctx);
    expect(t).toMatchObject({ gateId: 'G1', inputs: ['confirmed', 'spec', 'domain'], optionalInputs: ['acceptance'] });
    expect(r).toMatchObject({ score: 100, ticketsOpened: 0 });
    expect(t.gate!(r, {})).toEqual([]);
    expect(tickets).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('dưới ngưỡng: mỗi Agent sở hữu một phiếu critical, chỉ 1 vòng', async () => {
    const s = sample();
    s.spec.requirements[0]!.result = 'Phản hồi nhanh';
    s.spec.requirements[1]!.result = 'Thân thiện';
    s.spec.requirements[0]!.title = 'Đăng nhập và đăng xuất';
    s.spec.requirements[1]!.title = 'Đặt món, hủy món';
    const { ctx, tickets } = fakeCtx(inputsOf(s), () => ({ issues: [] }));
    const t = qualityTask();
    const r = await t.run(ctx);
    expect(r.score).toBeLessThan(G1_THRESHOLD);
    expect(t.gate!(r, {})).not.toEqual([]);
    expect(tickets).toEqual([expect.objectContaining({ artifact: 'spec', severity: 'critical', maxRounds: 1 })]);
    expect(tickets[0]!.detail).toContain('từ mơ hồ');
  });

  it('không bật Tiêu chí chấp nhận: bỏ tiêu chí kiểm chứng được, điểm chia trên 4 tiêu chí', async () => {
    const s = sample();
    const r = scoreQuality(s.confirmed, s.spec, s.domain);
    expect(r.byCriterion).not.toHaveProperty('verifiable');
    expect(r.score).toBe(100);
    const { ctx } = fakeCtx({ confirmed: s.confirmed, spec: s.spec, domain: s.domain }, () => ({ issues: [] }));
    expect((await qualityTask().run(ctx)).score).toBe(100);
  });
});

describe('criticTask (FR-52: AI chỉ bắt lỗi nặng, 1 vòng)', () => {
  const inputsOf = (s = sample()) => {
    const review = scoreQuality(s.confirmed, s.spec, s.domain, s.acceptance);
    return { confirmed: s.confirmed, spec: s.spec, domain: s.domain, acceptance: s.acceptance, review: { ...review, issues: [], ticketsOpened: 0 } };
  };

  it('không có lỗ hổng: không mở phiếu', async () => {
    const { ctx, tickets, calls } = fakeCtx(inputsOf(), () => ({ issues: [] }));
    const t = criticTask();
    const r = await t.run(ctx);
    expect(t.output.kind).toBe('criticReview');
    expect(t.version).toBe(CRITIC_PROMPTS.review);
    expect(r).toEqual({ issues: [], ticketsOpened: 0 });
    expect(tickets).toEqual([]);
    expect(calls.map((c) => c.promptVersion)).toEqual([CRITIC_PROMPTS.review]);
  });

  it('chỉ lỗ hổng critical mở phiếu (1 vòng); major, minor chỉ ghi lại', async () => {
    const { ctx, tickets } = fakeCtx(inputsOf(), () => ({
      issues: [
        issue({ target: 'BR-01', kind: 'contradiction', severity: 'critical', owner: 'spec', message: 'BR-01 cho 20 món, R02 cho 50 món', suggestion: 'Thống nhất 20 món mỗi đơn' }),
        issue({ target: 'R01', kind: 'missing', severity: 'major', message: 'Thiếu thông báo khi hết hàng' }),
        issue({ target: 'R01', kind: 'unclear', severity: 'minor', message: 'Chưa nói có ghi nhớ đăng nhập' }),
      ],
    }));
    const r = await criticTask().run(ctx);
    expect(r.issues).toHaveLength(3);
    expect(r.ticketsOpened).toBe(1);
    expect(tickets).toEqual([expect.objectContaining({ artifact: 'domain', severity: 'critical', maxRounds: 1 })]);
    expect(tickets[0]!.detail).toContain('Cách sửa: Thống nhất 20 món mỗi đơn');
    expect(tickets[0]!.detail).not.toContain('hết hàng');
  });

  it('lượt duyệt lại sau khi sửa (pass ≥ 1): không mở phiếu nữa, chỉ ghi lại', async () => {
    const { ctx, tickets } = fakeCtx(inputsOf(), () => ({ issues: [issue({ target: 'R02', kind: 'contradiction', severity: 'critical', message: 'R02 cho 10 ly, BR-01 cho 12 ly' })] }));
    ctx.pass = 1;
    const r = await criticTask().run(ctx);
    expect(r.issues).toHaveLength(1);
    expect(r.ticketsOpened).toBe(0);
    expect(tickets).toEqual([]);
  });

  it('có tài liệu yêu cầu: AI nhận phần trích (dẫn nguồn) để bắt chỗ trái tài liệu', async () => {
    const extracted = { items: [{ id: 'X01', role: 'Khách hàng', action: 'Đặt đơn không cần tài khoản', data: [], constraints: [], source: { file: 'SRS.docx', loc: 'đoạn 14' }, flags: [], note: '' }], conflicts: [] };
    const { ctx, calls } = fakeCtx({ ...inputsOf(), extracted }, () => ({ issues: [] }));
    const t = criticTask(true);
    expect(t.optionalInputs).toContain('extracted');
    await t.run(ctx);
    expect(JSON.stringify(calls[0]!.data.taiLieu)).toContain('Đặt đơn không cần tài khoản');
  });

  it(`mỗi lô giữ tối đa ${CRITIC_MAX_PER_BATCH} lỗ hổng, nặng trước`, async () => {
    const many = Array.from({ length: 14 }, (_, k) => issue({ target: k % 2 ? 'R01' : 'R02', severity: k === 13 ? 'critical' : 'minor', message: `Lỗ hổng ${k}` }));
    const { ctx } = fakeCtx(inputsOf(), () => ({ issues: many }));
    const r = await criticTask().run(ctx);
    expect(CRITIC_MAX_PER_BATCH).toBe(5);
    expect(r.issues).toHaveLength(CRITIC_MAX_PER_BATCH);
    expect(r.issues[0]).toMatchObject({ severity: 'critical', message: 'Lỗ hổng 13' });
  });

  it('đề lớn chia lô 15 requirement, mỗi lô chỉ mang kịch bản của lô đó, các lô cùng chạy', async () => {
    const s = sample();
    const base = s.spec.requirements[1]!;
    s.spec.requirements = Array.from({ length: 31 }, (_, k) => ({ ...base, id: `R${String(k + 1).padStart(2, '0')}` }));
    s.acceptance.scenarios = s.spec.requirements.map((r) => ({ id: `AC-${r.id}-1`, requirement: r.id, kind: 'happy' as const, given: 'g', when: 'w', then: 't' }));
    const { ctx, calls } = fakeCtx(inputsOf(s), () => ({ issues: [] }));
    await criticTask().run(ctx);
    expect(calls.map((c) => (c.data.phanCanDoc as unknown[]).length)).toEqual([15, 15, 1]);
    expect((calls[2]!.data.kichBan as { requirement: string }[]).map((x) => x.requirement)).toEqual(['R31']);
    expect((calls[0]!.data.tatCaRequirement as unknown[]).length).toBe(31);
  });
});

describe('archStressTask (FR-55: sức chịu kiến trúc với lộ trình)', () => {
  const setup = (roadmap = true) => {
    const s = sample();
    const arch = planArchitecture(s.confirmed, s.spec, s.domain, roadmap ? s.proposal.roadmap : []);
    return { arch, domain: s.domain };
  };

  it('không có lộ trình thì không gọi AI', async () => {
    const { arch, domain } = setup(false);
    const { ctx, calls } = fakeCtx({ architecture: arch, domain }, () => ({ items: [] }));
    expect(await archStressTask().run(ctx)).toEqual({ items: [], ticketsOpened: 0 });
    expect(calls).toEqual([]);
  });

  it('phải sửa lõi: chỉ ghi vào kết quả cho báo cáo, không gửi phiếu (không kéo phân tích chạy lại)', async () => {
    const { arch, domain } = setup();
    const { ctx, tickets, calls } = fakeCtx({ architecture: arch, domain }, () => ({
      items: [
        {
          name: 'Tích điểm',
          verdict: 'core-change',
          modules: ['orders'],
          coreChanges: [
            { owner: 'domain', target: 'ENT-ORDER', change: 'Thêm trường tổng tiền để tính điểm' },
            { owner: 'architecture', target: 'orders', change: 'Tách phần thanh toán khỏi orders' },
          ],
          note: '',
        },
      ],
    }));
    const r = await archStressTask().run(ctx);
    expect(calls[0]!.promptVersion).toBe(CRITIC_PROMPTS.stress);
    expect(r.items[0]).toMatchObject({ name: 'Tích điểm', verdict: 'core-change' });
    expect(r.items[0]!.coreChanges).toHaveLength(2);
    expect(r.ticketsOpened).toBe(0);
    expect(tickets).toEqual([]);
  });

  it('core-change trỏ tới mã không có thì hạ về mở rộng; chức năng AI bỏ sót vẫn có trong kết quả', async () => {
    const { arch, domain } = setup();
    const { ctx, tickets } = fakeCtx({ architecture: arch, domain }, () => ({
      items: [{ name: 'Không có trong lộ trình', verdict: 'fits', modules: [], coreChanges: [], note: '' }],
    }));
    const r = await archStressTask().run(ctx);
    expect(r.items).toEqual([expect.objectContaining({ name: 'Tích điểm', verdict: 'extend' })]);
    expect(r.items[0]!.note).toContain('AI chưa trả kết luận');
    expect(tickets).toEqual([]);

    const bad = fakeCtx({ architecture: arch, domain }, () => ({
      items: [{ name: 'Tích điểm', verdict: 'core-change', modules: ['orders'], coreChanges: [{ owner: 'domain', target: 'ENT-GHOST', change: 'Bịa' }], note: '' }],
    }));
    const r2 = await archStressTask().run(bad.ctx);
    expect(r2.items[0]!.verdict).toBe('extend');
    expect(bad.tickets).toEqual([]);
  });
});
