# Smart Barcode Vision & Embedded POS System (`iot_ma_vach`)

Hệ thống quét mã vạch đa kênh kết hợp **Đầu đọc nhúng phần cứng (ESP32 + UART + OLED)** và **Module Thị giác máy (Python + OpenCV + pyzbar)** kết nối đồng bộ thời gian thực về **Supermarket POS Backend (Node.js + Express + PostgreSQL + SSE)**.

## Minh họa Giao diện POS & Vision Barcode Decoder

| Web POS Dashboard (`backend/public/`) | Vision Barcode Decoder (`vision_scanner/`) |
| :---: | :---: |
| ![POS Web UI](docs/images/pos_ui_live.png) | ![Vision Barcode Decoder](docs/images/vision_scanner_demo.jpg) |

## Kiến trúc hệ thống

```mermaid
flowchart LR
    HW["Hardware Scanner (UART 115200)"] --> ESP["ESP32 + OLED SSD1306 (FSM)"]
    CAM["Camera / Simulation Folder"] --> PY["Python Vision Scanner (OpenCV + CLAHE + pyzbar)"]
    ESP -- "HTTP POST /api/v1/scans" --> API["Node.js Express POS API + PostgreSQL"]
    PY -- "HTTP POST /api/v1/scans" --> API
    API -- "Server-Sent Events (SSE)" --> UI["Web Cashier & Admin Dashboard"]
```

## Cấu trúc thư mục

- `firmware/`: Code ESP32 (`iot_ma_vach.ino`) sử dụng Finite State Machine, non-blocking UART ring-buffer, tự động reconnect Wi-Fi, kèm `config.example.h`.
- `vision_scanner/`: Module đọc mã vạch 1D/2D bằng OpenCV (CLAHE, Sharpening, Adaptive Threshold) + `pyzbar`, hỗ trợ cả Webcam và Simulation Mode.
- `backend/`: Express REST API, PostgreSQL (`db.js`), Server-Sent Events (`/api/v1/stream`), Healthcheck (`/api/v1/health`) và Web UI (`public/`).
- `docker-compose.yml`: Khởi chạy nhanh PostgreSQL + POS Backend.

## Hướng dẫn chạy nhanh

1. **Chạy Backend & Database (Docker):**
   ```bash
   docker compose up -d --build
   ```
   Kiểm tra healthcheck: `http://localhost:3000/api/v1/health`

2. **Chạy Vision Barcode Scanner (Python):**
   ```bash
   cd vision_scanner
   pip install -r requirements.txt
   python main.py --source 0 --server http://localhost:3000/api/v1/scans
   ```
   *(Hoặc truyền thư mục ảnh mẫu cho `--source ./samples` để chạy Simulation Mode).*

3. **Nạp Firmware ESP32:**
   - Sao chép `firmware/config.example.h` thành `firmware/config.h` và điền thông tin Wi-Fi / Server IP.
   - Mở `firmware/iot_ma_vach.ino` bằng Arduino IDE và nạp cho ESP32.
