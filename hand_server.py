"""
VR-X Laptop Offloaded Hand Tracking Server (0% Phone AI Load, up to 50-60 Hz)
----------------------------------------------------------------------------
Runs Google MediaPipe HandLandmarker on your fast laptop CPU so your phone
stays locked at 60 FPS for ARCore 6-DOF + stereo WebGL rendering.

Transports (both active simultaneously):
  - Raw UDP 0.0.0.0:5006   : Ultra-low-latency 50-60 Hz single-packet JPEG offload
                             over 5 GHz Wi-Fi / Windows Hotspot -> relays landmarks
                             to server.js via localhost UDP 5007.
  - HTTP 127.0.0.1:5006    : Persistent Keep-Alive offload for USB (adb reverse)
                             + /health + live /config (1-Hand / 2-Hand hot-swap).

Optional direct webcam mode:
  python hand_server.py --webcam 0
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
        num_hands=max(1, min(2, int(num_hands))),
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


def run_offload_server(port: int, udp_out_port: int, num_hands: int):
    lock = threading.Lock()
    state = {
        "landmarker": create_landmarker(num_hands=num_hands),
        "num_hands": max(1, min(2, int(num_hands))),
        "last_ts": 0,
        "frames": 0,
        "t0": time.time(),
        "transport": "HTTP",
    }

    def set_num_hands(n: int):
        n = 1 if int(n) <= 1 else 2
        with lock:
            if state["num_hands"] == n:
                return n
            old = state["landmarker"]
            state["landmarker"] = create_landmarker(num_hands=n)
            state["num_hands"] = n
            state["last_ts"] = 0
            try:
                old.close()
            except Exception:
                pass
            print(f"  [laptop-hands] switched to {n}-Hand mode")
            return n

    def infer_jpeg(raw: bytes, transport: str) -> bytes:
        arr = np.frombuffer(raw, dtype=np.uint8)
        bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if bgr is None:
            return b"[]"
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        mp_img = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
        with lock:
            ts = max(int(time.time() * 1000), state["last_ts"] + 1)
            state["last_ts"] = ts
            res = state["landmarker"].detect_for_video(mp_img, ts)
            state["frames"] += 1
            state["transport"] = transport
            now = time.time()
            if now - state["t0"] >= 5.0:
                fps = state["frames"] / (now - state["t0"])
                print(
                    f"  [laptop-hands] {transport} {state['num_hands']}-hand: "
                    f"{fps:.1f} FPS ({len(res.hand_landmarks or [])} detected)"
                )
                state["frames"] = 0
                state["t0"] = now
        return serialize_result(res).encode("utf-8")

    # Background Raw UDP JPEG receiver (50-60 Hz over 5 GHz Wi-Fi / Hotspot)
    udp_stop = threading.Event()
    udp_in = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    udp_in.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 262144)
    udp_in.settimeout(0.5)
    udp_in.bind(("0.0.0.0", port))
    udp_out = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    udp_target = ("127.0.0.1", udp_out_port)

    def udp_loop():
        while not udp_stop.is_set():
            try:
                data, _ = udp_in.recvfrom(65535)
                if len(data) < 64:
                    continue
                out_json = infer_jpeg(data, "UDP")
                udp_out.sendto(out_json, udp_target)
            except socket.timeout:
                continue
            except Exception:
                continue

    udp_thread = threading.Thread(target=udp_loop, daemon=True)
    udp_thread.start()

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt, *args):
            return

        def send_json(self, code: int, obj: dict):
            body = json.dumps(obj, separators=(",", ":")).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path == "/health":
                self.send_json(200, {
                    "ok": True,
                    "mode": "offload",
                    "udpPort": port,
                    "maxHands": state["num_hands"],
                })
                return
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            if self.path == "/config":
                raw = self.rfile.read(min(length, 4096)) if length > 0 else b"{}"
                try:
                    cfg = json.loads(raw.decode("utf-8"))
                    n = set_num_hands(cfg.get("maxHands", state["num_hands"]))
                    self.send_json(200, {"ok": True, "maxHands": n})
                except Exception:
                    self.send_json(400, {"ok": False})
                return
            if self.path != "/frame":
                self.send_response(404)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            if length <= 0 or length > 512 * 1024:
                self.send_response(400)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            raw = self.rfile.read(length)
            body = infer_jpeg(raw, "HTTP")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"VR-X Laptop Hand Server listening on Raw UDP 0.0.0.0:{port} + HTTP 127.0.0.1:{port} ({state['num_hands']}-Hand)")
    print("Keep this window open alongside start.bat - your phone automatically switches to 0% AI offload!")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        udp_stop.set()
        srv.server_close()
        udp_in.close()
        udp_out.close()
        with lock:
            state["landmarker"].close()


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
    parser.add_argument("--port", type=int, default=5006, help="UDP + local HTTP port for phone frame offload (default: 5006)")
    parser.add_argument("--webcam", type=int, default=None, help="Webcam index (e.g. 0) for direct 60 Hz laptop tracking")
    parser.add_argument("--udp-port", type=int, default=5007, help="Local UDP port into server.js for landmark relay (default: 5007)")
    parser.add_argument("--hands", type=int, default=2, help="Max hands to track (1 or 2, default: 2)")
    parser.add_argument("--flip", action="store_true", help="Mirror webcam horizontally")
    parser.add_argument("--preview", action="store_true", help="Show webcam preview window")
    args = parser.parse_args()

    if args.webcam is not None:
        run_webcam(args.webcam, args.udp_port, args.hands, args.flip, args.preview)
    else:
        run_offload_server(args.port, args.udp_port, args.hands)
