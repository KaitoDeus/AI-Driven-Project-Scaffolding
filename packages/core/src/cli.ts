#!/usr/bin/env node
import { FIXTURES, ProjectInput, type FixtureName } from '@aipso/blueprint';
import { createProvider, FileCache, TokenMeter, type StepRecord } from '@aipso/llm';
import { readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { writeFiles, zipFiles } from './package';
import { analyzeProject, buildPackage, designProject, mockResponses } from './pipeline';

const HELP = `AIPSO CLI – sinh gói ngữ cảnh

  aipso generate --fixture ecommerce --out <thư mục> [--zip]
  aipso generate --input <input.json> [--answers <answers.json>] --out <thư mục> [--zip]
      --provider mock|anthropic|openai   (mặc định: biến LLM_PROVIDER hoặc mock)
      --model <model id chính xác>        (bắt buộc khi không phải mock)
      --budget <token>                    (mặc định 800000)

Chế độ mock dùng đầu ra dựng sẵn của fixture (không cần API key).`;

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      fixture: { type: 'string' },
      input: { type: 'string' },
      answers: { type: 'string' },
      out: { type: 'string' },
      zip: { type: 'boolean', default: false },
      provider: { type: 'string' },
      model: { type: 'string' },
      budget: { type: 'string' },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help || positionals[0] !== 'generate') { console.log(HELP); process.exit(values.help ? 0 : 1); }
  if (!values.out) throw new Error('Thiếu --out');

  const fixtureName = (values.fixture ?? 'ecommerce') as FixtureName;
  const input = values.input ? ProjectInput.parse(JSON.parse(readFileSync(values.input, 'utf8'))) : FIXTURES[fixtureName].input;
  const answers: Record<string, string> = values.answers ? JSON.parse(readFileSync(values.answers, 'utf8')) : {};
  const providerName = values.provider ?? process.env.LLM_PROVIDER ?? 'mock';
  const provider = createProvider({
    provider: providerName,
    model: values.model ?? process.env.LLM_MODEL,
    anthropicKey: process.env.ANTHROPIC_API_KEY,
    geminiKey: process.env.GEMINI_API_KEY,
    openaiKey: process.env.OPENAI_API_KEY,
    mockResponses: mockResponses(fixtureName),
  });
  const meter = new TokenMeter(Number(values.budget ?? process.env.LLM_TOKEN_BUDGET ?? 800000));
  const steps: StepRecord[] = [];
  const outDir = resolve(values.out);
  const deps = { provider, meter, cache: provider.name === 'mock' ? undefined : new FileCache(join(outDir, '..', '.aipso-cache')), onStep: (s: StepRecord) => { steps.push(s); } };
  const log = (m: string) => console.log(m);

  log(`▶ Provider: ${provider.name} (${provider.model})`);
  const t0 = Date.now();
  const analysis = await analyzeProject(deps, input, { onEvent: (e) => { if (e.type === 'agent-done') log(`  ✓ ${e.agent} (${e.ms} ms)`); } });
  // TEST_AGENT_ENABLED=false → bỏ Test Agent (giống worker); không đặt = giữ Test Agent để gói mẫu không đổi
  const testAgent = !/^(0|false|no|off)$/i.test(process.env.TEST_AGENT_ENABLED ?? '');
  const design = await designProject(deps, { input, analysis, answers }, { testAgent, onEvent: (e) => { if (e.type === 'agent-done') log(`  ✓ ${e.agent} (${e.ms} ms)`); if (e.type === 'correction') log(`  ↻ tự sửa ${e.agent} vòng ${e.round} (${e.issues} lỗi)`); } });
  const result = await buildPackage(design.blueprint);
  const ms = Date.now() - t0;

  rmSync(outDir, { recursive: true, force: true });
  writeFiles(outDir, result.files);
  mkdirSync(join(outDir, '..'), { recursive: true });
  writeFileSync(`${outDir}.report.json`, `${JSON.stringify({ report: result.report, steps, tokens: { input: meter.input, output: meter.output, total: meter.total }, ms }, null, 2)}\n`);
  if (values.zip) writeFileSync(`${outDir}.zip`, await zipFiles(result.files, design.blueprint.project.slug));

  const r = result.report;
  log(`\n${r.ok ? '✅' : '❌'} ${r.stats.files} file · ${r.stats.requirements} yêu cầu · ${r.stats.tests} test · ${r.stats.tasks} task · PROMPT ~${r.stats.promptTokensApprox} token`);
  log(`   Validator: ${r.errors} lỗi, ${r.warnings} cảnh báo · ${ms} ms · token ${meter.total}`);
  for (const i of r.issues) log(`   ${i.severity === 'error' ? '✗' : '!'} [${i.check}] ${i.message}`);
  log(`   → ${outDir}${values.zip ? ` (+ ${outDir}.zip)` : ''}`);
  process.exit(r.ok ? 0 : 2);
}

main().catch((e) => { console.error(`Lỗi: ${(e as Error).message}`); process.exit(1); });
