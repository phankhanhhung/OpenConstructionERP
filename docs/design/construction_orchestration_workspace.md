# Workspace điều phối tổ chức thi công (Design Orchestrator)

Tài liệu này mô tả các chức năng mới đã bổ sung cho module Design nhằm gom toàn bộ điều phối thi công vào một workspace thống nhất, gồm UI và logic nghiệp vụ.

## 1. Mục tiêu

- Gom dữ liệu và thao tác lập kế hoạch tổ chức thi công vào một điểm vào duy nhất.
- Chuẩn hóa cách tạo **Work Package** từ IFC và áp dụng phương pháp thi công theo tổ hợp.
- Cho phép gán nguồn lực theo cá nhân/tổ/đội kèm yêu cầu kỹ năng.
- Hiển thị nhanh tác động của revision lên schedule/procurement để ra quyết định.

## 2. Route và điều hướng mới

- Route mới: **`/design/orchestrator`**
- Menu Design có thêm mục: **Construction Orchestrator** / **Điều phối thi công**
- Mục này được map về backend module `oe_design` như các màn `/design/*` khác.

## 3. Mô tả màn hình UI

## 3.1 Màn hình `/design/orchestrator` (Construction Orchestration Workspace)

Màn hình được chia thành các khối chính:

1. **Control tower lanes**
   - Nhóm link nhanh sang các lane liên quan:
     - Design & Method (`/design/overview`, `/design/acceptance`, `/design/estimate`)
     - Execution constraints (`/projects/:id/site-logistics`, `/projects/:id/site-prep`, `/projects/:id/temporary-works`)
     - Quality/Safety/Procurement (`/projects/:id/construction-control`, `/forms`, `/projects/:id/procurement-concept`)

2. **Checklist lắt léo chuyên ngành**
   - Checklist “độ sẵn sàng dữ liệu” cho lập kế hoạch thi công.
   - Có trạng thái hoàn thành theo dự án, lưu local (`localStorage`) để người dùng theo dõi tiến độ chuẩn bị dữ liệu.

3. **Schedule impact + Procurement impact**
   - Tự chọn revision đang chờ duyệt (shared) theo thứ tự ưu tiên; nếu không có thì lấy revision published gần nhất.
   - Hiển thị panel tác động tiến độ và panel tác động procurement theo revision đang xét.

4. **Work Packages panel**
   - Nhúng lại toàn bộ màn quản lý Work Package để thao tác ngay trong workspace này.

## 3.2 Màn hình Work Packages (được dùng trong `/design/orchestrator` và `/design/acceptance`)

### A. Cột danh sách và tạo package
- Bootstrap package theo IFC class.
- Tạo mới package theo selector (ifc_class, type_key_prefix, estimate_rules, condition_ids...).
- Chọn nhiều package bằng checkbox.
- **Select all / Clear selection**.

### B. Template editor (bulk)
- Sửa template phương pháp thi công cho nhiều package cùng lúc.
- Trường hỗ trợ:
  - `method.id`, `method.label`, `method.factor`
  - `method.mode` (**chỉ 1 hoặc 3; mặc định 3**)
  - `components JSON` (tổ hợp lựa chọn theo công đoạn)
  - `chains JSON`
  - bulk `required_skills`, bulk `condition_ids`
- Nút **Apply to selected** để cập nhật đồng loạt.

### C. AI template assist
- Nhập instruction và bấm **AI suggest from selection**.
- Context gửi cho AI gồm:
  - các Work Package đã chọn
  - IFC selection hiện tại (nếu có)
- Kết quả AI trả về method template và nạp vào editor để người dùng duyệt trước khi apply.

### D. Preview / Resource assignment / Eligibility
- Preview khối lượng và tổng chi phí theo hệ số phương pháp.
- Gán nguồn lực theo `person | crew | team`, headcount, allocation, required_level, required_skills.
- Báo cáo eligibility: resource nào thiếu skill/level so với yêu cầu.

### E. Execution master data editor
- Khu JSON editor để đọc/ghi trực tiếp execution model (`conditions/chains/methods/mappings`).

## 4. Logic nghiệp vụ chính

## 4.1 Execution model

Execution model được quản lý theo schema `ddc-execution-model/1`, gồm:

- `conditions`: điều kiện thi công và hệ số.
- `chains`: chuỗi công tác và step factor.
- `methods`: phương pháp thi công và chain mapping.
- `mappings`: map rule estimate -> method + conditions.
- `global_conditions`, `policy`.

API:

- `GET /v1/design/projects/{project_id}/execution-model`
- `PUT /v1/design/projects/{project_id}/execution-model`
- `POST /v1/design/projects/{project_id}/estimate/execution-preview`

## 4.2 Work Package method mode và tổ hợp lựa chọn

Method của Work Package hỗ trợ:

- `mode = "1"`: matrix theo công đoạn (bắt buộc có `components`).
- `mode = "3"`: hybrid (mặc định).

`components` cho phép mô hình hóa tổ hợp như:
- công đoạn ván khuôn -> chọn option A/B
- công đoạn đổ bê tông -> chọn option X/Y
- ... và chọn `selected_option_id` cho từng component.

Validation:
- mode chỉ nhận `1|3`.
- mode `1` phải có `components`.
- factor của method/step/option phải `> 0`.

## 4.3 Công thức factor áp vào preview

Factor tổng của package:

`factor = method.factor × (tích factor option được chọn trong components) × (tích factor step trong chains) × (tích factor condition_ids từ execution model)`

Giá trị preview:
- `base_total`: tổng trước khi áp factor.
- `adjusted_total`: tổng sau khi áp factor.
- `delta_total`: chênh lệch.

`estimate_rules` nếu có thì chỉ áp trên tập position tương ứng; nếu rỗng thì áp toàn bộ position.

## 4.4 Bootstrap và liên kết IFC

- Bootstrap sinh 1 Work Package cho mỗi IFC class từ revision mới nhất có BIM model.
- Mỗi package lưu snapshot selection (elements, ifc_classes, sums...) để người dùng kiểm tra phạm vi.

## 4.5 Nguồn lực và điều kiện đạt chuẩn (eligibility)

- `required_skills` ở package và assignment được hợp nhất khi kiểm tra.
- So sánh level theo thứ tự: `basic < competent < expert`.
- Báo cáo rõ resource nào thiếu skill nào và thiếu ở mức nào.

## 4.6 AI assist template

API:

- `POST /v1/design/projects/{project_id}/work-packages/template-assist`

Input:
- `instruction`
- `selected_work_package_ids`
- `selected_element_keys` (optional)

Output:
- `method` (đã chuẩn hóa theo validator backend)
- `patch_notes`, `warnings`
- `usage` (provider/model/tokens)

Backend chỉ trả gợi ý; người dùng vẫn chủ động duyệt và apply.

## 5. Danh sách API Work Package

- `GET /v1/design/projects/{project_id}/work-packages`
- `POST /v1/design/projects/{project_id}/work-packages`
- `PUT /v1/design/projects/{project_id}/work-packages/{work_package_id}`
- `DELETE /v1/design/projects/{project_id}/work-packages/{work_package_id}`
- `POST /v1/design/projects/{project_id}/work-packages/bootstrap-ifc`
- `GET /v1/design/projects/{project_id}/work-packages/{work_package_id}/preview`
- `GET /v1/design/projects/{project_id}/work-packages/{work_package_id}/resources`
- `PUT /v1/design/projects/{project_id}/work-packages/{work_package_id}/resources`
- `GET /v1/design/projects/{project_id}/work-packages/{work_package_id}/eligibility`
- `POST /v1/design/projects/{project_id}/work-packages/template-assist`

## 6. Phân quyền

- Xem dữ liệu: user có quyền truy cập project.
- Thao tác thay đổi Work Package/assignments/master data: yêu cầu quyền manager theo guard `can_accept` của Design.
- Với user vào qua link (`via_link`) sẽ bị chặn thao tác quản trị package.

## 7. Ghi chú triển khai hiện tại

- Workspace orchestrator là lớp điều phối UI, không thay thế module logistics/temporary-works/quality/procurement; các lane mở thẳng sang module chuyên trách.
- Execution preview hiện là non-destructive (advisory/preview), không ghi đè trực tiếp estimate line hiện hữu.

## 8. UAT happy path (code + screenshot)

Automated UAT spec: `frontend/tests/e2e/design/orchestrator-uat-happy-path.spec.ts`

Kịch bản happy path đã được tự động hóa theo đúng luồng vận hành chính, đồng thời capture ảnh ở từng mốc thao tác để phục vụ review nghiệp vụ/UX.

| Bước | Mục tiêu UX | Ảnh minh hoạ |
|---|---|---|
| 1 | Vào workspace điều phối, nhìn thấy toàn bộ ngữ cảnh điều hành ngay màn đầu | ![UAT 01](./mockups/uat/uat-01-workspace-initial.png) |
| 2 | Tạo nhanh Work Package mới từ selector IFC | ![UAT 02](./mockups/uat/uat-02-create-workpackage.png) |
| 3 | Chỉnh sửa IFC grouping trực tiếp trên package đã chọn | ![UAT 03](./mockups/uat/uat-03-ifc-grouping-editor.png) |
| 4 | Chọn nhiều package, gọi AI suggest rồi bulk apply template | ![UAT 04](./mockups/uat/uat-04-ai-template-bulk-apply.png) |
| 5 | Gán nguồn lực + kiểm tra eligibility theo skill/level | ![UAT 05](./mockups/uat/uat-05-resource-eligibility.png) |

### 8.1 Tinh chỉnh UX nổi bật trong flow

- **Cảm giác điều khiển nhanh:** multi-select + select all/clear selection giúp gom thao tác apply template và quản trị hàng loạt.
- **Giảm tải nhận thức:** AI assistant nạp sẵn method đề xuất từ chính context người dùng đang chọn, giảm bước nhập tay JSON.
- **Phản hồi tức thời:** eligibility panel cho kết quả đạt/không đạt theo kỹ năng ngay sau khi save assignment, tránh vòng lặp kiểm tra thủ công.
