# Lõi Agent tổng và bộ chạy đội Agent – Thiết kế

> Ngày 03/12/2026 · Trạng thái: **đã duyệt**.
> - Người dùng 03/12 duyệt hướng: "ok bám sát SRS làm nhé".
> - Người dùng 03/12 chỉnh lại: "không phải ghi lại mỗi lần chạy mà là file mô tả cách agent đó hoạt động thôi, bỏ ngân sách mặc định đi", và chọn cách làm Native.
>
> Nguồn chuẩn: `docs/SRS-AIPSO.docx` mục 2.2, 2.3, 6.3; FR-08, FR-14, FR-35, FR-38, FR-43, FR-58; NFR-10. Bản này thay phần lập lịch trong `2026-11-25-agent-team-parallel-design.md`, vì bản đó vẫn ở trạng thái "chờ duyệt" và được viết trước các quyết định ngày 30/11 và 03/12.

## 1. Mục đích

Đội Agent cần một Agent tổng chạy bằng code để điều phối đúng các quy tắc phối hợp ở SRS mục 2.2. Đợt này chỉ làm phần lõi dùng chung cho mọi Agent, gồm:

- điều phối;
- kho artifact;
- phiếu;
- **mô tả luồng xử lý của từng Agent**;
- tiến trình con;
- màn M3.

Các Agent thật (Spec, Mô hình nghiệp vụ…) làm sau theo sheet và chỉ việc cắm vào lõi này.

## 2. Mục tiêu / Không làm / Thất bại nếu

**Mục tiêu**

- **Agent tổng chạy bằng code, không dùng LLM.** Agent tổng phải làm được:
  - chạy theo đồ thị phụ thuộc, ưu tiên đường găng, giới hạn số việc song song;
  - kiểm cổng sau mỗi Agent: schema zod, rồi hàm kiểm riêng;
  - chạy lại không trùng lặp nhờ mã băm đầu vào;
  - làm lại theo nấc mạnh dần (FR-43);
  - chuyển phiếu cho Agent sở hữu, sửa tại nguồn, rồi chạy lại phần phụ thuộc;
  - tạm dừng và chạy tiếp;
  - dừng khi chạm ngân sách **do người dùng đặt**;
  - gặp lỗi 429 thì chờ, giảm số việc song song và không làm hỏng lần chạy (NFR-10).
- **File mô tả cách từng Agent hoạt động** (yêu cầu của người dùng). Mỗi Agent có một file Markdown trong `docs/agents/` ghi:
  - vai trò;
  - đọc artifact nào, ghi artifact nào;
  - các bước xử lý theo thứ tự;
  - cổng kiểm;
  - khi trượt thì làm gì, gửi và nhận phiếu ra sao;
  - chạy song song thế nào;
  - dùng LLM, code hay Claude Code.

  Agent tổng cũng có file riêng mô tả vòng điều phối. Các file này **sinh từ code** (hồ sơ Agent trong `packages/core/src/team/profiles.ts`). Test sẽ báo lỗi khi file lệch với code hoặc hồ sơ lệch với việc thật của Agent, nên mô tả luôn đúng với cách Agent chạy.
- **Chạy ở tiến trình con** để editor không đơ. Tiến độ hiển thị theo thời gian thực ở M3 (FR-14). Đóng tab M3 không làm dừng lần chạy.
- **Bộ Agent giả** chạy đủ ba bước phân tích, kiến trúc và dựng khung mà không tốn token, dùng để test và xem M3.

**Không làm (đợt này)**

- Nhật ký chi tiết của từng lần chạy (ghi từng quyết định, từng prompt). Mỗi lần chạy chỉ ghi phần SRS 6.3 đã có: `run.json`, `steps.jsonl`.
- Ngân sách mặc định.
- Prompt và logic của các Agent thật.
- Worktree, ghép module, G4 (FR-27, FR-28).
- M3d, M11.
- Ước tính chi phí (FR-23).

**Thất bại nếu**

- Hai việc cùng ghi một artifact.
- Chạy tiếp mà làm lại phần đã đạt.
- Dùng một artifact trong khi đầu vào của nó đã đổi.
- File mô tả Agent nói khác với những gì code thực sự làm.

## 3. Các cách đã cân nhắc

| Cách | Đánh đổi | Kết luận |
|---|---|---|
| **Logic trong `packages/core/src/team/`, tiến trình con trong `apps/extension/src/runner/`** | Code thuần, test không cần VS Code, bản web sau này dùng lại được | **Chọn** (người dùng duyệt) |
| Viết tất cả trong extension | Gắn chặt với VS Code, khó test | Loại |
| Tạo package mới | Thêm một gói phải build, chưa cần | Loại |
| Viết file mô tả Agent bằng tay | Dễ viết nhưng sẽ lệch với code theo thời gian | Loại; sinh từ hồ sơ trong code và có test kiểm |

## 4. Thiết kế

### 4.1 Khái niệm

- **Agent** (`AgentId`): `orchestrator, extract, spec, domain, accept, critic, arch, design, ux, scaffold, validator, fix, build`. Tên khớp với Settings `aipso.models.*`.
- **Việc** (`TeamTask`): một Agent làm ra **đúng một** artifact. Một việc gồm:
  - `id`, `agent`, `step`;
  - `inputs`: các loại artifact đầu vào;
  - `output`: loại artifact, đường dẫn trong `.aipso/`, schema zod;
  - `gate`: hàm kiểm, trả về danh sách lỗi;
  - `gateId` (G1, G2a, G2, G3), không bắt buộc;
  - `run(ctx)`.
- **Artifact**: file JSON dạng `{ meta, data }`. Phần `meta` gồm:
  - `kind`, `owner`, `schemaVersion`;
  - `inputs`: loại artifact đầu vào kèm mã băm;
  - `hash`: sha256 của `stableJson(data)`;
  - `runId`, `producedAt`.

  Mỗi loại artifact chỉ có một việc được ghi. Kế hoạch có hai việc cùng đầu ra thì bị từ chối ngay lúc lập lịch. Đây chính là quy tắc "song song có khóa".
- **Phiếu** (`Ticket`, thay cho `IssueTicket`):
  - phạm vi: `agent` (ví dụ Phản biện gửi Spec) hoặc `module` (worker gửi module khác, dùng ở bước build sau này);
  - `severity`: `critical | major | minor`;
  - `artifact`, `title`, `detail`;
  - `status`: `open | closed`;
  - `round`.
- **Hồ sơ Agent** (`AgentProfile`): mô tả cách Agent hoạt động, lấy từ các bảng ở SRS 2.2. Gồm:
  - `agent`, `name`, `role`;
  - `engine`: `code`, `llm` hoặc `claude-code`;
  - `reads`, `writes`: loại artifact;
  - `flow`: các bước xử lý theo thứ tự;
  - `gate`: điều kiện cổng;
  - `onFail`: khi trượt thì làm gì;
  - `tickets`: gửi và nhận phiếu thế nào;
  - `parallel`;
  - `srs`: các mục FR liên quan.

### 4.2 Vòng điều phối

1. **Lập kế hoạch.** Kiểm kế hoạch: không trùng đầu ra, đầu vào nào cũng có việc làm ra, không có phụ thuộc vòng. Rồi tính đường găng: việc có chuỗi phụ thuộc phía sau dài hơn chạy trước.
2. **Checkpoint.** Một việc sẵn sàng khi mọi đầu vào đã đạt. Việc được **bỏ qua** khi thỏa cả ba điều:
   - artifact cũ có `meta.inputs` khớp với mã băm đầu vào hiện tại;
   - `hash` khớp với dữ liệu;
   - không còn phiếu mở gửi đến việc đó.

   Bước này đáp ứng FR-35 và FR-58.
3. **Chạy việc.** Agent tổng gọi `run(ctx)`. `ctx` gồm:
   - dữ liệu đầu vào;
   - `attempt`, `level`;
   - `feedback`: lỗi cổng lần trước và các phiếu mở gửi đến việc này;
   - `openTicket()`;
   - `call()`: gọi LLM và đếm token.
4. **Cổng sau mỗi Agent.** Kiểm schema zod, rồi `gate(data, inputs)`.
   - Đạt: ghi artifact (ghi file tạm rồi đổi tên), đóng các phiếu đã gửi đến việc này.
   - Không đạt: làm lại. Lỗi ném ra từ `run` cũng được tính là cổng trượt.
5. **Nấc làm lại (FR-43):**

   | Lần chạy | Nấc |
   |---|---|
   | 1 | `normal` |
   | 2, 3 | `fix-from-log` |
   | 4 | `root-cause` |
   | 5 | `stronger-model` |
   | 6 trở đi | `split` |

   Không có giới hạn mặc định: làm lại đến khi đạt (SRS 2.3, chế độ "Agent tự quyết"). Nếu người dùng đặt ngân sách (token, thời gian, số lần thử mỗi việc) thì chạm ngân sách là **tạm dừng**, không phải hỏng.
6. **Sửa tại nguồn.** Phiếu mở gửi đến một việc đã xong thì việc đó chạy lại, nhận phiếu qua `feedback`. Các việc phía sau tự chạy lại vì mã băm đầu vào đã đổi. Mỗi việc nhận tối đa 2 vòng phiếu (FR-62). Hết 2 vòng mà vẫn còn phiếu `critical` thì lần chạy tạm dừng với lý do `tickets` để người dùng quyết.
7. **Lỗi 429.** Chờ theo thời gian lỗi báo (mặc định 60 giây), giảm số việc song song đi 1 (tối thiểu 1). Lần này không tính vào số lần thử.
8. **Tạm dừng.** Không giao việc mới; việc đang chạy làm cho xong. Chạy tiếp là một lần chạy mới, phần đã đạt được bỏ qua nhờ checkpoint.
9. **Phạm vi bước.** Mặc định chạy tới hết `scaffold`. Bước `build` chỉ chạy khi người dùng yêu cầu. Mỗi bước xong thì ghi `steps.jsonl` và cập nhật `project.json`.

### 4.3 File mô tả cách Agent hoạt động

**Sinh file:** `npm run agents:doc` chạy `describeAgents()` để sinh ra:

- `docs/agents/README.md`: sơ đồ ai giao việc cho ai, kèm bảng tóm tắt;
- `docs/agents/<agent>.md`: mỗi Agent một file, gồm 13 file kể cả Agent tổng.

Nội dung mỗi file lấy từ hồ sơ Agent. Riêng file `orchestrator.md` có thêm phần mô tả vòng điều phối ở mục 4.2, gồm nấc làm lại, số vòng phiếu và cách xử lý lỗi 429. Các hằng số trong phần này đọc từ code nên luôn khớp.

**Test giữ cho mô tả đúng với code:**

- Hồ sơ phải có đủ mọi `AgentId`.
- Mỗi việc trong kế hoạch (bộ giả, và các Agent thật sau này) chỉ được đọc và ghi những loại artifact mà hồ sơ Agent của nó khai báo.
- File trong `docs/agents/` phải giống từng byte với bản sinh ra. Sửa code mà quên sinh lại thì test trượt.

### 4.4 Tiến trình con và giao diện

- **Đóng gói:** esbuild thêm điểm vào `src/runner/child-main.ts`, build ra `dist/runner.cjs`.
- **Giao tiếp:** extension `fork` tiến trình con. Hai bên trao đổi qua IPC bằng `RunnerCommand` / `RunnerMessage`, kiểm bằng zod ở cả hai đầu.
  - Tiến trình con gửi lên **sự kiện tiến độ** (`TeamEvent`): việc bắt đầu, bỏ qua, xong, làm lại, cổng, phiếu, lỗi 429, tạm dừng, kết thúc.
  - Các sự kiện này chỉ để vẽ M3, không ghi ra file.
- **Lưu trữ:** tiến trình con giữ `run.lock` và ghi `.aipso/` bằng `AipsoStore`.
- **`RunnerHost` (trong extension):**
  - khởi động và tạm dừng tiến trình con;
  - gộp sự kiện thành `TeamSnapshot` rồi gửi tới các panel;
  - báo lỗi khi tiến trình con thoát bất thường;
  - chỉ chạy khi Workspace Trust đã bật.
- **Chạy thử:**
  - lệnh `AIPSO: Chạy thử đội Agent (Agent giả)` và nút trên M3;
  - dự án chạy thử nằm trong globalStorage (`demo-project/`), không ghi vào workspace của người dùng.
- **Màn M3** làm theo mockup M3a, gồm:
  - thanh 4 bước;
  - mỗi Agent một dòng: trạng thái, lần thử, nấc, thời gian;
  - phiếu;
  - các cổng;
  - nút Tạm dừng / Chạy tiếp / Chạy thử.

### 4.5 Bộ Agent giả

**Các việc theo thứ tự:**

1. `spec`
2. `domain`, rồi `accept`
3. `critic` (G1)
4. `arch` (G2a) và `ux`, chạy song song
5. `design` cho 3 module, chạy song song (G2)
6. `scaffold`
7. `validator` (G3)

**Kịch bản cố định:**

- Vòng đầu, `critic` mở một phiếu `major` gửi cho `spec`.
- Một module `design` trượt cổng ở lần thử đầu.

Bộ giả chạy tất định. Thời gian chờ được đưa từ ngoài vào để test không phải đợi thật.

## 5. Kiểm thử

**Unit trong `packages/core`:**

- **Kiểm kế hoạch:** trùng đầu ra, thiếu đầu vào, phụ thuộc vòng.
- **Lập lịch:** đúng thứ tự đường găng, không vượt giới hạn song song.
- **Checkpoint:** bỏ qua khi đầu vào không đổi; chạy lại khi đầu vào đổi hoặc khi artifact bị sửa tay.
- **Làm lại:** schema sai thì làm lại; nấc tăng đúng thứ tự; không có ngân sách thì tiếp tục làm lại; có ngân sách người dùng đặt thì tạm dừng.
- **Phiếu:** chuyển phiếu cho đúng Agent, chạy lại phần phụ thuộc, tối đa 2 vòng.
- **Lỗi 429:** chờ, giảm song song, không tính vào lần thử.
- **Tạm dừng và chạy tiếp.**
- **Hồ sơ và file mô tả:** đủ Agent; việc khớp với hồ sơ; file mô tả khớp với bản sinh ra.

**Trong extension:**

- `RunnerHost` với fork giả;
- router;
- tiến trình con chạy thật bộ giả trên một thư mục tạm.

## 6. Quyết định của Claude (sửa được khi duyệt)

- Thư mục `packages/core/src/team/`, export qua `@aipso/core/team`. `packages/core` thêm phụ thuộc `@aipso/contracts`.
- Thay `IssueTicket` bằng `Ticket` chung. Chưa có dữ liệu thật nào dùng kiểu cũ nên giữ `STORE_SCHEMA_VERSION = 1`.
- Số việc song song mặc định là 4. Mỗi việc nhận tối đa 2 vòng phiếu. Lỗi 429 mặc định chờ 60 giây.
- File mô tả viết bằng tiếng Việt, đặt ở `docs/agents/` trong repo (tài liệu cho nhóm phân tích, không đóng vào `.vsix`).
- Dự án chạy thử nằm trong globalStorage.
