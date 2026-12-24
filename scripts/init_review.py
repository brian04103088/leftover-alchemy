"""Create a local grading account once. Never print credentials or pass them in argv."""
from pathlib import Path
import os
import secrets
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[1]


def initialize(folder: Path):
    folder.mkdir(mode=0o700, exist_ok=True)
    entry, note = folder / "entry.htpasswd", folder / "credentials.txt"
    if entry.exists() and note.exists():
        if not entry.stat().st_size or not note.stat().st_size:
            raise SystemExit("驗收帳密檔為空，請檢查 .review 資料夾。")
        return
    if entry.exists() or note.exists():
        raise SystemExit("驗收帳密檔不完整，請先備份並檢查 .review 資料夾。")
    if not shutil.which("htpasswd"):
        raise SystemExit("驗收版需要 Apache htpasswd 工具。一般版可省略 --review。")
    username, password = "review", secrets.token_urlsafe(18)
    result = subprocess.run(
        ["htpasswd", "-niB", "-C", "9", username],
        input=password + "\n", text=True, capture_output=True, check=True
    )
    hashed = result.stdout.strip()
    if not hashed.startswith(username + ":$2") or "\n" in hashed:
        raise SystemExit("無法建立驗收帳密，請檢查 htpasswd 版本。")
    with os.fdopen(os.open(note, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as f:
        f.write(username + "\n" + password + "\n")
    # Only this file is bind-mounted into Nginx. Its host directory is private.
    with entry.open("x") as f:
        f.write(hashed + "\n")
    entry.chmod(0o644)


if __name__ == "__main__":
    initialize(ROOT / ".review")
    print("驗收入口已設定。測試帳號與密碼只供交付使用，請在本機查看 .review/credentials.txt。")
