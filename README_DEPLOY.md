# Sổ Quán Ăn AI — WebApp (PWA cho iPhone & iPad)

Bản WebApp nhẹ (< 40 KB, không cần build, chạy offline hoàn toàn) tương thích dữ liệu 1-1 với bản Android APK (`v1.8+`).

## 1. Deploy MIỄN PHÍ 100% lên Cloudflare Pages (15 giây)
1. Vào [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages** → **Create** → **Pages** → **Upload assets**.
2. Kéo thả toàn bộ thư mục `web_app/` vào là xong — nhận ngay link HTTPS `https://so-quan-an.pages.dev` (băng thông không giới hạn, miễn phí vĩnh viễn).
3. *(Hoặc dùng GitHub Pages / Vercel đều miễn phí tương tự.)*

## 2. Cài như App thật lên iPhone / iPad
1. Mở link trên bằng **Safari** (iPhone hoặc iPad).
2. Bấm nút **Chia sẻ (↑)** → chọn **Thêm vào Màn hình chính (Add to Home Screen)**.
3. Mở từ icon ngoài màn hình chính: chạy toàn màn hình, lưu dữ liệu offline trong máy.

## 3. Đồng bộ dữ liệu Android ↔ iPhone ↔ iPad qua Google Drive (0đ)
- **Cách 1 (Dùng ngay không cần cấu hình):**
  - Trên Android (`v1.8`) hoặc WebApp: vào tab **Drive / Xuất báo cáo** → bấm **Xuất File Backup (.json)** → lưu vào Google Drive / iCloud / Zalo.
  - Trên máy khác: bấm **Nhập / Khôi phục File Backup (.json)** là toàn bộ sổ thu chi, chi phí cố định & thực đơn lên đủ ngay.
- **Cách 2 (Đồng bộ 1 chạm trực tiếp vào Google Drive cá nhân):**
  1. Vào [console.cloud.google.com](https://console.cloud.google.com) → tạo project miễn phí → bật **Google Drive API**.
  2. Vào **Credentials → Create OAuth client ID (Web application)** → thêm domain WebApp (vd `https://so-quan-an.pages.dev`) vào **Authorized JavaScript origins**.
  3. Copy **Client ID** dán vào tab **Drive** trong WebApp → bấm **Đẩy lên Drive / Tải từ Drive** 1 chạm (dữ liệu nằm trong chính Google Drive 15 GB của chủ quán, chi phí server = 0đ).
