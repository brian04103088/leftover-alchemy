"""Verify the published shop list in place, without altering production data.

Usage: python scripts/audit_stores.py shops.csv addr.csv atm.csv [--write]
The optional write flag only publishes provenance after checking every point.
"""
import argparse
import csv
import hashlib
import json
from pathlib import Path

from refresh_stores import AREA, OUTPUT, build, distance, normalized

PROOF = OUTPUT.with_name("storeAudit.json")
OFFICIAL_LIST = "https://nevent.family.com.tw/0503_Ichiban/"
# Independently checked on the brand's published list. No claim of a live feed.
MANUAL = {("gcis-83360135", "全家 淡水北淡店", "新北市淡水區北新路182巷34號")}


def fingerprint(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def normalize_shop(text):
    return (normalized(text).replace("統一", "7-ELEVEN")
            .replace("便利商店", "").replace("門市", "").removesuffix("店")
            .replace("之", "-").replace("-", ""))


def signs(path):
    result = set()
    # The original open data is CP950. Ignore invalid bytes only outside the
    # fields being compared. A damaged address or name cannot verify a match.
    with path.open(encoding="cp950", errors="replace", newline="") as file:
        for row in csv.DictReader(file):
            if row["所屬縣市"] + row["鄉鎮縣市別"] != AREA:
                continue
            name, street = row["裝設地點"], row["地址"]
            if "�" not in name + street:
                result.add((normalize_shop(name), AREA + normalized(street)))
    return result


def audit(registry, addresses, atm):
    rows = build(registry, addresses)
    if rows != json.loads(OUTPUT.read_text(encoding="utf-8")):
        raise ValueError("重建點位與網站門市不同，請人工比對差異後再更新。")
    if len({s["store"] for s in rows}) != len(rows):
        raise ValueError("偵測到重複店名，無法建立地圖篩選。")
    verified = signs(atm)
    evidence = {}
    for row in rows:
        name, address, key = row["store"], row["address"], row["id"]
        if (normalize_shop(name), address) in verified:
            kind = "atm"
        elif (key, name, address) in MANUAL:
            kind = "family"
        else:
            raise ValueError(f"店名核對未通過，請比對該分店的官方資料：{key}")
        print(key, name, address, f'{distance(row["lat"], row["lng"]):.1f} m', kind)
        evidence[key] = kind
    return {
        "files": {key: fingerprint(path) for key, path in [
            ("registry", registry), ("addresses", addresses), ("atm", atm), ("bundled", OUTPUT)
        ]},
        "sources": {
            "registry": "https://data.gov.tw/dataset/32086",
            "addresses": "https://data.gov.tw/dataset/168887",
            "atm": "https://data.gov.tw/dataset/175482",
            "family": OFFICIAL_LIST,
        },
        "signs": evidence,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("registry", "addresses", "atm"):
        parser.add_argument(key, type=Path)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    receipt = audit(args.registry, args.addresses, args.atm)
    if args.write:
        PROOF.write_text(json.dumps(receipt, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    elif receipt != json.loads(PROOF.read_text(encoding="utf-8")):
        raise SystemExit("來源的版本或核對結果改變，請人工比對。")
    print(f"PASS {len(receipt['signs'])} registered addresses. Stock and opening hours excluded.")
