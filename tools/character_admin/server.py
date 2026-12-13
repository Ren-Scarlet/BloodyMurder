#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
ACG_Client 角色管理后台（本地作者工具，纯 Python 标准库，无需安装依赖）

作用：
  - 在浏览器里新增 / 编辑 / 删除角色，直接写入 data/characters_index.json
  - 上传 / 替换角色立绘，直接写入 assets/avatars/{角色id}.{扩展名}
  - 保留图片原始格式（PNG/JPG/WEBP/BMP），选人界面会自动探测扩展名
  - 每次改动前自动备份 JSON；删除的图片移入 backups/avatars，不直接销毁

启动：双击 start.bat，或执行 python server.py
访问：http://127.0.0.1:8765
"""

from __future__ import annotations

import json
import os
import re
import shutil
import sys
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

# ------------------------------------------------------------------ 路径配置

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parents[1]          # tools/character_admin -> ACG_Client
INDEX_PATH = PROJECT / "data" / "characters_index.json"
IPS_PATH = PROJECT / "data" / "ips.json"
AVATAR_DIR = PROJECT / "assets" / "avatars"
BACKUP_DIR = HERE / "backups"
AVATAR_BACKUP_DIR = BACKUP_DIR / "avatars"
MAX_IMAGE_BYTES = 20 * 1024 * 1024
EXTS = (".png", ".jpg", ".jpeg", ".webp", ".bmp")

HOST = "127.0.0.1"
PORT = 8765


# ------------------------------------------------------------------ 工具函数

def stamp() -> str:
    return datetime.now().strftime("%Y%m%d_%H%M%S")


def validate_paths() -> None:
    for p in (INDEX_PATH, IPS_PATH, AVATAR_DIR):
        if not p.exists():
            raise RuntimeError(f"游戏工程文件缺失：{p}")
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    AVATAR_BACKUP_DIR.mkdir(parents=True, exist_ok=True)


def safe_name(s: str) -> str:
    """角色 id / 文件名安全化：保留中日文与括号，去掉路径与非法字符。"""
    s = str(s).strip()
    s = re.sub(r'[\\/:*?"<>|\r\n\t]', "_", s)
    return s or "unnamed"


def load_json(path: Path, default):
    try:
        with path.open("r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, json.JSONDecodeError) as e:
        raise RuntimeError(f"读取失败 {path.name}: {e}") from e


def save_json(path: Path, data) -> None:
    """先备份原文件，再原子写入，避免中途断电写坏数据。"""
    if path.exists():
        shutil.copy2(path, BACKUP_DIR / f"{path.stem}_{stamp()}{path.suffix}")
    tmp = path.with_name(path.name + ".tmp")
    with tmp.open("w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")
    os.replace(tmp, path)


def load_index() -> list:
    data = load_json(INDEX_PATH, [])
    if not isinstance(data, list):
        raise RuntimeError("characters_index.json 根节点必须是数组")
    return data


def load_ips() -> list:
    data = load_json(IPS_PATH, [])
    return data if isinstance(data, list) else []


def find_avatar(cid: str) -> Path | None:
    """按固定顺序查找该角色的立绘，返回实际文件。"""
    base = safe_name(cid)
    for ext in EXTS:
        p = AVATAR_DIR / (base + ext)
        if p.is_file():
            return p
    return None


def normalize_index(data: list) -> list:
    """同步 has_avatar 字段，保证后台显示与选人界面一致。"""
    for c in data:
        if isinstance(c, dict):
            c["has_avatar"] = find_avatar(str(c.get("id", ""))) is not None
    return data


def public_state() -> dict:
    chars = normalize_index(load_index())
    return {
        "characters": chars,
        "ips": load_ips(),
        "project": str(PROJECT),
        "avatar_dir": str(AVATAR_DIR),
        "backup_dir": str(BACKUP_DIR),
        "count": len(chars),
        "avatar_count": sum(1 for c in chars if c.get("has_avatar")),
        "backups": len(list(BACKUP_DIR.glob("characters_index_*.json"))),
    }


def detect_ext(raw: bytes) -> str | None:
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if raw.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if len(raw) >= 12 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return ".webp"
    if raw.startswith(b"BM"):
        return ".bmp"
    return None


def archive_avatar(cid: str) -> None:
    """替换/删除立绘时，把旧文件移到备份目录而不是直接删除。"""
    base = safe_name(cid)
    for ext in EXTS:
        p = AVATAR_DIR / (base + ext)
        if p.is_file():
            shutil.move(str(p), str(AVATAR_BACKUP_DIR / f"{stamp()}_{p.name}"))


def add_ip_if_new(ip: str) -> None:
    ip = str(ip).strip()
    if not ip:
        return
    ips = load_ips()
    if ip not in ips:
        ips.append(ip)
        save_json(IPS_PATH, ips)


def make_char_id(num, name: str) -> str:
    """与现有数据一致的规则：编号 + 名称，例如 197 + 断魂小丑 = 197断魂小丑。"""
    try:
        n = int(num)
    except (TypeError, ValueError):
        raise ValueError("编号必须是数字")
    if n < 0:
        raise ValueError("编号不能为负数")
    name = str(name).strip()
    if not name:
        raise ValueError("角色名不能为空")
    return safe_name(f"{n}{name}")


# ------------------------------------------------------------------ HTTP 服务

class Handler(BaseHTTPRequestHandler):
    server_version = "ACGCharacterAdmin/1.0"

    def log_message(self, fmt, *args):
        print(f"[{self.log_date_time_string()}] {self.command} {self.path} -> {args[1] if len(args) > 1 else ''}")

    # ---------- 响应helper ----------
    def _send(self, code: int, body: bytes, ctype: str, extra: dict | None = None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if body:
            self.wfile.write(body)

    def _json(self, code: int, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self._send(code, body, "application/json; charset=utf-8")

    def _error(self, code: int, msg: str):
        self._json(code, {"ok": False, "msg": msg})

    def _read_json(self) -> dict:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise ValueError("请求长度无效")
        if length <= 0 or length > 1_000_000:
            raise ValueError("请求内容为空或过大")
        data = json.loads(self.rfile.read(length).decode("utf-8"))
        if not isinstance(data, dict):
            raise ValueError("请求内容必须是 JSON 对象")
        return data

    def _read_image(self) -> tuple[bytes, str]:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise ValueError("请求长度无效")
        if length <= 0 or length > MAX_IMAGE_BYTES:
            raise ValueError("图片为空或超过 20MB")
        raw = self.rfile.read(length)
        ext = detect_ext(raw)
        if ext is None:
            raise ValueError("不支持的图片格式，请使用 PNG / JPG / WEBP / BMP")
        return raw, ext

    # ---------- 路由 ----------
    def do_GET(self):
        path = unquote(urlparse(self.path).path)
        try:
            if path in ("/", "/index.html"):
                html = (HERE / "index.html").read_bytes()
                return self._send(200, html, "text/html; charset=utf-8")

            if path == "/api/state":
                return self._json(200, {"ok": True, **public_state()})

            if path.startswith("/api/avatar/"):
                cid = path[len("/api/avatar/"):]
                p = find_avatar(cid)
                if p is None:
                    return self._error(404, "该角色还没有立绘")
                ctype = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
                         ".webp": "image/webp", ".bmp": "image/bmp"}[p.suffix.lower()]
                return self._send(200, p.read_bytes(), ctype)

            return self._error(404, "接口不存在")
        except Exception as e:
            return self._error(500, str(e))

    def do_POST(self):
        path = unquote(urlparse(self.path).path)
        try:
            if path == "/api/characters":                     # 新增角色
                body = self._read_json()
                cid = make_char_id(body.get("num", 0), body.get("name", ""))
                chars = load_index()
                if any(str(c.get("id", "")) == cid for c in chars if isinstance(c, dict)):
                    return self._error(409, f"角色 id 已存在：{cid}")
                entry = {
                    "id": cid,
                    "num": int(body.get("num", 0)),
                    "name": str(body.get("name", "")).strip(),
                    "ip": str(body.get("ip", "其他/未分类")).strip() or "其他/未分类",
                    "has_avatar": False,
                }
                chars.append(entry)
                add_ip_if_new(entry["ip"])
                save_json(INDEX_PATH, normalize_index(chars))
                return self._json(200, {"ok": True, "msg": f"已新增角色 {cid}", "state": public_state()})

            parts = path.split("/")
            if len(parts) == 5 and parts[:2] == ["", "api"] and parts[2] == "character" and parts[4] == "avatar":
                cid = parts[3]                                # 上传立绘
                chars = load_index()
                if not any(str(c.get("id", "")) == cid for c in chars if isinstance(c, dict)):
                    return self._error(404, "角色不存在")
                raw, ext = self._read_image()
                archive_avatar(cid)
                dst = AVATAR_DIR / (safe_name(cid) + ext)
                tmp = dst.with_suffix(dst.suffix + ".tmp")
                tmp.write_bytes(raw)
                os.replace(tmp, dst)
                save_json(INDEX_PATH, normalize_index(chars))
                return self._json(200, {"ok": True, "msg": "立绘已上传", "state": public_state()})

            return self._error(404, "接口不存在")
        except ValueError as e:
            return self._error(400, str(e))
        except Exception as e:
            return self._error(500, str(e))

    def do_PUT(self):
        path = unquote(urlparse(self.path).path)
        prefix = "/api/character/"
        if not path.startswith(prefix):
            return self._error(404, "接口不存在")
        cid = path[len(prefix):]
        try:
            body = self._read_json()
            chars = load_index()
            idx = next((i for i, c in enumerate(chars)
                        if isinstance(c, dict) and str(c.get("id", "")) == cid), None)
            if idx is None:
                return self._error(404, "角色不存在")

            old = chars[idx]
            new_num = body.get("num", old.get("num", 0))
            new_name = body.get("name", old.get("name", ""))
            new_ip = body.get("ip", old.get("ip", ""))
            new_id = make_char_id(new_num, new_name)

            if new_id != cid and any(str(c.get("id", "")) == new_id for c in chars if isinstance(c, dict)):
                return self._error(409, f"改名为 {new_id} 会与已有角色冲突")

            if new_id != cid:
                old_file = find_avatar(cid)
                if old_file:
                    shutil.move(str(old_file), str(AVATAR_DIR / (safe_name(new_id) + old_file.suffix)))

            chars[idx] = {
                "id": new_id,
                "num": int(new_num),
                "name": str(new_name).strip(),
                "ip": str(new_ip).strip() or "其他/未分类",
                "has_avatar": False,
            }
            add_ip_if_new(chars[idx]["ip"])
            save_json(INDEX_PATH, normalize_index(chars))
            return self._json(200, {"ok": True, "msg": "角色已更新", "state": public_state()})
        except ValueError as e:
            return self._error(400, str(e))
        except Exception as e:
            return self._error(500, str(e))

    def do_DELETE(self):
        path = unquote(urlparse(self.path).path)
        prefix = "/api/character/"
        if not path.startswith(prefix):
            return self._error(404, "接口不存在")
        cid = path[len(prefix):]
        try:
            chars = load_index()
            new_chars = [c for c in chars if not (isinstance(c, dict) and str(c.get("id", "")) == cid)]
            if len(new_chars) == len(chars):
                return self._error(404, "角色不存在")
            archive_avatar(cid)
            save_json(INDEX_PATH, normalize_index(new_chars))
            return self._json(200, {"ok": True, "msg": f"已删除角色 {cid}（立绘已移入备份目录）",
                                    "state": public_state()})
        except Exception as e:
            return self._error(500, str(e))


def main() -> None:
    try:
        validate_paths()
    except RuntimeError as e:
        print(f"启动失败：{e}")
        sys.exit(1)
    print(f"工程目录：{PROJECT}")
    print(f"角色数据：{INDEX_PATH}")
    print(f"立绘目录：{AVATAR_DIR}")
    print(f"后台地址：http://{HOST}:{PORT}")
    print("按 Ctrl+C 停止服务")
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
