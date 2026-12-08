---
name: llm-agents
description: BẮT BUỘC khi sửa prompt/Agent (packages/core/src/agents.ts, pipeline.ts), packages/llm (adapter, cache, ngân sách, structured output) hoặc cách worker gọi LLM.
---

> Spec liên quan: `spec/02-generation-rules.md` (mục LLM, job), `spec/04-security-privacy.md`
# LLM agents

## Quy tắc
- Đổi nội dung system/user prompt hoặc schema đầu ra → **tăng số trong `PROMPT_VERSIONS`** (R-LLM-2). Không tăng thì cache trả kết quả cũ.
- Đầu ra luôn qua zod bằng `structured()`, thử lại có giới hạn (mặc định 3) (R-LLM-3). Không parse JSON tay rải rác.
- Input người dùng đưa vào bằng `JSON.stringify` trong phần `user`; giữ câu chống prompt injection trong `COMMON`.
- Mỗi lượt gọi đủ nhỏ để không chạm `maxTokens`: tách lượt (như API/UI) hoặc chia lô (như Test Agent, 4 yêu cầu/lô); chỉ gửi phần context mà lô đó cần.
- Model ID chính xác qua `LLM_MODEL` (R-LLM-1); không hard-code model trong code.
- Ngân sách token mỗi run (R-JOB-8); vòng tự sửa có trần.
- Mock đi qua cùng đường code với provider thật (chỉ khác nguồn dữ liệu) để test mock có ý nghĩa.

## Checklist
- [ ] `PROMPT_VERSIONS` đã tăng cho prompt bị đổi.
- [ ] Schema đầu ra mới có trong `packages/blueprint/src/partials.ts`; mock/fixture trả đúng schema.
- [ ] Prompt nói rõ định dạng, giới hạn số lượng, ví dụ giá trị — tuân ZERO-QUESTION.
- [ ] Không log API key hay toàn văn prompt vào `agent_steps.error`.
- [ ] Ước tính token tăng/giảm (input + output) ghi vào báo cáo.

## Xác minh
`npm test -w @aipso/llm` + `npm test -w @aipso/core` ở mock. Gọi LLM thật **chỉ khi người dùng đồng ý** (tốn tiền): ghi model, token, thời gian, validator report. Không có key → `BLOCKED`, không giả kết quả.
