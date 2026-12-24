"""Cross-check a curated set of registered branches against New Taipei address points.

Run manually after downloading the two open-data CSV files linked in docs/sources.md.
No network, location, stock or user observations are required during this command.
"""
import argparse
import csv
import json
from math import asin, cos, radians, sin, sqrt
from pathlib import Path
import re
import unicodedata

from pyproj import Transformer


CENTER = (25.1755, 121.45)
AREA = "新北市淡水區"
OUTPUT = Path(__file__).resolve().parents[1] / "frontend/src/campusStores.json"
# Branch tax IDs, short retail names and front addresses, verified separately.
# The registered company name is often just a number, not the shop sign.
FAMILY = "23060248"
SEVEN = "22555003"
BRANDS = {FAMILY: "全家", SEVEN: "7-ELEVEN"}
CANDIDATES = {
    "90542907": (FAMILY, "淡水五虎崗店", "水源街二段86號"),
    "28428595": (FAMILY, "淡水學城店", "北新路182巷21弄1之1號"),
    "53676729": (FAMILY, "淡水富山店", "水源街二段177巷67號"),
    "28991663": (FAMILY, "淡水鄧公店", "鄧公路32巷1號"),
    "27250682": (FAMILY, "淡水水源店", "水源街一段124號"),
    "83360135": (FAMILY, "淡水北淡店", "北新路182巷34號"),
    "80358058": (SEVEN, "鑫鑫門市", "水源街二段76號"),
    "89392578": (SEVEN, "淡欣門市", "水源街二段104號"),
    "28983740": (SEVEN, "巧立門市", "北新路184巷57號"),
    "84703882": (SEVEN, "淡大門市", "北新路182巷5弄39號"),
    "89128917": (SEVEN, "源豐門市", "水源街一段118號"),
    "80338737": (SEVEN, "水鑫門市", "大忠街83號"),
    "24817910": (SEVEN, "君品門市", "北新路141巷56號"),
}


def normalized(address):
    text = unicodedata.normalize("NFKC", address).replace(" ", "")
    text = re.sub(r"^(水碓|鄧公|學府|北新)里", "", text)
    return text.replace("1段", "一段").replace("2段", "二段").replace("-", "之")


def distance(lat, lng):
    lat0, lng0 = CENTER
    d = sin(radians(lat - lat0) / 2)**2
    d += cos(radians(lat)) * cos(radians(lat0)) * sin(radians(lng - lng0) / 2)**2
    return 12_742_000 * asin(sqrt(d))


def active_branches(path):
    result = {}
    with path.open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            key = row["分公司統一編號"]
            if key not in CANDIDATES or row["分公司狀態"] != "01":
                continue
            company, name, address = CANDIDATES[key]
            if company != row["公司統一編號"] or not row["分公司地址"].startswith(AREA):
                continue
            site = normalized(row["分公司地址"][len(AREA):])
            # Only the first listed street number is used for a multi-door site.
            if not re.match(re.escape(address[:-1]) + r"[號、]", site):
                continue
            if address in result:
                raise ValueError(f"請重新核對重複登記的門牌 {address}")
            result[address] = (key, BRANDS[company] + " " + name)
    return result


def build(registry, addresses):
    branches = active_branches(registry)
    points = {}
    transform = Transformer.from_crs(3826, 4326, always_xy=True)
    with addresses.open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            if row["areacode"] != "65000100":
                continue
            street = normalized("".join(row[k] for k in ("street、road、section", "area", "lane", "alley", "number")))
            if street not in branches:
                continue
            lng, lat = transform.transform(float(row["x_3826"]), float(row["y_3826"]), errcheck=True)
            points.setdefault(street, set()).add((round(lat, 7), round(lng, 7)))
    stores = []
    for street, coords in points.items():
        if len(coords) != 1:
            raise ValueError(f"請重新核對多個座標的門牌 {street}")
        lat, lng = next(iter(coords))
        if distance(lat, lng) <= 500:
            key, name = branches[street]
            stores.append(dict(id="gcis-" + key, store=name, lat=lat, lng=lng, address=AREA + street))
    if not stores:
        raise ValueError("沒有取得已核對的門市。請確認兩個資料集的版本與格式。")
    return sorted(stores, key=lambda r: (distance(r["lat"], r["lng"]), r["id"]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("registry", type=Path)
    parser.add_argument("addresses", type=Path)
    parser.add_argument("--write", action="store_true", help="replace the bundled location list after review")
    args = parser.parse_args()
    data = build(args.registry, args.addresses)
    content = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    print(content, end="")
    if args.write:
        OUTPUT.write_text(content, encoding="utf-8")
