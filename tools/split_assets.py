"""큰 SPZ 파일을 90MB 조각으로 나눕니다.

GitHub는 파일 하나가 100MB를 넘으면 받지 않습니다. 그래서 조각으로 올리고,
브라우저(js/scene.js)가 조각을 받아 순서대로 다시 이어 붙입니다.
원본 파일은 바꾸지 않습니다. 실행: py tools/split_assets.py
"""
from pathlib import Path
import hashlib

PART_SIZE = 90 * 1024 * 1024          # 조각 하나의 크기 (90MB)
ASSETS = Path(__file__).resolve().parent.parent / "assets"

for source in sorted(ASSETS.glob("*.spz")):
    data = source.read_bytes()
    # 예전 조각을 지우고 새로 만듭니다
    for old in ASSETS.glob(source.name + ".part*"):
        old.unlink()
    count = 0
    for start in range(0, len(data), PART_SIZE):
        (ASSETS / f"{source.name}.part{count}").write_bytes(data[start:start + PART_SIZE])
        count += 1
    # 검증: 조각을 순서대로 이으면 원본과 지문(해시)이 같아야 합니다
    joined = b"".join((ASSETS / f"{source.name}.part{i}").read_bytes() for i in range(count))
    same = hashlib.sha256(joined).digest() == hashlib.sha256(data).digest()
    print(f"{source.name}: {len(data):,} bytes -> {count} parts, rejoined identical: {same}")
