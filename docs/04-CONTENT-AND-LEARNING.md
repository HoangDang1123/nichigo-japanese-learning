# Chiến lược nội dung và mô hình học tập Nichigo

**Trạng thái:** Hướng **Nichigo Hybrid** đã được Product Owner đồng ý và ghi tại [ADR-014](02-DECISIONS.md). Cấu trúc curriculum, ví dụ và hành vi Railway bên dưới là **PROPOSED**, chưa được phê duyệt để triển khai. Các lựa chọn còn thiếu nằm ở mục **OPEN**. Tài liệu này là nguồn mô tả curriculum; [PRD](01-PRD.md) giữ phạm vi sản phẩm, [kiến trúc](03-ARCHITECTURE.md) giữ mô hình hệ thống, còn [backlog](05-BACKLOG.md) giữ ticket và phụ thuộc.

## JPN-021 — Định dạng biên soạn nội dung (đã merge)

Gói dữ liệu phẳng có `manifest.json` phiên bản `1.0`; manifest khai báo tối đa một file cho mỗi loại `rights`, `media`, `items`, `lessons`, `paths`. Rights, Media và Item dùng CSV UTF-8 với cột cố định; Lesson và Path dùng JSON UTF-8 với `schemaVersion` và mảng cùng tên loại. [Hợp đồng biên soạn](../contracts/02-CONTENT-PACKAGE-CONTRACT.md) ghi chính xác tên trường, giới hạn và mã lỗi; `content/schemas/v1` là schema máy đọc được. Chỉ `1.0` được hỗ trợ; phiên bản khác bị từ chối, không được tự suy diễn cách nâng cấp.

Sáu `Item.kind` hiện có là `kana`, `vocabulary`, `grammar`, `kanji`, `example`, `dialogue`. Tối thiểu, mỗi Item cần `key`, `kind`, `payload`, `rightsKey`; payload cần lần lượt `script/glyph/reading`, `surface/reading/glossVi`, `pattern/explanationVi`, `glyph/meaningVi`, `textJa/translationVi`, hoặc `turns`. Một Item có khóa ổn định có thể được tham chiếu từ nhiều Lesson. Lesson cần `key`, `slug`, `titleVi`, `rightsKey`, `objectives`, `sections`; mỗi Section có khóa và các Item được sắp theo `position`. Path cần `key`, `titleVi`, `rightsKey`, `stages`; mỗi Stage chứa Chapter, mỗi Chapter chứa placement tham chiếu Lesson bằng khóa ổn định. Đây là cấu trúc dữ liệu biên soạn, không phê duyệt số Stage, syllabus hay quy tắc Railway station.

Khóa ngoài có dạng chữ thường, chữ số và dấu gạch nối, bắt đầu bằng chữ cái; giữ nguyên khóa khi sửa nội dung để tái sử dụng và đối chiếu phiên bản. Khóa Item/Lesson/Media là toàn cục theo loại; khóa Rights là toàn cục; Section chỉ duy nhất trong Lesson và placement chỉ duy nhất trong Chapter. `position` là thứ tự hiển thị, không phải định danh. Gói có thể tham chiếu bản ghi cùng gói hoặc bản ghi đã có; tra cứu cơ sở dữ liệu là chỉ đọc. Gói khai báo Rights mới chỉ cung cấp nguồn, ghi công, cơ sở quyền và tham chiếu bằng chứng; nó không thể tự đặt trạng thái `cleared`. `valid` nghĩa là cấu trúc hợp lệ, **không** nghĩa là `publicationReady`. Dry-run hiện luôn báo `publicationReady: false`. Cần biên tập viên kiểm tra tiếng Nhật/tiếng Việt, nguồn gốc, giấy phép và tài sản media trước khi xuất bản; JPN-022 chịu trách nhiệm thao tác xuất bản có thẩm quyền. Ví dụ trong `content/examples/v1/valid` là dữ liệu minh họa do NichiGo tạo, không sao chép nội dung giáo trình.

## APPROVED — Định hướng Nichigo Hybrid

Nichigo kết hợp giao tiếp tiếng Nhật thực tế với kiến thức ngôn ngữ có trình tự và chuẩn bị cho phạm vi JLPT N5 ban đầu. Irodori là **khung tham khảo** cho tình huống đời sống, mục tiêu Can-do và hoạt động giao tiếp. Minna no Nihongo là **khung tham khảo** cho tiến trình ngữ pháp, kiến thức tiên quyết và bài tập có cấu trúc. Cả hai **không phải kho dữ liệu nội dung** để sao chép. Nichigo tự xây curriculum, mã định danh Lesson và thư viện nội dung dùng chung; mô hình có thể mở rộng sau N5 nhưng N4+ không thuộc MVP hiện tại.

Không suy ra cấp độ JF/CEFR tương đương trực tiếp với cấp độ JLPT. Không sao chép bài học, giải thích, bài tập, âm thanh hay hình ảnh của giáo trình vào Nichigo khi chưa xác minh quyền sử dụng cụ thể. Việc dùng tài liệu tham khảo để kiểm tra kiến thức không thay thế kiểm tra nguồn, giấy phép và độ chính xác ngôn ngữ trước khi xuất bản. Hướng Hybrid không phải cam kết curriculum đã được chuyên gia chứng nhận hoặc bao phủ toàn bộ N5.

**Nguyên tắc Learn by Building:** trải nghiệm tự học của người sáng lập giúp tìm vấn đề và hình thành giả thuyết UX, không chứng minh một thứ tự học phù hợp cho tất cả người học. Dữ kiện ngôn ngữ, ví dụ, phát âm và nét viết cần được kiểm chứng từ nguồn đáng tin cậy trước khi xuất bản.

## PROPOSED — Cấu trúc học tập

`Learning Path → Stage → Chapter → Lesson` là phân cấp **khái niệm**, chưa quyết định mỗi cấp phải có bảng dữ liệu riêng. Learning Path là hành trình mặc định có thứ tự cho người mới. Người học vẫn có thể duyệt Skills và vào Practice độc lập; không buộc mọi hoạt động đi qua Learning Path.

| Stage | Vai trò đề xuất | Giới hạn diễn giải |
| --- | --- | --- |
| **0 — Foundation** | Hệ chữ viết, phát âm, Hiragana và Katakana. | Giai đoạn nhập môn, không phải một cấp JLPT/CEFR chính thức. |
| **1 — Introduction** | Chào hỏi, giới thiệu bản thân, cấu trúc câu cơ bản và tương tác thường ngày. | Kết hợp mục tiêu giao tiếp với kiến thức tiên quyết. |
| **2 — N5 Foundation** | Từ vựng, ngữ pháp, kanji nền tảng, nghe và đọc trong ngữ cảnh thực tế. | Chỉ gắn nhãn N5 sau khi đối chiếu nội dung được duyệt. |
| **3 — N5 Consolidation** | Giao tiếp tích hợp, ôn kiến thức và bài tập mở đầu theo phong cách JLPT. | Thi thử JLPT đầy đủ vẫn ngoài MVP nếu chưa được duyệt. |

**Chapter** nhóm các Lesson theo chủ đề giao tiếp, mục tiêu học hoặc kỹ năng nền tảng. Hiragana, Katakana, Chào hỏi và giới thiệu, Tự giới thiệu, Sinh hoạt hằng ngày, Ăn uống và mua sắm là **ví dụ nhóm**, không phải danh mục hoặc thứ tự đã duyệt. Chapter về hệ chữ viết hoàn toàn hợp lệ dù không xoay quanh một tình huống giao tiếp. Thứ tự Chapter cần cân bằng mục tiêu Can-do và kiến thức ngữ pháp tiên quyết. Chapter có thể có hoạt động ôn tập; việc Chapter Review có bắt buộc hay không còn **OPEN**.

**Lesson** là đơn vị chính của việc học có hướng dẫn và tiến độ hoàn thành bài. Mỗi Lesson *có thể* có mục tiêu học hoặc Can-do, nội dung có thứ tự, từ vựng/ngữ pháp, kana/kanji, hoạt động nghe/đọc/viết/nói, bài tập, kiểm tra kiến thức và tiêu chí hoàn thành phù hợp. Không yêu cầu tất cả loại nội dung trong từng Lesson. Một Lesson có thể ưu tiên giao tiếp, chữ viết hoặc ngữ pháp theo mục tiêu của nó; đánh giá sự cân bằng ở cấp Chapter và Stage, không áp tỷ lệ 50/50 cứng cho từng Lesson. **Hoàn thành Lesson không tự động chứng minh đã thành thạo mọi từ vựng hoặc điểm ngữ pháp trong Lesson.** Thời lượng 5–15 phút chỉ là giả thuyết UX, chưa phải yêu cầu được duyệt.

## PROPOSED — Skills, Practice và đánh giá

Skills là lối vào học/ôn độc lập, không phải cấp con của Learning Path. Các cách phân loại dưới đây phục vụ thiết kế curriculum, **không xác nhận tất cả đã triển khai hoặc nằm trong MVP**:

| Nhóm | Khái niệm |
| --- | --- |
| **Knowledge domains** | Kana, Vocabulary, Grammar, Kanji. |
| **Language skills** | Listening, Reading, Writing, Speaking. |
| **Practice modes** | Flashcards, Quiz, Review, Mini Games. |
| **Assessments** | Lesson Check, Chapter Review, Stage Review, JLPT Practice. |

Lesson, Skills và Practice cùng tham chiếu bản ghi nội dung chuẩn cho kana, từ vựng, ngữ pháp, kanji, ví dụ và media được duyệt; không nhân bản nội dung chuẩn theo màn hình. Theo [ADR-016–022](02-DECISIONS.md), Guest và User đều được xem/tìm kiếm nội dung Skills đã rà soát, đủ điều kiện và xuất bản, dùng flashcards/Practice hỗ trợ và Vocabulary Quick Check không giới hạn lượt. Truy cập Item chuẩn trong Skills không mở toàn bộ Lesson, ngữ cảnh riêng của Lesson hay Assessment chính thức. Catalog Lesson công khai có metadata; Guest chọn Start Learning để mở Lesson mới, tối đa 2 lần/ngày theo Asia/Ho_Chi_Minh, kể cả khi chọn Lesson sau trực tiếp. Nội dung/hoạt động/Assessment đầy đủ phải được backend kiểm tra quyền mở; User đăng nhập không có hạn mức này. Bookmark của Guest là tối đa 20 Item chuẩn đang lưu chung mọi nhóm Skills, tách biệt với việc mở/hoàn thành Lesson và mastery. Đây là quy tắc đã duyệt, **chưa được triển khai**.

**Ba tương tác khác nhau:** Vocabulary Quick Check là ôn từ nhẹ trong Skills, có phản hồi ngay và có thể chấm trên client ở prototype hiện tại; nó không tạo điểm Assessment chính thức, không hoàn thành/mở Lesson và không tự chứng minh mastery. Practice cho hoạt động Lesson phản hồi ngay, cho làm lại, không tạo điểm Assessment. Official Lesson Assessment chỉ có ở Lesson được cấu hình; chấm trên server với năm loại Single Choice, Matching Pairs, Fill in the Blank, Ordering, Typed Answer, mỗi hoạt động trọng số bằng nhau và chỉ đạt trọn điểm hoặc 0. Đạt từ 80% thì qua, làm lại không giới hạn; lần trượt sau không xóa lần qua. Lesson cần Assessment hoàn thành khi qua; Lesson không có Assessment cần hành động hoàn thành rõ ràng. Kích thước Assessment tùy Lesson (thường 5 hoặc 8–10), dùng câu hỏi đã rà soát, xoay thứ tự/câu hỏi và tái dùng khi ngân hàng thiếu đa dạng. Đáp án, biến thể chấp nhận và giải thích chính thức chỉ hiện sau khi nộp toàn bộ; câu trả lời gõ dùng biến thể được biên soạn cùng chuẩn hóa Unicode/khoảng trắng có kiểm soát, không mặc nhiên coi Kana, Kanji, Romaji tương đương.

Assessment dở dang được lưu tự động trên backend; bản nháp tạm khi offline cần đối soát khi kết nối lại, không ghi đè bản mới hơn hoặc nộp thiếu câu do chưa đồng bộ. Nộp lặp không tạo điểm trùng. Lần thử ghim đúng revision Lesson/Activity khi bắt đầu; Item chuẩn và Activity/Question có định danh riêng. Chỉ câu hỏi và revision đủ điều kiện, đã rà soát, xuất bản mới dùng để đánh giá chính thức. Nếu quyền của Item/media bị thu hồi giữa lần thử, dừng an toàn mà không tính trượt; giữ điểm/hoàn thành hợp lệ trước đó nhưng không phát lại nội dung bị cấm. JPN-021/JPN-022 hiện chỉ hỗ trợ package `1.0` và pipeline operator đã mô tả; xuất bản Activity là công việc tương lai, không phải schema `1.0` đã duyệt. Chính sách mastery, Chapter Review, lưu lần thử dở dang và hợp đồng transport chi tiết vẫn chưa được duyệt.

## PROPOSED — Quy trình thiết kế Lesson

1. Xác định mục tiêu giao tiếp hoặc mục tiêu kiến thức có thể quan sát được.
2. Chọn từ vựng, ngữ pháp, hệ chữ viết và kỹ năng cần cho mục tiêu đó.
3. Kiểm tra kiến thức tiên quyết và thứ tự hợp lý trong Chapter/Stage.
4. Đối chiếu phạm vi kiến thức JLPT dự kiến, nhưng không tuyên bố tương đương JF/CEFR hoặc bao phủ N5 khi chưa xác minh.
5. Thiết kế hoạt động theo ngữ cảnh và kiểm tra kiến thức phù hợp; không buộc một cấu trúc cố định cho mọi Lesson.
6. Rà soát tính đúng đắn ngôn ngữ, nguồn tham chiếu, ghi công và quyền sử dụng từng văn bản/media.
7. Kiểm tra dữ liệu và xuất bản qua pipeline JPN-021/JPN-022: bản nháp → validation/dry-run → rà soát nguồn/quyền và ngôn ngữ có thẩm quyền → publish có kiểm soát → lưu vết phiên bản.

JPN-021 kiểm tra khóa ổn định và trùng lặp, trường bắt buộc, tham chiếu, thứ tự, chu trình tiên quyết, định dạng kana/kanji và metadata nguồn/quyền; dry-run trả lỗi theo dòng mà không ghi dữ liệu. JPN-022 đã merge: CLI operator cục bộ có xác thực thực hiện import idempotent, review và publish với version pin rõ ràng; đây không phải HTTP operator API.

**Ma trận minh họa — chưa duyệt, không phải syllabus hoặc nội dung để xuất bản:**

| Stage | Chapter | Lesson | Can-do / mục tiêu | Từ vựng | Ngữ pháp | Kỹ năng | Tham chiếu JLPT | Tiên quyết | Nguồn tham chiếu |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Hiragana | Nhận biết âm và chữ đầu tiên | Nhận ra một số ký tự Hiragana đã học. | Chưa ấn định | Không bắt buộc | Đọc, nghe; viết nếu có asset được duyệt | Nhập môn; chưa gán N5 | Không | Cần xác minh nguồn ngôn ngữ và quyền asset. |
| 1 | Chào hỏi và giới thiệu | Chào hỏi trong tình huống đơn giản | Chọn lời chào phù hợp với một ngữ cảnh đã học. | Chưa ấn định | Cấu trúc cần xác định sau khi kiểm tra tiên quyết | Nghe, nói, đọc tùy thiết kế | Chưa đối chiếu N5 | Nội dung Stage 0 phù hợp | Irodori cho khung Can-do, Minna no Nihongo cho trình tự kiến thức; không lấy nội dung. |

Số lượng bài, thứ tự, mục tiêu cụ thể và mức JLPT của từng dòng vẫn cần chuyên môn nội dung và duyệt của Product Owner. Không suy rộng ma trận này thành toàn bộ N5.

## PROPOSED — Tác động lên Railway Journey

[JPN-030](implementation/JPN-030-learning-path.md) hiện là UI preview với các biến thể station minh họa, chưa được nối vào curriculum hay tiến độ thật. Giữ nguyên hướng hình ảnh đã được duyệt và **không đổi hành vi UI trong công việc tài liệu này**.

- **Phương án A:** station đại diện Chapter; chọn station có thể hiện các Lesson trong vùng thông tin hiện có hoặc Chapter Canvas. Có hành động rõ để tiếp tục Lesson kế tiếp và điều hướng Stage dễ hiểu.
- **Phương án B:** station tiếp tục đại diện Lesson, được nhóm trực quan theo Chapter.

**Đã quyết (ADR-026, 2026-11-28): mỗi station là một Chapter, mỗi Chapter chứa các Lesson.** Nếu hiển thị tiến độ Chapter sau này, chỉ tổng hợp từ tiến độ Lesson đã xác minh; không tự tạo giá trị hoàn thành, ôn tập, chuỗi học hay mastery trong Railway.

## PROPOSED — Tác động lên mô hình nội dung

Đợt thiết kế [JPN-020](05-BACKLOG.md) đã chọn cách biểu diễn Stage/Chapter và thứ tự Chapter–Lesson; định danh Lesson ổn định, độc lập số bài trong giáo trình; tham chiếu nội dung chuẩn dùng lại; mục tiêu Can-do; quan hệ tiên quyết; metadata JLPT và metadata mức giao tiếp **tách biệt**; nguồn gốc, giấy phép, trạng thái review/xuất bản; và ranh giới giữa tiến độ hoàn thành Lesson với luyện tập/mastery từng item. Mỗi item chuẩn cần có khóa ổn định, loại nội dung, phiên bản, mức học thích hợp, văn bản/cách đọc/bản dịch khi phù hợp, ví dụ nếu cần, nguồn/giấy phép và trạng thái duyệt/xuất bản. Phân biệt `introductory` với `N5`; không tự gán tương đương giữa các thang mức. Đây là nhu cầu khái niệm, **không phải syllabus hoặc API mới đã duyệt**. [Kiến trúc](03-ARCHITECTURE.md) phân biệt mô hình sơ bộ với V4 đã merge; tiến độ người học vẫn chưa có migration.

**Cập nhật kỹ thuật JPN-020–JPN-023:** V4–V8 và JPN-020–JPN-023 đã merge. API công khai chỉ đọc revision đã niêm phong và còn đủ quyền sử dụng. JPN-021 kiểm tra gói biên soạn; JPN-022 cung cấp CLI operator cục bộ để import, review và publish. JPN-023 thêm gói nháp gốc gồm ba Lesson, đã kiểm tra import/publish trong cơ sở dữ liệu cô lập. Chưa có human language/Rights review, curriculum acceptance hoặc publication production. Nền tảng kỹ thuật này **không duyệt** Stage/Chapter syllabus, số lượng Lesson chính thức, cách gán station Railway hoặc bao phủ N5.

## Khung chương trình (Product Owner duyệt hướng, 2026-11-29)

Khung này cụ thể hóa ADR-014 và ADR-026. Danh sách chương có thể điều chỉnh khi soạn; mỗi chương vẫn cần soạn, soát (ADR-024) và Product Owner chấp nhận trước khi xuất bản. Chưa phải cam kết bao phủ N5.

- **Nguyên tắc:** đi từ dễ tới khó; mỗi chương theo một chủ đề giao tiếp; mỗi chương có một danh sách từ vựng, chia thành 2–4 bài; dạy một từ bằng kana trước rồi mới dạy Kanji của từ đó. Mọi từ phải ghi rõ ngữ cảnh dùng: nói với ai, lúc nào, mức thân mật hay lịch sự, khác gì với từ gần nghĩa.
- **Khung tham khảo:** lộ trình chính bám sát thứ tự bài của Irodori 入門 (giáo trình lớp của Product Owner): 第N課 ứng với chương N (ADR-032, 2026-12-07). Marugoto và các bài "Easy Japanese" của NHK chỉ để tham khảo thêm. Chỉ lấy cấu trúc và chủ đề, không chép nội dung (ADR-014).
- **Chặng 0 — Kana:** dùng phần Kana hiện có trên giao diện.
- **Chặng 1 — Nhập môn (chưa có Kanji), theo Irodori 入門:** 1. Chào hỏi (gói `nichigo-course-v1` v0.2.0); 2. Khi chưa hiểu (nhờ nói lại, số 0–10 với cả hai cách đọc 4/7/9, hỏi cách nói bằng tiếng Nhật); 3. Giới thiệu bản thân (N です, 〜から きました, 〜ですか, も, từ trên đơn đăng ký bằng kana); các chương sau theo 第4課 trở đi. Chương 2–3 đang ở dạng nháp (v0.3.0), chưa được PO chấp nhận. これ/それ, だれ và cảm ơn/xin lỗi được đưa vào chương Irodori tương ứng hoặc bổ sung vào chương gần nhất nếu Irodori không có.
- **Lộ trình JLPT (sau MVP, ADR-032):** dùng lại các Item đã có, sắp xếp theo hướng JLPT (tham khảo khung Minna no Nihongo) và bổ sung các điểm N5 mà Irodori không có. `jlptLevelCode` chỉ gắn khi chắc chắn là N5.
- **Chặng 2 — N5 (dự kiến cũ, sẽ xem lại theo Irodori):** bắt đầu có ngữ pháp và Kanji. Dự kiến: 5. Số đếm, giờ, ngày (Kanji đầu tiên 一二三, 日, 月); 6. Gia đình; 7. Ăn uống (を, 食べます); 8. Đi lại (に/へ, 行きます); tổng cộng khoảng 12–15 chương cho phần cốt lõi N5.
- **Gói nội dung:** các chương nối tiếp trong cùng package key `nichigo-course-v1` với phiên bản tăng dần, cùng lộ trình `nichigo-beginner-path`.

## Phạm vi MVP và các quyết định OPEN

Vertical slice ban đầu vẫn là học Hiragana nền tảng, Assessment, phản hồi và tiến độ lưu được, đi cùng các yêu cầu guest/account hiện có trong [PRD](01-PRD.md). Số lượng chữ đầu, audio và tài sản nét viết cụ thể **chưa được duyệt**; kích thước Assessment được cấu hình theo Lesson, thường 5 hoặc 8–10 hoạt động, không ấn định nội dung cụ thể. Không thêm N4+, thi thử đầy đủ, Mini Games hay thuật toán ôn nâng cao vào MVP bằng tài liệu này.

Product Owner cần quyết định trước khi chốt thiết kế/triển khai:

1. Số lượng và thứ tự Chapter, Lesson chính thức.
2. Syllabus Chapter và mức bao phủ N5 đã được kiểm chứng.
3. Cách hiển thị kiến thức tiên quyết và các giới hạn truy cập khác nếu có; soft unlock giữa các Lesson đã được duyệt.
4. Chapter Review có bắt buộc hay không. *(MVP: không có Chapter Review, ADR-025.)*
5. ~~Railway station đại diện Chapter hay Lesson.~~ *(Đã quyết: Chapter, ADR-026.)*
6. Tiêu chí hoàn thành Chapter; Lesson cần Assessment hoàn thành khi qua từ 80%, Lesson không có Assessment cần thao tác hoàn thành rõ ràng.
7. Mức theo dõi mastery và thuật toán review.
8. Quyền sử dụng nội dung, giấy phép và tính sẵn có của audio/hình/nét viết đã được rà soát.

## UX: spotlight tutorial steps (proposed)
1. Highlight main 'Start learning' / learning path CTA.
2. Highlight free skill selection.
3. Highlight lesson continue/progress affordance.
4. Highlight Help / replay tour control.
Each step targets an actual DOM selector/test ID; overlay dims rest of UI; popover arrow anchors to highlighted element; Back/Next/Skip, step indicator/progress; focus and viewport handling. Tour is about **how to use the web**, not an assessment of learner level.
