# 🔫 Cò Quay Shotgun — Buckshot Roulette Discord Bot

Discord Bot đấu trí sinh tồn phong cách **Industrial – Neon CRT – Pixel Art sắc nét**, tối ưu chạy cực nhẹ trên **Render.com Free Tier (~512MB RAM, không DB nặng)**.

## Điểm nổi bật
- **Single Live Embed Board:** Toàn bộ trận đấu cập nhật tại chỗ trên **đúng 1 tin nhắn Embed duy nhất**, tự dọn attachment cũ mỗi lần cập nhật để không bị chồng file/cache ảnh cũ.
- **Tin nhắn ẩn (`Ephemeral`) kèm ảnh Pixel riêng:** Kết quả soi đạn của Kính Lúp, Điện Thoại Cùi, Bộ Đảo Cực chỉ người dùng thấy và tự cập nhật gọn thay vì spam.
- **52 Asset Pixel Art đồng bộ + GIF động thời gian thực:** Bối cảnh sảnh chờ, bàn kim loại, bàn Sinh Tử, Chủ Sòng, súng shotgun thường & cưa nòng, đạn đỏ/xanh/bí ẩn, 10 vật phẩm, VFX nổ súng/khói/máu/quét CRT, xử lý nearest-neighbor không mờ nhòe.
- **Chỉ mở 1 endpoint ngầm `GET /health` -> `200 OK`** theo biến `PORT` để giữ dịch vụ Render Free sống (không Web Dashboard, không HTML).

## Lệnh trong Discord
- `/coquay solo [hinh_phat]` — Đấu sinh tồn Best-of-3 với **Chủ Sòng (Dealer AI)**
- `/coquay pvp [doi_thu] [hinh_phat]` — Mở bàn **1v1 Đấu Trí** với hội bạn trong server
- `/coquay luat` — Xem nhanh luật chơi & 10 vật phẩm (tin nhắn ẩn)
- `/coquay dong` — Đóng bàn đang mở trong kênh

## Triển khai nhanh trên Render.com (Free Tier)
1. Tạo bot tại [Discord Developer Portal](https://discord.com/developers/applications) → lấy `DISCORD_TOKEN` và `DISCORD_CLIENT_ID`.
2. Mời bot vào server với scope `bot` + `applications.commands` (quyền cơ bản: `Send Messages`, `Embed Links`, `Attach Files`).
3. Push repo lên GitHub → trên Render.com chọn **New Blueprint** (tự đọc `render.yaml`) hoặc **New Web Service**:
   - Build Command: `npm install && npm run build`
   - Start Command: `npm start`
   - Health Check Path: `/health`
   - Environment Variables: `DISCORD_TOKEN`, `DISCORD_CLIENT_ID` (và tùy chọn `DISCORD_GUILD_ID` nếu muốn test slash command tức thì trong 1 server).

## Chạy cục bộ (Local)
```bash
cp .env.example .env
# Điền DISCORD_TOKEN và DISCORD_CLIENT_ID vào .env
npm install
npm run dev
```
