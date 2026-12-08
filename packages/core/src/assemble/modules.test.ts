import { assembleBlueprint, ecommerceFixture } from '@aipso/blueprint';
import { describe, expect, it } from 'vitest';
import { generatePackage } from '../generate';
import { pageComponent } from '../scaffold/s1';
import { buildPlan } from './modules';

const bp = assembleBlueprint({ ...ecommerceFixture, answers: {}, packVersion: '0.1.0' });

describe('buildPlan: nền tảng → module → tích hợp', () => {
  const plan = buildPlan(bp);
  const tasks = generatePackage(bp).tasks;

  it('nền tảng là T01–T03, tích hợp là task cuối, mỗi module một task', () => {
    expect(plan.foundation.taskIds).toEqual(['T01', 'T02', 'T03']);
    expect(plan.integration.taskIds).toEqual([tasks.at(-1)!.id]);
    expect(tasks).toHaveLength(3 + plan.modules.length + 1);
    for (const m of plan.modules) expect(m.taskIds).toHaveLength(1);
  });

  it('module theo thứ tự phụ thuộc', () => {
    const seen = new Set<string>();
    for (const m of plan.modules) {
      for (const d of m.dependsOn) expect(seen.has(d) || !plan.modules.some((x) => x.moduleId === d)).toBe(true);
      seen.add(m.moduleId!);
    }
  });

  it('vùng sở hữu không chồng nhau; mỗi trang (khác core) thuộc đúng một phần', () => {
    const owner = new Map<string, string>();
    for (const p of [plan.foundation, ...plan.modules]) {
      for (const z of p.zone) {
        expect(owner.has(z), `${z} thuộc cả ${owner.get(z)} và ${p.key}`).toBe(false);
        owner.set(z, p.key);
      }
    }
    for (const pg of bp.pages.filter((p) => p.group !== 'core')) {
      const file = `frontend/src/features/${pg.group}/${pageComponent(pg.route)}.tsx`;
      expect([plan.foundation, ...plan.modules].filter((p) => p.zone.includes(file)).length, pg.route).toBe(1);
    }
    for (const m of plan.modules) {
      expect(m.zone).toContain(`backend/src/modules/${m.moduleId}/**`);
      expect(m.zone).toContain(`frontend/src/features/_${m.moduleId}/**`);
      expect(m.restricted).toBe(true);
    }
    expect(plan.foundation.zone).toContain('frontend/src/features/core/**');
  });

  it('trang quản trị chia theo module, không dồn cả nhóm admin vào một module', () => {
    const adminOwners = new Set(bp.pages.filter((p) => p.group === 'admin').map((p) => [plan.foundation, ...plan.modules].find((x) => x.zone.includes(`frontend/src/features/admin/${pageComponent(p.route)}.tsx`))!.key));
    expect(adminOwners.size).toBeGreaterThan(3);
  });

  it('module đăng nhập thuộc nền tảng, không thành task module riêng', () => {
    const auth = bp.auth.loginEndpoint.split('/')[1]!;
    expect(plan.modules.some((m) => m.moduleId === auth)).toBe(false);
    expect(plan.foundation.zone).toContain(`backend/src/modules/${auth}/**`);
  });
});
