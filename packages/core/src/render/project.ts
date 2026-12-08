import type { Blueprint } from '@aipso/blueprint';
import type { ComposedPack } from '../packs';
import { stableJson } from '../util';
import { envOf } from './docs';

/** File cấu hình gốc của gói đầu ra (tất định, lấy từ Stack Pack). */
export function renderProjectFiles(bp: Blueprint, pack: ComposedPack): Map<string, string> {
  const files = new Map<string, string>();
  const core = pack.versions['Test nghiệm thu'] ?? {};
  const util = pack.versions['Tiện ích'] ?? {};

  const rootPkg = {
    name: bp.project.slug,
    private: true,
    version: '0.1.0',
    engines: { node: `>=${pack.toolchain.node} <${Number(pack.toolchain.node) + 1}` },
    workspaces: ['frontend', 'backend'],
    scripts: pack.commands,
    devDependencies: { ...core, ...util },
    ...(Object.keys(pack.overrides).length ? { overrides: pack.overrides } : {}),
  };
  files.set('package.json', stableJson(rootPkg));

  files.set('docker-compose.yml', [
    'services:',
    '  db:',
    `    image: ${pack.docker.image}`,
    '    environment:',
    `      POSTGRES_USER: ${pack.docker.user}`,
    `      POSTGRES_PASSWORD: ${pack.docker.password}`,
    `      POSTGRES_DB: ${pack.docker.db}`,
    `    ports: ["${pack.ports.database}:5432"]`,
    '    healthcheck:',
    `      test: ["CMD-SHELL", "pg_isready -U ${pack.docker.user}"]`,
    '      interval: 3s',
    '      timeout: 3s',
    '      retries: 30',
    '    volumes: [dbdata:/var/lib/postgresql/data]',
    'volumes:',
    '  dbdata: {}',
  ].join('\n'));

  files.set('.env.example', ['# Giá trị dev chạy được ngay – KHÔNG phải secret thật', ...Object.entries(envOf(bp, pack)).map(([k, v]) => `${k}=${v}`)].join('\n'));
  files.set('.nvmrc', pack.toolchain.node);
  files.set('.gitattributes', ['* text=auto eol=lf', '*.sh text eol=lf', 'mvnw text eol=lf', '*.png binary', '*.jpg binary'].join('\n'));
  files.set('.editorconfig', ['root = true', '', '[*]', 'charset = utf-8', 'end_of_line = lf', 'indent_style = space', 'indent_size = 2', 'insert_final_newline = true', 'trim_trailing_whitespace = true'].join('\n'));
  files.set('.gitignore', ['node_modules/', 'dist/', '.env', 'acceptance-report/', 'test-results/', 'backend/src/generated/', 'coverage/', '.metrics/'].join('\n'));
  // Hook đo chỉ số build (scripts/metrics-hook.mjs chỉ ghi mốc thời gian + đường dẫn transcript, luôn exit 0)
  const hook = [{ hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/scripts/metrics-hook.mjs"', timeout: 10 }] }];
  const hooks = Object.fromEntries(['SessionStart', 'UserPromptSubmit', 'SubagentStart', 'SubagentStop', 'Stop', 'SessionEnd'].map((e) => [e, hook]));
  files.set('.claude/settings.json', stableJson({ permissions: pack.permissions, hooks }));
  files.set('forbidden-patterns.json', `${JSON.stringify(pack.forbiddenPatterns, null, 2)}\n`);
  files.set('scripts/doctor.config.json', stableJson({ node: pack.toolchain.node, ports: pack.ports }));
  files.set('blueprint.json', stableJson(bp));
  return files;
}
