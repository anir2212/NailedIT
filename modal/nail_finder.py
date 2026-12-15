"""Nail finder on Modal: the same model and code as experiments/nail_masks/live_yolo_server.py.

Deploy:  modal deploy modal/nail_finder.py
The model file is downloaded at image build time and checked against the SHA-256 of the
verified checkpoint, so Modal runs exactly the file the local server runs.
Package versions are pinned to the ones the local server uses, so outputs match.
"""
import base64
import os
import time

import modal

MODEL_URL = "https://huggingface.co/mnemic/nails_seg_yolov8/resolve/main/nails_seg_s_yolov8_v1.pt"
MODEL_SHA256 = "99b7d1c6ceb4bde32d80fe7ae8c8eb809c27d99b55cf9db54b6692afe68f4070"
MODEL_PATH = "/models/hf-nails-yolov8.pt"
# Pages origin plus local development; browsers from other sites are refused.
ORIGINS = ["https://anir2212.github.io", "http://localhost:8080", "http://127.0.0.1:8080"]
DAILY_LIMIT = int(os.environ.get("NAIL_DAILY_LIMIT", "200"))

image = (
    modal.Image.debian_slim(python_version="3.13")
    .apt_install("libgl1", "libglib2.0-0", "curl")
    .pip_install("torch==2.11.0", "numpy==2.4.3", "ultralytics==8.4.239", "pillow==12.1.1",
                 "opencv-python-headless==5.1.0.95", "fastapi[standard]")
    .run_commands(
        f"mkdir -p /models && curl -fL -o {MODEL_PATH} '{MODEL_URL}'",
        f"echo '{MODEL_SHA256}  {MODEL_PATH}' | sha256sum -c -",
    )
    .env({"YOLO_CONFIG_DIR": "/tmp/yolo-config"})
    .add_local_file("experiments/nail_masks/nail_snapshot.py", "/root/nail_snapshot.py")
)
app = modal.App("nailedit-nail-finder", image=image)
usage = modal.Dict.from_name("nailedit-usage", create_if_missing=True)


@app.cls(cpu=4, memory=4096, scaledown_window=15, max_containers=1, timeout=300)
@modal.concurrent(max_inputs=4)
class NailFinder:
    @modal.enter()
    def load(self):
        import threading

        import numpy as np
        import torch
        from nail_snapshot import SnapshotSegmenter
        from ultralytics import YOLO

        torch.set_num_threads(4)
        YOLO(MODEL_PATH, task="segment").predict(np.zeros((256, 256, 3), np.uint8), imgsz=1280, conf=0.25,
                                                  retina_masks=True, device="cpu", verbose=False)
        self.segmenter = SnapshotSegmenter(MODEL_PATH, "cpu")
        self.lock = threading.Lock()

    @modal.asgi_app()
    def web(self):
        import cv2
        import numpy as np
        from fastapi import FastAPI, Request
        from fastapi.middleware.cors import CORSMiddleware
        from fastapi.responses import JSONResponse
        from nail_snapshot import SNAPSHOT, snapshot, union_probability

        api = FastAPI()
        api.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_methods=["GET", "POST"], allow_headers=["*"])

        @api.get("/health")
        def health():
            return {"ok": True, "model": "mnemic/nails_seg_yolov8", "task": "segment", "device": "cpu",
                    "snapshot": self.segmenter.name}

        @api.post("/snapshot")
        async def snap(request: Request):
            body = await request.body()
            if not 0 < len(body) <= 40_000_000:
                return JSONResponse({"error": "Photo must be 1 byte to 40 MB"}, 400)
            photo = cv2.imdecode(np.frombuffer(body, dtype=np.uint8), cv2.IMREAD_COLOR)
            if photo is None or max(photo.shape[:2]) > 4096:
                return JSONResponse({"error": "Could not decode photo, or it is over 4096 pixels on one side"}, 400)
            day = time.strftime("%Y-%m-%d", time.gmtime())
            count = usage.get(day, 0)
            if count >= DAILY_LIMIT:
                return JSONResponse({"error": "The free nail finder has reached today's limit. Try again tomorrow."}, 429)
            usage[day] = count + 1
            start = time.perf_counter()
            with self.lock:
                nails = snapshot(self.segmenter, photo)
            prob = union_probability(nails, photo.shape[:2])
            alpha = np.clip((prob - SNAPSHOT["threshold"]) / 0.2 + 0.5, 0, 1)
            mask = np.full((*photo.shape[:2], 4), 255, np.uint8)
            mask[..., 3] = np.round(alpha * 255)
            data = cv2.imencode(".png", mask)[1].tobytes()
            return JSONResponse({
                "width": photo.shape[1], "height": photo.shape[0], "model": self.segmenter.name,
                "total_ms": round((time.perf_counter() - start) * 1000, 1),
                "nails": [{"box": [round(float(v), 1) for v in n.box], "score": round(n.score, 3)} for n in nails],
                "mask": "data:image/png;base64," + base64.b64encode(data).decode("ascii"),
            })

        return api


# --- Pinterest design links (port of src/lib/pinterest.ts) -------------------------------------
# Browsers cannot read Pinterest pages, so a small server does it. Small and cheap on purpose:
# it must not wake the nail model. It only ever contacts Pinterest's own hosts.
PIN_IMAGE = modal.Image.debian_slim(python_version="3.13").pip_install("fastapi[standard]", "httpx")
PIN_HEADERS = {"User-Agent": "NailTryOn/1.0", "Accept-Language": "en"}
PIN_MAX_BYTES = 25_000_000
PIN_DAILY_LIMIT = int(os.environ.get("PIN_DAILY_LIMIT", "300"))


@app.function(image=PIN_IMAGE, cpu=0.25, memory=256, scaledown_window=60, max_containers=1, timeout=120)
@modal.asgi_app()
def design_link():
    import re
    from urllib.parse import urljoin, urlparse

    import httpx
    from fastapi import FastAPI
    from fastapi.middleware.cors import CORSMiddleware
    from fastapi.responses import PlainTextResponse, Response

    class LinkError(Exception):
        pass

    host_ok = re.compile(r"^(?:(?:[a-z0-9-]+\.)?pinterest\.(?:[a-z]{2,3}|com?\.[a-z]{2})|pin\.it|i\.pinimg\.com)$")
    found_re = re.compile(r"(?<![a-z0-9.@-])(?:https?://)?(?:[a-z0-9-]+\.)*(?:pinterest\.[a-z.]+|pin\.it|pinimg\.com)/[^\s\"'<>]+", re.I)
    pin_re = re.compile(r"/pin/(?:[^/?#]*--)?(\d+)(?:[/?#]|$)")

    def find_link(pasted: str):
        m = found_re.search(pasted)
        if not m:
            return None
        raw = m.group(0)
        raw = raw if re.match(r"https?:", raw, re.I) else "https://" + raw
        u = urlparse(raw)
        if not host_ok.match(u.hostname or "") or u.port or u.username:
            return None
        return u._replace(scheme="https")

    def pin_id(u):
        m = pin_re.search(u.path)
        return m.group(1) if m else None

    def biggest(src: str):
        big = re.sub(r"^(https://i\.pinimg\.com)/[^/]+/", r"\1/originals/", src)
        return list(dict.fromkeys([big, src]))

    def get(client, url):
        # Never follow redirects automatically: each hop is checked against the allow-list.
        return client.get(url, headers=PIN_HEADERS, follow_redirects=False)

    def follow_short(client, u):
        for _ in range(6):
            i = pin_id(u)
            if i:
                return i
            if u.scheme != "https" or u.port or not re.match(r"^(?:pin\.it|(?:[a-z0-9-]+\.)?pinterest\.com)$", u.hostname or ""):
                return None
            r = get(client, u.geturl())
            nxt = r.headers.get("location")
            if not nxt:
                return None
            u = urlparse(urljoin(u.geturl(), nxt))
        return None

    def picture_of(pasted: str):
        link = find_link(pasted)
        if not link:
            raise LinkError("That is not a Pinterest link. Paste the link of one pin.")
        with httpx.Client(timeout=20) as client:
            if link.hostname == "i.pinimg.com":
                pictures = biggest(link.geturl())
            else:
                i = pin_id(link) or (follow_short(client, link) if link.hostname == "pin.it" else None)
                if not i:
                    raise LinkError("That link does not lead to a single pin. Open the pin and copy its link.")
                page = get(client, f"https://www.pinterest.com/pin/{i}/")
                if page.status_code != 200:
                    raise LinkError("Pinterest did not open that pin. Try again in a minute, or save the picture and upload it.")
                tag = re.search(r'<meta[^>]*property="og:image"[^>]*>', page.text)
                shown = re.search(r'content="(https://i\.pinimg\.com/[^"]+)"', tag.group(0)) if tag else None
                pictures = biggest(shown.group(1)) if shown else []
                if not pictures:
                    raise LinkError("No picture found. The pin may be private or removed.")
            for src in pictures:
                r = get(client, src)
                kind = r.headers.get("content-type", "")
                if r.status_code != 200 or not re.match(r"^image/(?:jpeg|png|webp|gif)", kind) or len(r.content) > PIN_MAX_BYTES:
                    continue
                return kind, r.content
        raise LinkError("Pinterest did not give that picture. Save it and upload it instead.")

    api = FastAPI()
    api.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_methods=["GET"], allow_headers=["*"])

    @api.get("/design-link")
    def design(url: str = ""):
        day = "pin-" + time.strftime("%Y-%m-%d", time.gmtime())
        count = usage.get(day, 0)
        if count >= PIN_DAILY_LIMIT:
            return PlainTextResponse("Pinterest downloads have reached today's limit. Try again tomorrow.", 429)
        usage[day] = count + 1
        try:
            kind, data = picture_of(url)
        except LinkError as e:
            return PlainTextResponse(str(e), 422)
        except Exception:
            return PlainTextResponse("Could not reach Pinterest. Check the internet connection and try again.", 502)
        return Response(data, media_type=kind, headers={"X-Content-Type-Options": "nosniff"})

    return api
