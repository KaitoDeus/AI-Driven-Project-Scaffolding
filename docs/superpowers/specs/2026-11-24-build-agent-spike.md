# Kết quả spike Build Agent (Task 0) – 24/11/2026

Môi trường: Claude Code 2.1.330, Windows 11, Node 22.23.5. Thư mục thử: bản sao gói golden ShopVN (`D:\projects\spike-build`), đã `git init` và commit baseline. Ba lần chạy `claude -p`, tổng chi phí ≈ 0,38 USD.

| # | Kiểm tra | Kết quả |
|---|---|---|
| a | Định dạng stream-json | Có các loại sự kiện sau: `system/init` (gồm `session_id`, `model`, `permissionMode`, `agents`), `system/hook_started`, `system/task_started`, `system/task_notification`, `assistant` (`tool_use`), `user` (`tool_result`, có `parent_tool_use_id` với lời của subagent), `rate_limit_event`, `result`. Subagent gọi bằng tool **`Agent`**, tham số `input.subagent_type`. `result` có `total_cost_usd`, `num_turns`, `is_error`, `duration_ms`, `session_id`, `permission_denials[]`, `subagent_stats` (spawned/completed/failed/by_type). Mẫu đã làm sạch: `apps/worker/src/build/__fixtures__/stream-sample.jsonl` |
| b | Hook của gói chạy | ✅ `.aipso/metrics/events.jsonl` có SessionStart, UserPromptSubmit, SubagentStart ×2, SubagentStop ×2, Stop, SessionEnd |
| c | Hook/plugin của user không chạy (`--setting-sources project,local`) | ✅ Chỉ còn plugin builtin. Không có superpowers hay ui-ux-pro-max. Riêng MCP connector claude.ai vẫn được nạp, đã tắt bằng **`--strict-mcp-config`** (lần 2: `mcp_servers: []`) |
| d | `~/.claude/CLAUDE.md` của user không nạp | ✅ Agent trả lời KHÔNG với ui-ux-pro-max và superpowers. Chỉ có đường dẫn auto-memory theo dự án (vô hại) |
| e | Song song trong 1 dự án | ✅ `backend-dev` và `frontend-dev` được gọi trong cùng một lượt. `subagent_stats.spawned=2, completed=2` |
| f | **Quyền lệnh** | ⚠️ Claude Code báo *"Ignoring 22 permissions.allow entries … workspace has not been trusted"*. Với thư mục mới, allow list trong `.claude/settings.json` của gói **bị bỏ qua**. Cách sửa đã thử thành công: đọc `permissions.allow` và `permissions.deny` của gói rồi truyền qua **`--allowedTools` / `--disallowedTools`**. Kết quả: `git push` (deny) bị từ chối, `curl` (ngoài list) bị từ chối tự động và không treo, `mkdir`/`touch` chạy được (acceptEdits cho phép thao tác file trong thư mục làm việc) |
| g | `--permission-prompts none` | ✅ Lệnh cần duyệt bị từ chối ngay và ghi vào `permission_denials`, không treo |

## Quyết định rút ra
1. `buildAgentCommand` **phải** thêm `--strict-mcp-config`, `--allowedTools <allow của gói>`, `--disallowedTools <deny của gói>` (đọc từ `.claude/settings.json` của thư mục build).
2. **Không** sửa `~/.claude.json` của user để đánh dấu "trusted", vì đó là file cấu hình toàn cục của người dùng và bị ghi đồng thời bởi các phiên khác.
3. Không cần `CLAUDE_CONFIG_DIR` riêng (mục 5.3 spec), vì (c) và (d) đã đạt.
4. Parser nhận diện subagent qua `tool_use.name === 'Agent'` (giữ thêm `'Task'` cho bản CLI cũ). `agent-done` lấy từ `tool_result` có `tool_use_id` khớp.
5. Docker Desktop đang tắt trên máy. Lần build thật (Task 9) cần bật trước. Bước preflight phải bắt được trường hợp này.
