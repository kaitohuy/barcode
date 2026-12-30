"""Rule-based image preprocessing and 1D/2D barcode decoding."""

from dataclasses import dataclass
from typing import List, Tuple
import cv2
import numpy as np

try:
    from pyzbar import pyzbar
    HAS_PYZBAR = True
except ImportError:
    HAS_PYZBAR = False


@dataclass
class DecodedBarcode:
    data: str
    barcode_type: str
    bbox: Tuple[int, int, int, int]  # (x, y, w, h)


def preprocess_for_barcode(frame: np.ndarray) -> List[np.ndarray]:
    """Generate rule-based enhanced variants for robust decoding under poor lighting."""
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)

    # 1. CLAHE for uneven lighting / glare
    clahe = cv2.createCLAHE(clipLimit=2.5, tileGridSize=(8, 8))
    enhanced = clahe.apply(gray)

    # 2. Unsharp mask / sharpening for slightly blurred barcodes
    blurred = cv2.GaussianBlur(enhanced, (0, 0), 2.0)
    sharpened = cv2.addWeighted(enhanced, 1.5, blurred, -0.5, 0)

    # 3. Adaptive threshold for high-contrast 1D bars
    thresh = cv2.adaptiveThreshold(
        enhanced, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 21, 5
    )

    return [gray, enhanced, sharpened, thresh]


def decode_barcodes(frame: np.ndarray) -> List[DecodedBarcode]:
    """Decode 1D/2D barcodes using pyzbar with OpenCV QRCodeDetector fallback."""
    results: List[DecodedBarcode] = []
    seen = set()

    variants = preprocess_for_barcode(frame)

    if HAS_PYZBAR:
        for img in variants:
            decoded_objs = pyzbar.decode(img)
            for obj in decoded_objs:
                text = obj.data.decode("utf-8", errors="ignore").strip()
                if not text or text in seen:
                    continue
                seen.add(text)
                rect = obj.rect
                results.append(
                    DecodedBarcode(
                        data=text,
                        barcode_type=obj.type,
                        bbox=(rect.left, rect.top, rect.width, rect.height),
                    )
                )
            if results:
                break

    # Fallback to OpenCV QRCodeDetector if pyzbar is unavailable or found nothing
    if not results:
        qr_detector = cv2.QRCodeDetector()
        for img in variants[:2]:
            val, points, _ = qr_detector.detectAndDecode(img)
            if val and val not in seen:
                seen.add(val)
                if points is not None and len(points) > 0:
                    pts = points[0].astype(int)
                    x, y, w, h = cv2.boundingRect(pts)
                else:
                    x, y, w, h = 0, 0, 0, 0
                results.append(DecodedBarcode(data=val.strip(), barcode_type="QRCODE", bbox=(x, y, w, h)))
                break

    return results
