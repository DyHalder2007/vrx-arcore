"""
VR-X Laptop Offloaded Hand Tracking Server (0% Phone AI Load)
-------------------------------------------------------------
Runs Google MediaPipe HandLandmarker on your fast laptop CPU so your phone
stays locked at 60 FPS for ARCore 6-DOF + stereo WebGL rendering.

Two modes:
  1) Phone Camera Offload (default, no extra hardware):
       python hand_server.py
     Receives tiny 224x168 JPEG frames from your phone via server.js (/hands/frame)
     over USB or 5 GHz Hotspot and returns 21-point 3D hand landmarks in ~4-6 ms.

  2) Direct USB / Laptop Webcam (0% phone camera + 0% phone AI, true 60 FPS):
       python hand_server.py --webcam 0
     Reads directly from a webcam clipped to your VR headset and streams 60 Hz
     hand landmarks over localhost UDP port 5007 into server.js.
"""

import argparse
import json
import os
import socket
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import cv2
import mediapipe as mp
import numpy as np

MODEL_PATH = os.path.join(
    os.path.dirname(os.path.abspath(__file__)),
    "public", "vendor", "mediapipe", "hand_landmarker.task"
)

BaseOptions = mp.tasks.BaseOptions
HandLandmarker = mp.tasks.vision.HandLandmarker
HandLandmarkerOptions = mp.tasks.vision.HandLandmarkerOptions
RunningMode = mp.tasks.vision.RunningMode


def create_landmarker(num_hands: int = 2) -> HandLandmarker:
    if not os.path.exists(MODEL_PATH):
        raise FileNotFoundError(f"Model not found: {MODEL_PATH}")
    opts = HandLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=MODEL_PATH),
        running_mode=RunningMode.VIDEO,
        num_hands=num_hands,
        min_hand_detection_confidence=0.40,
        min_hand_presence_confidence=0.40,
        min_tracking_confidence=0.35,
    )
    return HandLandmarker.create_from_options(opts)


def serialize_result(result) -> str:
    hands_out = []
    landmarks_list = result.hand_landmarks or []
    handedness_list = result.handedness or []
    for i, pts in enumerate(landmarks_list):
        side = ""
        if i < len(handedness_list) and handedness_list[i]:
            side = handedness_list[i][0].category_name or ""
        hands_out.append({
            "side": side,
            "pts": [[round(p.x, 4), round(p.y, 4), round(p.z, 4)] for p in pts],
        })
    return json.dumps(hands_out, separators=(",", ":"))


def run_http_offload(port: int, num_hands: int):
    landmarker = create_landmarker(num_hands=num_hands)
    lock = threading.Lock()
    state = {"last_ts": 0, "frames": 0, "t0": time.time()}

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt, *args):
            return

        def do_GET(self):
            if self.path == "/health":
                body = b'{"ok":true,"mode":"offload"}'
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_POST(self):
            if self.path != "/frame":
                self.send_response(404)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 512 * 1024:
                self.send_response(400)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            raw = self.rfile.read(length)
            arr = np.frombuffer(raw, dtype=np.uint8)
            bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
            if bgr is None:
                body = b"[]"
            else:
                rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
                mp_img = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
                with lock:
                    ts = max(int(time.time() * 1000), state["last_ts"] + 1)
                    state["last_ts"] = ts
                    res = landmarker.detect_for_video(mp_img, ts)
                    state["frames"] += 1
                    now = time.time()
                    if now - state["t0"] >= 5.0:
                        fps = state["frames"] / (now - state["t0"])
                        print(f"  [laptop-hands] offload active: {fps:.1f} FPS ({len(res.hand_landmarks or [])} hand(s))")
                        state["frames"] = 0
                        state["t0"] = now
                body = serialize_result(res).encode("utf-8")

            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"VR-X Laptop Hand Server (Phone Offload) listening on 127.0.0.1:{port}")
    print("Keep this window open alongside start.bat - your phone will automatically switch to 0% AI offload!")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
        landmarker.close()


def run_webcam(cam_index: int, udp_port: int, num_hands: int, flip: bool, preview: bool):
    landmarker = create_landmarker(num_hands=num_hands)
    cap = cv2.VideoCapture(cam_index, cv2.CAP_DSHOW)
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
    cap.set(cv2.CAP_PROP_FPS, 60)
    if not cap.isOpened():
        print(f"ERROR: Could not open webcam {cam_index}")
        sys.exit(1)

    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    target = ("127.0.0.1", udp_port)
    last_ts = 0
    frames = 0
    t0 = time.time()
    print(f"VR-X Laptop Hand Server (USB Webcam #{cam_index}) streaming 60 Hz to UDP 127.0.0.1:{udp_port}")
    print("Your phone will automatically disable its own camera readback + AI (0% phone hand load)!")
    try:
        while True:
            ok, bgr = cap.read()
            if not ok:
                time.sleep(0.005)
                continue
            if flip:
                bgr = cv2.flip(bgr, 1)
            rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
            mp_img = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
            ts = max(int(time.time() * 1000), last_ts + 1)
            last_ts = ts
            res = landmarker.detect_for_video(mp_img, ts)
            payload = serialize_result(res).encode("utf-8")
            sock.sendto(payload, target)
            frames += 1
            now = time.time()
            if now - t0 >= 5.0:
                print(f"  [laptop-hands] webcam: {frames / (now - t0):.1f} FPS ({len(res.hand_landmarks or [])} hand(s))")
                frames = 0
                t0 = now
            if preview:
                cv2.imshow("VR-X Laptop Hand Tracker (ESC to quit)", bgr)
                if (cv2.waitKey(1) & 0xFF) == 27:
                    break
    except KeyboardInterrupt:
        pass
    finally:
        cap.release()
        if preview:
            cv2.destroyAllWindows()
        sock.close()
        landmarker.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="VR-X Laptop Offloaded Hand Tracking Server")
    parser.add_argument("--port", type=int, default=5006, help="Local HTTP port for phone frame offload (default: 5006)")
    parser.add_argument("--webcam", type=int, default=None, help="Webcam index (e.g. 0) for direct 60 Hz laptop tracking")
    parser.add_argument("--udp-port", type=int, default=5007, help="Local UDP port into server.js for webcam mode (default: 5007)")
    parser.add_argument("--hands", type=int, default=2, help="Max hands to track (1 or 2, default: 2)")
    parser.add_argument("--flip", action="store_true", help="Mirror webcam horizontally")
    parser.add_argument("--preview", action="store_true", help="Show webcam preview window")
    args = parser.parse_args()

    if args.webcam is not None:
        run_webcam(args.webcam, args.udp_port, args.hands, args.flip, args.preview)
    else:
        run_http_offload(args.port, args.hands)
