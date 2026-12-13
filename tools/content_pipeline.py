#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""角色与卡牌内容批处理工具（仅 Python 标准库）。

命令：
  python tools/content_pipeline.py validate
  python tools/content_pipeline.py template --id my_character --name 新角色 --out characters/my_character
  python tools/content_pipeline.py import package.json
  python tools/content_pipeline.py import package.json --overwrite

导入包格式见 docs/第三阶段内容生产.md。默认拒绝覆盖；写入前先完整校验，
所有目标文件先备份，再以临时文件原子替换。
"""
from __future__ import annotations

import argparse
import copy
import json
import os
import re
import shutil
import sys
from datetime import datetime
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
CHAR_DIR = ROOT / "characters"
DATA_DIR = ROOT / "data"
BACKUP_DIR = ROOT / "tools" / "content_editor" / "backups"
KNOWN_OPS = {
    "damage", "drain", "lose_hp", "heal", "revive", "modify_max_hp", "execute",
    "shield", "gain_energy", "gain_resource", "add_modifier", "apply_status",
    "remove_status", "draw", "discard", "set_aside_exclusive", "move", "choose",
    "ask", "modify", "cancel", "log", "script", "sequence",
}
VALID_TYPES = {"attack", "ability", "spell", "passive"}
VALID_IMPL = {"done", "data", "pipe", "mech", "ask", "tag"}
KNOWN_EVENTS = {
    "battle_start", "round_start", "round_end", "turn_start", "turn_end",
    "card_played", "card_resolved", "card_cancelled", "exclusive_card_played",
    "reaction_played", "before_reaction", "before_unit", "before_target",
    "before_attack", "before_death", "before_damage", "modify_damage",
    "after_damage", "hit", "hp_lost", "before_heal", "modify_heal",
    "after_heal", "shield_gained", "modifier_added", "resource_changed",
    "max_hp_changed", "charge_action", "before_status", "status_applied",
    "status_removed", "status_expired", "cards_discarded", "unit_moved",
    "unit_killed", "unit_revived", "omen_applied", "global_effect"
}


def read_json(path: Path, default: Any = None) -> Any:
    if not path.exists():
        return copy.deepcopy(default)
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ValueError(f"{path.relative_to(ROOT)}：JSON 读取失败：{exc}") from exc


def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S_%f")
    if path.exists():
        BACKUP_DIR.mkdir(parents=True, exist_ok=True)
        backup = BACKUP_DIR / f"{stamp}_{path.name}"
        shutil.copy2(path, backup)
    temp = path.with_name(path.name + ".tmp")
    temp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temp.replace(path)


def write_json_transaction(targets: dict[Path, Any]) -> None:
    """Stage every JSON file first; restore originals if any replacement fails."""
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S_%f")
    staged: dict[Path, Path] = {}
    backups: dict[Path, Path] = {}
    replaced: list[Path] = []
    try:
        for target, data in targets.items():
            target.parent.mkdir(parents=True, exist_ok=True)
            temp = target.with_name(target.name + f".{stamp}.tmp")
            temp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\\n", encoding="utf-8")
            staged[target] = temp

        existing = [target for target in targets if target.exists()]
        if existing:
            BACKUP_DIR.mkdir(parents=True, exist_ok=True)
            for target in existing:
                try:
                    relative = target.relative_to(ROOT).as_posix().replace("/", "__")
                except ValueError:
                    relative = target.name
                backup = BACKUP_DIR / f"{stamp}_{relative}"
                shutil.copy2(target, backup)
                backups[target] = backup

        for target, temp in staged.items():
            os.replace(temp, target)
            replaced.append(target)
    except Exception:
        for target in reversed(replaced):
            backup = backups.get(target)
            if backup is not None and backup.exists():
                shutil.copy2(backup, target)
            elif target.exists():
                target.unlink()
        raise
    finally:
        for temp in staged.values():
            if temp.exists():
                temp.unlink()


def safe_id(value: str) -> bool:
    return bool(value) and value not in {".", ".."} and not re.search(r'[\\\\/:*?"<>|\x00-\x1f]', value)


def validate_card(card_id: str, card: Any, keywords: dict, statuses: dict, errors: list[str], where: str) -> None:
    prefix = f"{where} 卡牌「{card_id}」"
    if not isinstance(card, dict):
        errors.append(f"{prefix} 必须是对象")
        return
    if str(card.get("id", card_id)) != card_id:
        errors.append(f"{prefix} 内部 id 与对象键不一致")
    if not str(card.get("name", "")).strip():
        errors.append(f"{prefix} 缺少名称")
    try:
        if int(card.get("cost", 0)) < 0:
            errors.append(f"{prefix} 费用不能为负数")
        if int(card.get("level", 1)) < 1:
            errors.append(f"{prefix} 等级必须大于等于 1")
    except (TypeError, ValueError):
        errors.append(f"{prefix} 费用和等级必须是整数")
    if str(card.get("type", "ability")) not in VALID_TYPES:
        errors.append(f"{prefix} 类型无效：{card.get('type')}")
    kws = card.get("keywords", [])
    if not isinstance(kws, list):
        errors.append(f"{prefix} 词条必须是数组")
    else:
        for kw in kws:
            if str(kw) not in keywords:
                errors.append(f"{prefix} 引用了未定义词条「{kw}」")
    ops = card.get("ops", card.get("effects", []))
    if not isinstance(ops, list):
        errors.append(f"{prefix} 效果必须是数组")
    else:
        validate_ops(card_id, ops, statuses, errors, where)
    reaction = card.get("reaction")
    if reaction is not None:
        if not isinstance(reaction, dict) or not reaction.get("on"):
            errors.append(f"{prefix} 响应配置必须是对象且填写触发时机")


def validate_ops(owner: str, ops: list, statuses: dict, errors: list[str], where: str) -> None:
    for index, op in enumerate(ops):
        loc = f"{where} 卡牌「{owner}」效果#{index + 1}"
        if not isinstance(op, dict) or not op.get("op"):
            errors.append(f"{loc} 必须是包含 op 的对象")
            continue
        kind = str(op["op"])
        if kind not in KNOWN_OPS:
            errors.append(f"{loc} 使用未知效果 op：{kind}")
        if kind == "apply_status" and str(op.get("status", "")) not in statuses:
            errors.append(f"{loc} 施加了未定义状态：{op.get('status')}")
        for child_key in ("do", "options", "steps"):
            children = op.get(child_key, [])
            if isinstance(children, list):
                validate_ops(owner, children, statuses, errors, where)
            elif child_key in op:
                errors.append(f"{loc} 的 {child_key} 必须是数组")



def validate_trait(trait_id: str, trait: Any, statuses: dict, errors: list[str], where: str) -> None:
    prefix = f"{where} 特质「{trait_id}」"
    if not isinstance(trait, dict):
        errors.append(f"{prefix} 必须是对象")
        return
    if not str(trait.get("name", "")).strip():
        errors.append(f"{prefix} 缺少名称")
    hooks = trait.get("hooks", [])
    if not isinstance(hooks, list):
        errors.append(f"{prefix} hooks 必须是数组")
        return
    for index, hook in enumerate(hooks):
        if not isinstance(hook, dict):
            errors.append(f"{prefix} hooks#{index + 1} 必须是对象")
            continue
        event = str(hook.get("on", ""))
        if event not in KNOWN_EVENTS:
            errors.append(f"{prefix} 挂载了未知事件：{event or '（空）'}")
        actions = hook.get("do", [])
        if not isinstance(actions, list):
            errors.append(f"{prefix} hooks#{index + 1} 的 do 必须是数组")
            continue
        validate_ops(trait_id, actions, statuses, errors, where)


def validate_keyword(keyword_id: str, keyword: Any, statuses: dict, errors: list[str], where: str) -> None:
    prefix = f"{where} 词条「{keyword_id}」"
    if not isinstance(keyword, dict):
        errors.append(f"{prefix} 必须是对象")
        return
    if not str(keyword.get("name", "")).strip():
        errors.append(f"{prefix} 缺少名称")
    impl = str(keyword.get("impl", ""))
    if impl not in VALID_IMPL:
        errors.append(f"{prefix} impl 状态无效：{impl or '（空）'}")
    hooks = keyword.get("hooks", [])
    if not isinstance(hooks, list):
        errors.append(f"{prefix} hooks 必须是数组")
        return
    for index, hook in enumerate(hooks):
        if not isinstance(hook, dict):
            errors.append(f"{prefix} hooks#{index + 1} 必须是对象")
            continue
        event = str(hook.get("on", ""))
        if event not in KNOWN_EVENTS:
            errors.append(f"{prefix} 挂载了未知事件：{event or '（空）'}")
        actions = hook.get("do", [])
        if not isinstance(actions, list):
            errors.append(f"{prefix} hooks#{index + 1} 的 do 必须是数组")
            continue
        validate_ops(keyword_id, actions, statuses, errors, where)


def validate_package(package: Any) -> list[str]:
    errors: list[str] = []
    if not isinstance(package, dict):
        return ["导入文件根节点必须是 JSON 对象"]
    if package.get("version", 1) not in (1,):
        errors.append("不支持的导入包版本")
    keywords = read_json(DATA_DIR / "keywords.json", {})
    statuses = read_json(DATA_DIR / "statuses.json", {})
    if not isinstance(keywords, dict):
        keywords = {}
    if not isinstance(statuses, dict):
        statuses = {}
    global_cards = package.get("cards", {})
    global_traits = package.get("traits", {})
    new_keywords = package.get("keywords", {})
    characters = package.get("characters", [])
    if not isinstance(global_cards, dict) or not isinstance(global_traits, dict) or not isinstance(new_keywords, dict) or not isinstance(characters, list):
        return errors + ["cards、traits、keywords 必须是对象，characters 必须是数组"]
    existing_keywords = read_json(DATA_DIR / "keywords.json", {})
    keywords.update(new_keywords)
    for kid, keyword in new_keywords.items():
        if not safe_id(str(kid)):
            errors.append(f"词条编号无效：{kid}")
        validate_keyword(str(kid), keyword, statuses, errors, "导入包")
    all_keyword_ids = set(existing_keywords) | set(new_keywords)
    for kid, keyword in new_keywords.items():
        for grant in keyword.get("grants", []) if isinstance(keyword, dict) else []:
            if isinstance(grant, dict) and str(grant.get("keyword", "")) not in all_keyword_ids:
                errors.append(f"词条「{kid}」赋予了未定义词条「{grant.get('keyword')}」")
    seen_chars: set[str] = set()
    seen_cards: set[str] = set()
    for cid, ch in global_cards.items():
        if not safe_id(str(cid)):
            errors.append(f"全局卡牌编号不安全：{cid}")
        if str(cid) in seen_cards:
            errors.append(f"重复卡牌编号：{cid}")
        seen_cards.add(str(cid))
        validate_card(str(cid), ch, keywords, statuses, errors, "全局")
    for tid, trait in global_traits.items():
        if not safe_id(str(tid)):
            errors.append(f"全局特质编号无效：{tid}")
        validate_trait(str(tid), trait, statuses, errors, "全局")
    for index, entry in enumerate(characters):
        where = f"角色包#{index + 1}"
        if not isinstance(entry, dict) or not isinstance(entry.get("character"), dict):
            errors.append(f"{where} 缺少 character 对象")
            continue
        ch = entry["character"]
        cid = str(ch.get("id", ""))
        if not safe_id(cid):
            errors.append(f"{where} 角色 id 为空或包含路径字符")
            continue
        if cid in seen_chars:
            errors.append(f"角色编号重复：{cid}")
        seen_chars.add(cid)
        if not str(ch.get("name", "")).strip():
            errors.append(f"角色「{cid}」缺少名称")
        for field in ("max_hp", "energy_max", "move", "level"):
            if field in ch:
                try:
                    if int(ch[field]) < (1 if field in ("max_hp", "level") else 0):
                        errors.append(f"角色「{cid}」字段 {field} 数值无效")
                except (TypeError, ValueError):
                    errors.append(f"角色「{cid}」字段 {field} 必须是数字")
        cards = entry.get("cards", {})
        traits = entry.get("traits", {})
        if not isinstance(cards, dict) or not isinstance(traits, dict):
            errors.append(f"角色「{cid}」的 cards / traits 必须是对象")
            continue
        for card_id, card in cards.items():
            if str(card_id) in seen_cards:
                errors.append(f"卡牌编号重复：{card_id}")
            seen_cards.add(str(card_id))
            validate_card(str(card_id), card, keywords, statuses, errors, cid)
        for trait_id, trait in traits.items():
            if not safe_id(str(trait_id)):
                errors.append(f"角色「{cid}」特质编号无效：{trait_id}")
            validate_trait(str(trait_id), trait, statuses, errors, cid)
        trait_ids = set(read_json(DATA_DIR / "traits.json", {}).keys()) | set(global_traits)
        trait_ids.update(str(x) for x in traits)
        for trait_id in ch.get("traits", []):
            if str(trait_id) not in trait_ids:
                errors.append(f"角色「{cid}」引用了不存在的特质「{trait_id}」")
        card_ids = set(read_json(DATA_DIR / "cards.json", {}).keys()) | set(global_cards)
        card_ids.update(str(x) for x in cards)
        for card_id in ch.get("exclusive_cards", []):
            if str(card_id) not in card_ids:
                errors.append(f"角色「{cid}」引用了不存在的专属卡「{card_id}」")
    return errors


def validate_project() -> list[str]:
    errors: list[str] = []
    keywords = read_json(DATA_DIR / "keywords.json", {})
    statuses = read_json(DATA_DIR / "statuses.json", {})
    global_cards = read_json(DATA_DIR / "cards.json", {})
    global_traits = read_json(DATA_DIR / "traits.json", {})
    chars_index = read_json(DATA_DIR / "characters_index.json", [])
    seen_card_ids = set(global_cards)
    seen_trait_ids = set(global_traits)
    seen_character_ids: set[str] = set()
    for cid, card in global_cards.items():
        validate_card(str(cid), card, keywords, statuses, errors, "全局")
    for tid, trait in global_traits.items():
        validate_trait(str(tid), trait, statuses, errors, "全局")
    for folder in CHAR_DIR.iterdir():
        if not folder.is_dir() or folder.name.startswith("."):
            continue
        ch_path = folder / "character.json"
        if not ch_path.exists():
            continue
        ch = read_json(ch_path, {})
        cid = str(ch.get("id", ""))
        if not safe_id(cid):
            errors.append(f"{folder.name}/character.json 的 id 无效")
            continue
        if cid in seen_character_ids:
            errors.append(f"角色目录存在重复角色 id：{cid}")
        seen_character_ids.add(cid)
        cards = read_json(folder / "cards.json", {})
        traits = read_json(folder / "traits.json", {})
        for card_id, card in cards.items():
            if str(card_id) in seen_card_ids:
                errors.append(f"卡牌编号重复（跨全局 / 角色目录）：{card_id}")
            seen_card_ids.add(str(card_id))
            validate_card(str(card_id), card, keywords, statuses, errors, folder.name)
        for trait_id, trait in traits.items():
            if str(trait_id) in seen_trait_ids:
                errors.append(f"特质编号重复（跨全局 / 角色目录）：{trait_id}")
            seen_trait_ids.add(str(trait_id))
            validate_trait(str(trait_id), trait, statuses, errors, folder.name)
        available_traits = set(global_traits) | set(traits)
        for tid in ch.get("traits", ch.get("passives", [])):
            if str(tid) not in available_traits:
                errors.append(f"角色「{cid}」引用了不存在的特质「{tid}」")
        available_cards = set(global_cards) | set(cards)
        for card_id in ch.get("exclusive_cards", []):
            if str(card_id) not in available_cards:
                errors.append(f"角色「{cid}」引用了不存在的专属卡「{card_id}」")
    if not isinstance(chars_index, list):
        errors.append("characters_index.json 根节点必须是数组")
    else:
        ids = [str(x.get("id", "")) for x in chars_index if isinstance(x, dict)]
        if len(ids) != len(set(ids)):
            errors.append("characters_index.json 存在重复角色编号")
    return errors


def make_template(cid: str, name: str, out: Path) -> None:
    if not safe_id(cid):
        raise ValueError("角色 id 不能为空，且不能包含路径字符")
    if out.exists() and any(out.iterdir()):
        raise FileExistsError(f"目标目录非空，拒绝覆盖：{out}")
    character = {
        "id": cid, "name": name, "portrait": "", "max_hp": 10, "level": 1,
        "energy_max": 4, "move": 3, "resources": {}, "traits": [],
        "exclusive_cards": [], "script": ""
    }
    targets: dict[Path, Any] = {
        out / "character.json": character,
        out / "cards.json": {},
        out / "traits.json": {},
    }
    if out.parent.resolve() == CHAR_DIR.resolve():
        index_path = DATA_DIR / "characters_index.json"
        index = read_json(index_path, [])
        if not isinstance(index, list):
            raise ValueError("characters_index.json 根节点必须是数组")
        if not any(isinstance(item, dict) and str(item.get("id", "")) == cid for item in index):
            nums = [int(item.get("num", 0)) for item in index if isinstance(item, dict)]
            next_num = max(nums, default=0) + 1
            index.append({
                "id": cid, "num": next_num, "name": name,
                "ip": "其他/未分类", "has_avatar": False
            })
        targets[index_path] = index
    write_json_transaction(targets)


def import_package(path: Path, overwrite: bool = False) -> None:
    package = read_json(path)
    errors = validate_package(package)
    if errors:
        raise ValueError("导入校验失败：\n- " + "\n- ".join(errors))
    targets: dict[Path, Any] = {}
    current_cards = read_json(DATA_DIR / "cards.json", {})
    current_traits = read_json(DATA_DIR / "traits.json", {})
    current_keywords = read_json(DATA_DIR / "keywords.json", {})
    local_card_owner: dict[str, str] = {}
    local_trait_owner: dict[str, str] = {}
    for existing_dir in CHAR_DIR.iterdir():
        if not existing_dir.is_dir() or existing_dir.name.startswith("."):
            continue
        for item_id in read_json(existing_dir / "cards.json", {}):
            local_card_owner[str(item_id)] = existing_dir.name
        for item_id in read_json(existing_dir / "traits.json", {}):
            local_trait_owner[str(item_id)] = existing_dir.name
    for cid, card in package.get("cards", {}).items():
        if cid in local_card_owner:
            raise FileExistsError(f"卡牌编号已被角色目录使用：{cid}（全局与角色专属卡必须唯一）")
        if cid in current_cards and not overwrite:
            raise FileExistsError(f"全局卡牌已存在：{cid}（如确需替换，添加 --overwrite）")
        current_cards[cid] = card
    if package.get("cards"):
        targets[DATA_DIR / "cards.json"] = current_cards
    for tid, trait in package.get("traits", {}).items():
        if tid in local_trait_owner:
            raise FileExistsError(f"特质编号已被角色目录使用：{tid}（全局与角色专属特质必须唯一）")
        if tid in current_traits and not overwrite:
            raise FileExistsError(f"全局特质已存在：{tid}（如确需替换，添加 --overwrite）")
        current_traits[tid] = trait
    if package.get("traits"):
        targets[DATA_DIR / "traits.json"] = current_traits
    for kid, keyword in package.get("keywords", {}).items():
        if kid in current_keywords and not overwrite:
            raise FileExistsError(f"词条已存在：{kid}（如确需替换，添加 --overwrite）")
        current_keywords[kid] = keyword
    if package.get("keywords"):
        targets[DATA_DIR / "keywords.json"] = current_keywords
    index = read_json(DATA_DIR / "characters_index.json", [])
    known_index = {str(x.get("id")) for x in index if isinstance(x, dict)}
    for entry in package.get("characters", []):
        ch = copy.deepcopy(entry["character"])
        cid = str(ch["id"])
        folder = CHAR_DIR / cid
        if folder.exists() and not overwrite:
            raise FileExistsError(f"角色目录已存在：{cid}（如确需替换，添加 --overwrite）")
        old_cards = read_json(folder / "cards.json", {}) if folder.exists() else {}
        old_traits = read_json(folder / "traits.json", {}) if folder.exists() else {}
        new_cards = copy.deepcopy(old_cards)
        new_traits = copy.deepcopy(old_traits)
        for card_id, card in entry.get("cards", {}).items():
            if card_id in current_cards:
                raise FileExistsError(f"卡牌编号已被全局卡牌使用：{card_id}")
            owner = local_card_owner.get(str(card_id))
            if owner is not None and owner != cid:
                raise FileExistsError(f"卡牌编号已被角色「{owner}」使用：{card_id}")
            if card_id in old_cards and not overwrite:
                raise FileExistsError(f"角色「{cid}」的专属卡已存在：{card_id}（如确需替换，添加 --overwrite）")
            new_cards[card_id] = card
            local_card_owner[str(card_id)] = cid
        for trait_id, trait in entry.get("traits", {}).items():
            if trait_id in current_traits:
                raise FileExistsError(f"特质编号已被全局特质使用：{trait_id}")
            owner = local_trait_owner.get(str(trait_id))
            if owner is not None and owner != cid:
                raise FileExistsError(f"特质编号已被角色「{owner}」使用：{trait_id}")
            if trait_id in old_traits and not overwrite:
                raise FileExistsError(f"角色「{cid}」的特质已存在：{trait_id}（如确需替换，添加 --overwrite）")
            new_traits[trait_id] = trait
            local_trait_owner[str(trait_id)] = cid
        targets[folder / "character.json"] = ch
        targets[folder / "cards.json"] = new_cards
        targets[folder / "traits.json"] = new_traits
        if cid not in known_index:
            index.append({
                "id": cid, "num": int(ch.get("num", 0)), "name": str(ch.get("name", cid)),
                "ip": str(ch.get("ip", "其他/未分类")), "has_avatar": False
            })
            known_index.add(cid)
    if package.get("characters"):
        targets[DATA_DIR / "characters_index.json"] = index
    # 所有目标先暂存并备份，再统一替换；任一替换失败则回滚已替换文件。
    write_json_transaction(targets)
    print(f"导入完成：{len(package.get('characters', []))} 个角色，"
          f"{sum(len(x.get('cards', {})) for x in package.get('characters', [])) + len(package.get('cards', {}))} 张卡，"
          f"{sum(len(x.get('traits', {})) for x in package.get('characters', [])) + len(package.get('traits', {}))} 个特质，"
          f"{len(package.get('keywords', {}))} 个词条")


def main() -> int:
    parser = argparse.ArgumentParser(description="BloodyMurder 角色与卡牌内容生产工具")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("validate", help="检查仓库现有角色、卡牌、词条和引用")
    tmpl = sub.add_parser("template", help="生成一个空白角色模板")
    tmpl.add_argument("--id", required=True)
    tmpl.add_argument("--name", required=True)
    tmpl.add_argument("--out", default="")
    imp = sub.add_parser("import", help="批量导入 JSON 内容包")
    imp.add_argument("package")
    imp.add_argument("--overwrite", action="store_true", help="允许覆盖同编号内容")
    args = parser.parse_args()
    try:
        if args.command == "validate":
            errors = validate_project()
            if errors:
                print(f"内容校验失败：{len(errors)} 项")
                for item in errors:
                    print(" [错误]", item)
                return 1
            print("内容校验通过：未发现结构错误、缺失引用或重复角色编号。")
        elif args.command == "template":
            out = Path(args.out) if args.out else CHAR_DIR / args.id
            if not out.is_absolute():
                out = ROOT / out
            make_template(args.id, args.name, out)
            print(f"角色模板已生成：{out}")
        elif args.command == "import":
            import_package(Path(args.package), args.overwrite)
        return 0
    except Exception as exc:
        print(f"[失败] {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
