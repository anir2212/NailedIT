"""Download only the manifest-selected PALM research images outside the repo."""

from __future__ import annotations

import argparse
import hashlib
import json
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path


def fetch(item: dict, root: Path, revision: str) -> dict:
    target = root / item["local_image"]
    if not target.exists():
        url = "https://huggingface.co/datasets/Voxel51/PALM/resolve/" + revision + "/" + item["source_path"]
        request = urllib.request.Request(url, headers={"User-Agent": "nail-mask-research/1.0"})
        with urllib.request.urlopen(request, timeout=90) as response:
            data = response.read()
        if not data.startswith(b"\xff\xd8"):
            raise ValueError(f"Response was not JPEG for {item['local_image']}")
        temporary = target.with_suffix(".part")
        temporary.write_bytes(data)
        temporary.replace(target)
    return {"local_image": item["local_image"], "sha256": hashlib.sha256(target.read_bytes()).hexdigest()}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", type=Path, default=Path(__file__).with_name("recovery_palm_manifest.json"))
    parser.add_argument("--out", type=Path, required=True, help="Temporary directory outside the repository")
    args = parser.parse_args()
    if args.out.resolve().is_relative_to(Path(__file__).resolve().parents[2]):
        raise ValueError("PALM images must stay outside the repository")
    args.out.mkdir(parents=True, exist_ok=True)
    manifest = json.loads(args.manifest.read_text())
    items = manifest["images"]
    revision = manifest["source_revision"]
    hashes = []
    with ThreadPoolExecutor(max_workers=4) as pool:
        for future in as_completed([pool.submit(fetch, item, args.out, revision) for item in items]):
            hashes.append(future.result())
    (args.out / "sha256.json").write_text(json.dumps(sorted(hashes, key=lambda x: x["local_image"]), indent=2) + "\n")
    print(f"Downloaded and hashed {len(hashes)} images to {args.out}")


if __name__ == "__main__":
    main()
