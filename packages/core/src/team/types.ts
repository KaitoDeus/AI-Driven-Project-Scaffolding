import type { AgentId, EscalationLevel, GateId, PipelineStep, Ticket } from '@aipso/contracts';
import type { LlmImage } from '@aipso/llm';
import type { z } from 'zod';

/** Một việc: một Agent làm ra đúng một artifact. */
export interface TeamTask<T = unknown> {
  id: string;
  agent: AgentId;
  step: PipelineStep;
  /** Loại artifact đầu vào (output.kind của việc khác). */
  inputs: string[];
  /**
   * Đầu vào không bắt buộc: có việc làm ra trong kế hoạch (Agent được bật) thì chờ như đầu vào thường;
   * không có thì bỏ qua, ctx.inputs[k] là undefined. Agent tổng xử lý mọi tổ hợp bật/tắt Agent bằng cơ chế này.
   */
  optionalInputs?: string[];
  /** Phiên bản cách làm (phiên bản prompt): đổi thì checkpoint không còn khớp, việc chạy lại. */
  version?: string;
  /**
   * Dữ liệu người dùng mà việc đọc ngoài artifact (đề tài, câu trả lời M2, hướng giao diện, yêu cầu sửa, cách chạy…).
   * Agent tổng băm vào checkpoint: đổi thì việc và phần phía sau chạy lại, không bị "Đã có, bỏ qua".
   * Việc nào đọc TeamInput/approvals trong run() thì PHẢI khai báo ở đây (xem docs/NHAT-KY-SUA-LOI.md, lỗi L-01).
   */
  userInput?: unknown;
  output: { kind: string; path: string; schema: z.ZodType<T>; schemaVersion?: number };
  gateId?: GateId;
  /** Kiểm thêm sau schema; trả danh sách lỗi (rỗng = đạt). */
  gate?: (data: T, inputs: Record<string, unknown>) => string[];
  /**
   * Kiểm lại kết quả cũ ngoài mã băm (Build Agent: commit của module còn trong lịch sử git). Checkpoint khớp mà trả false
   * thì việc chạy lại như chưa làm.
   */
  stillValid?: (data: T) => Promise<boolean>;
  run: (ctx: AgentContext) => Promise<T>;
}

export interface TicketDraft {
  artifact: string;
  severity: Ticket['severity'];
  title: string;
  detail: string;
  /** Số vòng sửa tối đa cho phiếu này (mặc định theo Agent tổng). Phản biện dùng 1. */
  maxRounds?: number;
}

export interface CallRequest {
  /** Phiên bản prompt (đổi prompt = tăng phiên bản); vào khóa cache và bản ghi lời gọi. */
  promptVersion: string;
  system: string;
  user: string;
  /** Mặc định do cầu nối AI chọn theo Settings của Agent và nấc làm lại. */
  model?: string;
  maxTokens?: number;
  /** Ảnh gửi kèm (Agent UX/UI gửi ảnh chụp mockup); vào khóa cache. */
  images?: LlmImage[];
}

/** Ai gọi: cầu nối AI dùng để chọn model và ghi bản ghi lời gọi. */
export interface CallerInfo {
  agent: AgentId;
  taskId: string;
  level: EscalationLevel;
}

export interface CallResult {
  text: string;
  tokensIn: number;
  tokensOut: number;
  cacheHit: boolean;
}

/** Thứ Agent tổng đưa cho một việc khi chạy. */
export interface AgentContext {
  runId: string;
  taskId: string;
  attempt: number;
  /** Số lần việc này đã xong trong lần chạy hiện tại (0 = lần đầu; từ 1 là chạy lại sau phiếu). */
  pass: number;
  level: EscalationLevel;
  inputs: Record<string, unknown>;
  /** Lỗi cổng lần trước và phiếu mở gửi việc này. */
  /** Hủy khi người dùng bấm Tạm dừng (việc chạy lệnh dài truyền xuống tiến trình con). */
  signal?: AbortSignal;
  feedback: string[];
  /** Báo tiến độ trong việc dài (M3 hiện ở dòng việc): nhánh, vòng sửa, đang ghép. */
  progress(note: string): void;
  /** Token của phiên Claude Code có công cụ (Agent sửa khung, Build Agent) không đi qua call(): cộng vào tổng và ngân sách. */
  usage(tokensIn: number, tokensOut: number): void;
  openTicket(t: TicketDraft): void;
  call(req: CallRequest): Promise<CallResult>;
}

/** Kho .aipso/ nhìn từ Agent tổng; đường dẫn tương đối trong .aipso/. */
export interface RunStore {
  /** null khi chưa có file. */
  read<T>(rel: string, schema: z.ZodType<T>): Promise<T | null>;
  write(rel: string, data: unknown): Promise<void>;
  append(rel: string, line: unknown): Promise<void>;
  /** Tên file trong thư mục; [] khi chưa có thư mục. */
  list(relDir: string): Promise<string[]>;
}

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

/** Agent ném lỗi này khi gặp hạn mức (429): Agent tổng chờ rồi chạy lại, không tính lần thử. */
export class RateLimitError extends Error {
  constructor(readonly retryAfterMs?: number) {
    super('Gặp giới hạn tần suất (429)');
    this.name = 'RateLimitError';
  }
}

/**
 * AI không dùng được và làm lại cũng không khỏi (chưa đăng nhập, sai key, model không dùng được):
 * Agent tổng tạm dừng ngay với lý do "ai", message là việc người dùng cần làm rồi bấm Chạy tiếp.
 */
export class AiUnavailableError extends Error {
  /** resumeAt: giờ mở lại (ISO) khi hết hạn mức gói Claude; extension hẹn giờ tự chạy tiếp. */
  constructor(message: string, readonly resumeAt?: string) {
    super(message);
    this.name = 'AiUnavailableError';
  }
}

/**
 * Việc cần người dùng quyết (FR-42, M2 xác nhận chức năng, điểm duyệt thiết kế): Agent tổng tạm dừng với lý do review,
 * không tính lần thử. Người dùng xác nhận xong thì chạy tiếp từ việc này.
 */
export class AwaitUserError extends Error {
  constructor(readonly screen: string, message: string) {
    super(message);
    this.name = 'AwaitUserError';
  }
}

/** Mô tả cách một Agent hoạt động (theo SRS mục 2.2); sinh ra docs/agents/<agent>.md. */
export interface AgentProfile {
  agent: AgentId;
  name: string;
  role: string;
  engine: 'code' | 'llm' | 'claude-code';
  reads: string[];
  writes: string[];
  flow: string[];
  gate: string[];
  onFail: string[];
  tickets: string[];
  parallel: string;
  srs: string[];
}
