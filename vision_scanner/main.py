"""Camera / Simulation Vision Barcode Scanner client for Supermarket POS API."""

import argparse
import glob
import os
import time
import cv2
import requests

from decoder import decode_barcodes


def post_scan_to_backend(server_url: str, barcode: str, device_id: str) -> str:
    """Send decoded barcode to POS backend and return short status label."""
    try:
        resp = requests.post(
            server_url,
            json={"barcode": barcode, "device_id": device_id},
            timeout=2.5,
        )
        if resp.status_code == 200:
            data = resp.json()
            name = data.get("name", "OK")
            price = data.get("price", "")
            return f"OK: {name} ({price})"
        if resp.status_code == 404:
            return "NOT FOUND (404)"
        return f"HTTP {resp.status_code}"
    except requests.RequestException as exc:
        return f"OFFLINE ({exc.__class__.__name__})"


def iter_frames(source: str):
    """Yield frames from webcam index or folder of images (Simulation Mode)."""
    if os.path.isdir(source):
        patterns = ("*.jpg", "*.jpeg", "*.png", "*.bmp")
        files = []
        for p in patterns:
            files.extend(glob.glob(os.path.join(source, p)))
        files.sort()
        if not files:
            raise RuntimeError(f"No images found in folder: {source}")
        idx = 0
        while True:
            img = cv2.imread(files[idx])
            idx = (idx + 1) % len(files)
            if img is not None:
                yield img
            time.sleep(0.5)
    else:
        cam_idx = int(source) if source.isdigit() else source
        cap = cv2.VideoCapture(cam_idx)
        if not cap.isOpened():
            raise RuntimeError(f"Cannot open video source: {source}")
        try:
            while True:
                ok, frame = cap.read()
                if not ok:
                    break
                yield frame
        finally:
            cap.release()


def main():
    parser = argparse.ArgumentParser(description="Vision Barcode Reader for Supermarket POS")
    parser.add_argument("--source", default="0", help="Webcam index (0,1) or image folder for Simulation Mode")
    parser.add_argument("--server", default="http://localhost:3000/api/v1/scans", help="POS Backend scan endpoint")
    parser.add_argument("--device-id", default="VISION_CAM_01", help="Device identifier")
    parser.add_argument("--cooldown", type=float, default=3.0, help="Seconds before resending same barcode")
    args = parser.parse_args()

    last_sent = {}
    last_status = "Waiting for barcode..."

    for frame in iter_frames(args.source):
        t0 = time.perf_counter()
        barcodes = decode_barcodes(frame)
        decode_ms = (time.perf_counter() - t0) * 1000.0

        now = time.time()
        for bc in barcodes:
            x, y, w, h = bc.bbox
            if w > 0 and h > 0:
                cv2.rectangle(frame, (x, y), (x + w, y + h), (0, 255, 0), 2)
                cv2.putText(
                    frame,
                    f"{bc.barcode_type}: {bc.data}",
                    (x, max(20, y - 8)),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.6,
                    (0, 255, 0),
                    2,
                )

            if now - last_sent.get(bc.data, 0.0) >= args.cooldown:
                last_status = post_scan_to_backend(args.server, bc.data, args.device_id)
                last_sent[bc.data] = now
                print(f"[VISION] {bc.barcode_type} | {bc.data} | {decode_ms:.1f} ms -> {last_status}")

        cv2.rectangle(frame, (0, 0), (frame.shape[1], 55), (20, 20, 20), -1)
        cv2.putText(
            frame,
            f"Decode: {decode_ms:.1f} ms | {last_status}",
            (10, 35),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.65,
            (255, 255, 255),
            2,
        )

        cv2.imshow("IVIS - Vision Barcode Scanner (Press Q to quit)", frame)
        if cv2.waitKey(1) & 0xFF == ord("q"):
            break

    cv2.destroyAllWindows()


if __name__ == "__main__":
    main()
