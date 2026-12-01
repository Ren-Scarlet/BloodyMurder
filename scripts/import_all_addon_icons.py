"""从 dbdwiki 导入全部杀手配件图标 + 中文名清单。

运行（从项目根目录）：
    python scripts/import_all_addon_icons.py

产物：
    public/assets/dbd/addons-all/<官方文件名>.png   全部配件图标（保留官方文件名）
    docs/配件图标一览.md                             杀手 → 配件中文名 → 图标文件名 对照表

数据源：
    https://dbdwiki.com/data/dbd/loadout-icons.manifest.json   图标坐标
    https://dbdwiki.com/data/dbd/killer-addons.site.json       配件中文名 / 稀有度 / 所属杀手

说明：
    - 只读取网络数据、写图标和清单，不改游戏逻辑代码。
    - 与 scripts/import_dbd_assets.py 的 ADDON_ICONS（游戏已用的 12 件）互不冲突：
      那个脚本按游戏内 id 命名，本脚本按官方文件名命名，供图鉴/素材库使用。
"""

import json
import urllib.request
from collections import Counter
from pathlib import Path

from PIL import Image

BASE = "https://dbdwiki.com/data/dbd"
ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "public" / "assets" / "dbd" / "addons-all"
DOCS = ROOT / "docs" / "配件图标一览.md"
TEMP = ROOT / ".dbd-cache"

RARITY_LABEL = {
    "common": "普通",
    "uncommon": "精良",
    "rare": "稀有",
    "very-rare": "非常稀有",
    "visceral": "非凡",
}


def fetch_json(url: str):
    with urllib.request.urlopen(url, timeout=90) as r:
        return json.loads(r.read().decode("utf-8"))


def fetch_file(url: str, path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(url, timeout=180) as r, open(path, "wb") as f:
        f.write(r.read())


def crop_sprite(sheet: Image.Image, pos: dict) -> Image.Image:
    x, y = int(pos["x"]), int(pos["y"])
    w, h = int(pos["width"]), int(pos["height"])
    return sheet.crop((x, y, x + w, y + h))


def main():
    TEMP.mkdir(parents=True, exist_ok=True)
    OUTPUT.mkdir(parents=True, exist_ok=True)

    loadout = fetch_json(f"{BASE}/loadout-icons.manifest.json")
    addons = fetch_json(f"{BASE}/killer-addons.site.json")
    icons = loadout["icons"]

    sheet_path = TEMP / "killer-loadout@2x.webp"
    fetch_file("https://dbdwiki.com/assets/loadout/killer-loadout@2x.webp", sheet_path)
    sheet = Image.open(sheet_path).convert("RGBA")

    # 按杀手分组，保留官方文件名与中文名
    grouped = {}
    missing = []
    saved = 0
    for module in addons["modules"]:
        owner = module.get("owner", "未知")
        rows = []
        for addon in module.get("addons", []):
            key = addon.get("iconKey")
            filename = addon.get("iconFilename") or (key.split(":")[-1] if key else "")
            title = addon.get("title", "")
            rarity = addon.get("rarityKey", "")
            if not key or key not in icons or not filename:
                missing.append((owner, title, key))
                continue
            entry = icons[key]
            crop_sprite(sheet, entry["position_2x"]).save(OUTPUT / filename)
            saved += 1
            rows.append((title, RARITY_LABEL.get(rarity, rarity), filename))
        if rows:
            grouped[owner] = rows

    # 生成中文名对照文档
    lines = [
        "# 杀手配件图标一览",
        "",
        "> 从 dbdwiki 导入的全部杀手配件图标，文件名保留官方命名。",
        "> 图片位置：`public/assets/dbd/addons-all/<文件名>`",
        "",
    ]
    for owner in sorted(grouped):
        rows = grouped[owner]
        lines += [f"## {owner}", "", "| 配件名 | 稀有度 | 图标文件 |", "| --- | --- | --- |"]
        for title, rarity, filename in rows:
            lines.append(f"| {title} | {rarity} | `{filename}` |")
        lines.append("")

    total = sum(len(v) for v in grouped.values())
    file_count = len(list(OUTPUT.glob("*.png")))
    lines += [
        "---",
        "",
        f"共 {len(grouped)} 名杀手 / {total} 件配件条目 / {file_count} 个图标文件（部分配件共用同一图标）。",
        "",
        "说明：游戏内实际使用的 18 件配件图标在 `public/assets/dbd/addons/`，按游戏 id 命名，由 `import_dbd_assets.py` 导入；本目录是完整素材库。",
    ]
    if missing:
        lines += [
            "",
            "### 暂缺图标的配件",
            "",
            "dbdwiki 的图集坐标尚未收录以下配件的图标（新旧图集交替导致），待站点补齐后重跑脚本即可：",
            "",
        ]
        for owner, title, key in missing:
            lines.append(f"- {owner} · {title}（`{key}`）")
        lines.append("")
    DOCS.write_text("\n".join(lines), encoding="utf-8")

    print(f"\n导入完成：{saved} 个图标 → {OUTPUT}")
    print(f"清单：{DOCS}（{len(grouped)} 名杀手 / {total} 件）")
    if missing:
        print(f"\n[warn] {len(missing)} 件配件没有可用图标坐标：")
        for owner, title, key in missing[:30]:
            print(f"  {owner} · {title} · {key}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
