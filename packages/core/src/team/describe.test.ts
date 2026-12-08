import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENT_IDS } from '@aipso/contracts';
import { describe, expect, it } from 'vitest';
import { checkProfiles, describeAgents } from './describe';
import { t } from './test-helpers';
import { AGENT_PROFILES } from './profiles';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');

describe('hồ sơ Agent', () => {
  it('có đủ 13 AgentId', () => {
    expect(Object.keys(AGENT_PROFILES).sort()).toEqual([...AGENT_IDS].sort());
    expect(checkProfiles([])).toEqual([]);
  });
  it('báo việc ghi artifact ngoài hồ sơ', () => {
    expect(checkProfiles([t('x', [], 'architecture', 'analyze', 'spec')])).toContain('Việc x (spec) ghi architecture nhưng hồ sơ không khai báo');
  });
  it('báo việc đọc artifact ngoài hồ sơ; module:* khớp module:<tên>', () => {
    expect(checkProfiles([t('x', ['ui'], 'spec', 'analyze', 'spec')])).toContain('Việc x (spec) đọc ui nhưng hồ sơ không khai báo');
    expect(checkProfiles([t('m', ['architecture'], 'module:orders', 'design', 'design')])).toEqual([]);
  });
});

describe('file mô tả', () => {
  it('sinh README.md và 13 file <agent>.md; orchestrator.md có vòng điều phối', () => {
    const docs = describeAgents();
    expect(Object.keys(docs)).toHaveLength(14);
    expect(docs['README.md']).toContain('| Agent |');
    expect(docs['orchestrator.md']).toContain('## Vòng điều phối');
    expect(docs['orchestrator.md']).toContain('fix-from-log');
    expect(docs['spec.md']).toContain('## Luồng xử lý');
    for (const text of Object.values(docs)) {
      expect(text.endsWith('\n')).toBe(true);
      expect(text).not.toContain('\r');
    }
  });
  it('docs/agents/ khớp từng byte với describeAgents() — chạy npm run agents:doc nếu trượt', () => {
    for (const [name, text] of Object.entries(describeAgents())) {
      expect(readFileSync(join(repoRoot, 'docs', 'agents', name), 'utf8'), name).toBe(text);
    }
  });
});
