"""Download a checksum-pinned Qwen model for the optional local recipe planners."""
import hashlib
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

BASE = "https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/9217f5db79a29953eb74d5343926648285ec7e67/"
NAME = "qwen2.5-0.5b-instruct-q4_k_m.gguf"
DIGEST = "74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db"
TARGET = Path(__file__).resolve().parents[1] / "backend" / "models" / NAME


def verify(path):
    check = hashlib.sha256()
    with path.open("rb") as f:
        for data in iter(lambda: f.read(1024 * 1024), b""):
            check.update(data)
    return check.hexdigest() == DIGEST


def install():
    TARGET.parent.mkdir(exist_ok=True)
    if TARGET.exists() and verify(TARGET):
        return
    print("正在安裝本機配餐模型 Qwen2.5 0.5B（約 491 MB）…", flush=True)
    with NamedTemporaryFile(dir=TARGET.parent, delete=False) as tmp:
        staging = Path(tmp.name)
        try:
            with urlopen(BASE + NAME, timeout=150) as response:
                for chunk in iter(lambda: response.read(1024 * 1024), b""):
                    tmp.write(chunk)
                    if tmp.tell() > 491400032:
                        raise ValueError("模型大小異常")
            tmp.close()
            if not verify(staging):
                raise ValueError("模型校驗失敗")
            staging.chmod(0o644)
            os.replace(staging, TARGET)
        finally:
            staging.unlink(missing_ok=True)


if __name__ == "__main__":
    install()
    print("配餐模型校驗通過")
