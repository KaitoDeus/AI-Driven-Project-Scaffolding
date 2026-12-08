import type { AgentId, PipelineStep } from '@aipso/contracts';
import { z } from 'zod';
import type { TeamTask } from './types';

/** Việc nhỏ cho test: đọc `inputs`, ghi artifact `kind`. */
export const t = (id: string, inputs: string[], kind: string, step: PipelineStep = 'analyze', agent: AgentId = 'spec'): TeamTask => ({
  id,
  agent,
  step,
  inputs,
  output: { kind, path: `x/${kind}.json`, schema: z.unknown() },
  run: async () => ({}),
});
