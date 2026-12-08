# Hỗ trợ nhiều nhà cung cấp AI — Google Gemini (Interactions API)

Trạng thái: đã nâng cấp lên kết nối Gemini API mới nhất (08/12/2026). Cho phép chọn nhà cung cấp AI khác ngoài Claude trong AIPSO, dùng SDK `@google/genai@3.8.0` với **Interactions API GA (`v1`, `ai.interactions.create`)** và bộ model Gemini mới nhất, hoạt động ở cả các Agent phân tích/thiết kế lẫn các Agent công cụ (`fix`, `build`) mà không bắt buộc cài Claude Code CLI khi chạy hoàn toàn bằng Gemini.

## Mục tiêu

1. Thêm tùy chọn nguồn AI thứ ba `gemini` bên cạnh `subscription` (Claude Code trên máy) và `apiKey` (Anthropic API key).
2. Sử dụng kết nối **Interactions API (`ai.interactions.create`)** mới nhất của `@google/genai@3.8.0` với schema `steps` chuẩn hóa và `previous_interaction_id` có trạng thái cho vòng lặp công cụ.
3. Bổ sung đầy đủ các model Google Gemini mới nhất (`gemini-3.5-flash-lite`, `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-4-hydrogen`, `gemini-4-neon`, `gemini-4-argon`, `gemini-4-carbon`); thiết kế `GEMINI_MODEL_PRESETS` (`saving`, `balanced`) chạy tốt ngay trên hạn mức miễn phí của Google AI Studio (`3.5 Flash-Lite` + `3.8 Flash` + `4 Hydrogen`) và `strongest` hỗ trợ Gemini 4 trả phí.
4. Giữ nguyên tương thích ngược cho `aipso.ai.mode = 'subscription'` mặc định và toàn bộ hành vi/test hiện có của Claude.

## Kiến trúc thay đổi theo tầng

### 1. `@aipso/contracts`

- **`extension/models.ts`**:
  - Thêm `LlmProviderKind = z.enum(['anthropic', 'gemini'])` và trường `provider` cho từng phần tử trong `LLM_MODELS`.
  - Danh sách model Gemini mới nhất:
    - `gemini-3.5-flash-lite` (tier 1, 1M context, 64K output, `$0.30 / $2.50` per 1M token)
    - `gemini-3.8-flash` (tier 2, 1M context, 64K output, `$0.75 / $3.75` per 1M token, ưu đãi tới 31/12/2026)
    - `gemini-3.6-flash` (tier 2, 1M context, 64K output, `$1.50 / $7.50` per 1M token)
    - `gemini-4-hydrogen` (tier 3, 1M context, 64K output, `$1.50 / $7.50` per 1M token)
    - `gemini-4-neon` (tier 4, 1M context, 64K output, `$3.00 / $15.00` per 1M token)
    - `gemini-4-argon` (tier 4, 1M context, 64K output, `$4.00 / $20.00` per 1M token)
    - `gemini-4-carbon` (tier 5, 1M context, 64K output, `$4.00 / $20.00` per 1M token)
  - Thêm `AiMode = z.enum(['subscription', 'apiKey', 'gemini'])`, `GEMINI_MODEL_PRESETS`, `presetsForMode(mode)`, `providerOfModel(id)`.
  - Sửa `strongerModel(id)` tìm cấp `tier + 1` **trong cùng `provider`** để leo thang nấc `stronger-model` / `split` không nhảy nhầm nhà cung cấp.
  - Sửa `resolveModels(preset, overrides, mode = 'subscription')` chọn bảng gói nhanh theo `mode`.
  - Mở rộng `AiStatus` thêm `geminiKeySet?: boolean`.
- **`extension/runner.ts`**, **`extension/settings.ts`**, **`extension/messages.ts`**, **`extension/env.ts`**:
  - Mở rộng `AiRunConfig`, `SettingsPatch`, `SettingsView`, `ai.setKey` (`provider`), `usage.report.ai` (`geminiKeySet`), `NewProjectState.aiMode`, và `canStartStep()` chấp nhận `claude === 'optional'`.

### 2. `@aipso/llm`

- Nâng cấp lên `@google/genai@3.8.0` (exact version, `npm audit` sạch).
- `packages/llm/src/gemini.ts` với `GeminiProvider implements LlmProvider` (`name = 'gemini'`):
  - Gọi **`client.interactions.create`** (`model`, `input` text/image, `system_instruction`, `generation_config.max_output_tokens`, `store: false` cho gọi một lượt).
  - Đọc văn bản từ `steps` (`model_output` -> `text`) / `output_text`, đọc `usage` (`total_input_tokens`, `total_output_tokens`, `total_thought_tokens`), nhận diện bị cắt qua `status === 'incomplete' | 'budget_exceeded'` (`truncated: true`).
  - Phân loại lỗi (`ApiError` / `APIError` & `retry-after` header):
    - `429` / `RESOURCE_EXHAUSTED` -> `LlmRateLimitError(msg, retryAfterMs)`
    - `401` / `403` / `400 API_KEY_INVALID` / `404` / bị chặn an toàn / lỗi kết nối -> `LlmUnavailableError`
- `generateGeminiTurn()` & `toFunctionResultSteps()` dùng `store: true` và `previous_interaction_id` cho vòng gọi hàm công cụ nhiều lượt.

### 3. `@aipso/core`

- `packages/core/src/team/runtime/gemini-code-agent.ts` với `geminiCodeAgent()` (mặc định `gemini-3.8-flash`) hiện thực `CodeAgent` qua **Interactions API có trạng thái** (`previous_interaction_id` + bước `function_result` khớp `call_id` & `name`):
  - 6 công cụ nội bộ trong `cwd`: `read_file` (`Read`), `glob_files` (`Glob`), `grep_files` (`Grep`), `edit_file` (`Edit`), `write_file` (`Write`), `run_bash` (`Bash`).
  - Kiểm tra chặt đường dẫn trong `cwd`, `deny` trước `allow`, chặn nối chuỗi toán tử shell, hỗ trợ `resume` theo `interaction.id` (tự nhận diện khi phiên hết hạn để khởi động lại sạch), `onSession`, `onProgress`, `timeoutMs` / `AbortSignal`.
- Cập nhật `packages/core/src/cli.ts` hỗ trợ `--provider gemini` (`GEMINI_API_KEY`).

### 4. `apps/extension` (Host & Webviews)

- SecretStorage riêng (`aipso.geminiApiKey`), lệnh `aipso.setGeminiApiKey`, `readAiConfig`, `providerFactory`, `codeAgentFor` (`g3RuntimeFor`, `buildRuntimeFor`), `runDoctor` (`claude: 'optional'` khi `aiMode === 'gemini'`), `usage.ts` (tính chi phí USD cả `'gemini'`), `draft.ts`, cập nhật M1 / M7 / M9 / M12 và đồng bộ thanh bên sau `testAi()`.
