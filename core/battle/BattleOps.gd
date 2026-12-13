extends RefCounted
class_name BattleOps
#
# 原子效果库：所有卡牌 / 特质 / 状态最终都落到这些 op 上。
#
# 加新机制的原则：
# 1. 能用现有 op 组合出来的，不要加 op（写在数据里）。
# 2. 只有「必须接触规则内核」的才加 op，并同时补 tests/BattleSmoke.gd。
# 3. 每个 op 必须走 kernel.emit，让状态/脚本有机会响应，否则会变成隐形规则。

static func exec(kernel, op: Dictionary, ctx: Dictionary) -> void:
	if op.is_empty():
		return
	if op.has("when") and not kernel.check(op["when"], ctx):
		return
	var kind := str(op.get("op", ""))
	match kind:
		"damage":
			_damage(kernel, op, ctx)
		"heal":
			_heal(kernel, op, ctx)
		"shield":
			_shield(kernel, op, ctx)
		"gain_energy":
			_gain_energy(kernel, op, ctx)
		"gain_resource":
			_gain_resource(kernel, op, ctx)
		"add_modifier":
			_add_modifier(kernel, op, ctx)
		"apply_status":
			_apply_status(kernel, op, ctx)
		"remove_status":
			_remove_status(kernel, op, ctx)
		"draw":
			_draw(kernel, op, ctx)
		"discard":
			_discard(kernel, op, ctx)
		"set_aside_exclusive":
			_set_aside_exclusive(kernel, op, ctx)
		"move":
			_move(kernel, op, ctx)
		"choose":
			_choose(kernel, op, ctx)
		"ask":
			_ask(kernel, op, ctx)
		"modify":
			_modify(op, ctx)
		"cancel":
			ctx["cancelled"] = true
			ctx["cancel_reason"] = str(op.get("reason", ""))
		"log":
			kernel.state.log({"type": "EFFECT", "text": str(op.get("text", ""))})
		"script":
			_run_script(kernel, op, ctx)
		"sequence":
			for sub in op.get("steps", []):
				if sub is Dictionary:
					exec(kernel, sub, ctx)
		"custom":
			kernel.warn("未实现的效果: " + str(op.get("type", "")))
		_:
			kernel.warn("未知效果 op: " + kind)

# ---------------------------------------------------------------- 目标辅助

static func _ids(kernel, op: Dictionary, ctx: Dictionary, fallback: String) -> Array:
	var sel = op.get("target", fallback)
	return kernel.resolve_targets(sel, ctx)

static func _source(kernel, op: Dictionary, ctx: Dictionary) -> String:
	var s := str(op.get("source", "source"))
	var pid := str(ctx.get("source_id", ""))
	if s == "self":
		pid = str(ctx.get("owner_id", ctx.get("source_id", "")))
	elif s != "source":
		pid = s
	if pid == "" or not kernel.state.players.has(pid):
		return str(ctx.get("source_id", ""))
	return pid

# ---------------------------------------------------------------- 伤害 / 治疗

static func _damage(kernel, op: Dictionary, ctx: Dictionary) -> void:
	var src := _source(kernel, op, ctx)
	for tid in _ids(kernel, op, ctx, "selected"):
		deal_damage(kernel, src, str(tid), int(op.get("amount", 0)), op)
		if not kernel.is_running():
			return

static func deal_damage(kernel, source_id: String, target_id: String, amount: int, opts: Dictionary = {}) -> int:
	var state = kernel.state
	if state == null or not state.players.has(target_id) or not state.is_alive(target_id):
		return 0
	if amount <= 0:
		return 0
	var ectx := {
		"event": "before_damage",
		"source_id": source_id,
		"owner_id": source_id,
		"target_id": target_id,
		"amount": amount,
		"damage_type": str(opts.get("damage_type", "normal")),
		"ignore_shield": bool(opts.get("ignore_shield", false)),
		"card": kernel.current_card(),
		"state": state
	}
	kernel.emit_event("before_damage", ectx)
	if bool(ectx.get("cancelled", false)):
		state.log({"type": "DAMAGE_BLOCKED", "player": source_id, "target": target_id, "reason": str(ectx.get("cancel_reason", ""))})
		return 0
	var amt := maxi(0, int(ectx.get("amount", amount)))
	amt = _apply_modifiers(state, source_id, "damage_dealt", amt)
	amt = _apply_modifiers(state, target_id, "damage_taken", amt)
	ectx["amount"] = amt
	kernel.emit_event("modify_damage", ectx)
	if bool(ectx.get("cancelled", false)):
		return 0
	amt = maxi(0, int(ectx.get("amount", amt)))
	var absorbed := 0
	if not bool(ectx.get("ignore_shield", false)):
		var shield := maxi(0, int(state.players[target_id].get("shield", 0)))
		if shield > 0 and amt > 0:
			absorbed = mini(shield, amt)
			state.players[target_id]["shield"] = shield - absorbed
			amt -= absorbed
	var dealt := amt
	if dealt > 0:
		state.players[target_id]["hp"] = int(state.players[target_id].get("hp", 0)) - dealt
	ectx["dealt"] = dealt
	ectx["absorbed"] = absorbed
	ectx["event"] = "after_damage"
	kernel.emit_event("after_damage", ectx)
	state.log({
		"type": "DAMAGE",
		"player": source_id,
		"target": target_id,
		"amount": dealt,
		"absorbed": absorbed
	})
	kernel.check_death(target_id, source_id)
	return dealt

static func _heal(kernel, op: Dictionary, ctx: Dictionary) -> void:
	var src := _source(kernel, op, ctx)
	for tid in _ids(kernel, op, ctx, "self"):
		heal(kernel, src, str(tid), int(op.get("amount", 0)))

static func heal(kernel, source_id: String, target_id: String, amount: int) -> int:
	var state = kernel.state
	if state == null or not state.players.has(target_id) or not state.is_alive(target_id):
		return 0
	if amount <= 0:
		return 0
	var ectx := {
		"source_id": source_id,
		"owner_id": source_id,
		"target_id": target_id,
		"amount": amount,
		"state": state
	}
	kernel.emit_event("before_heal", ectx)
	if bool(ectx.get("cancelled", false)):
		return 0
	var amt := maxi(0, int(ectx.get("amount", amount)))
	amt = _apply_modifiers(state, source_id, "heal_done", amt)
	ectx["amount"] = amt
	kernel.emit_event("modify_heal", ectx)
	amt = maxi(0, int(ectx.get("amount", amt)))
	var u: Dictionary = state.players[target_id]
	var before := int(u.get("hp", 0))
	u["hp"] = mini(int(u.get("max_hp", before)), before + amt)
	var healed := int(u["hp"]) - before
	ectx["healed"] = healed
	ectx["event"] = "after_heal"
	kernel.emit_event("after_heal", ectx)
	state.log({"type": "HEAL", "player": source_id, "target": target_id, "amount": healed})
	return healed

# ---------------------------------------------------------------- 资源 / 数值

static func _shield(kernel, op: Dictionary, ctx: Dictionary) -> void:
	var src := _source(kernel, op, ctx)
	for tid in _ids(kernel, op, ctx, "self"):
		if not kernel.state.players.has(str(tid)):
			continue
		var u: Dictionary = kernel.state.players[str(tid)]
		var amt := int(op.get("amount", 0))
		u["shield"] = maxi(0, int(u.get("shield", 0)) + amt)
		kernel.state.log({"type": "SHIELD", "player": src, "target": str(tid), "amount": amt})
		kernel.emit_event("shield_gained", {"source_id": src, "owner_id": str(tid), "target_id": str(tid), "amount": amt, "state": kernel.state})

static func _gain_energy(kernel, op: Dictionary, ctx: Dictionary) -> void:
	for tid in _ids(kernel, op, ctx, "self"):
		grant_energy(kernel, str(tid), int(op.get("amount", 0)), bool(op.get("uncapped", false)))

static func grant_energy(kernel, pid: String, amount: int, uncapped: bool = false) -> void:
	var u: Dictionary = kernel.state.players.get(pid, {})
	if u.is_empty():
		return
	var cur := int(u.get("energy", 0)) + amount
	if not uncapped:
		cur = mini(cur, int(u.get("max_energy", cur)))
	u["energy"] = maxi(0, cur)
	kernel.state.log({"type": "ENERGY", "player": pid, "amount": amount})

static func _gain_resource(kernel, op: Dictionary, ctx: Dictionary) -> void:
	var res := str(op.get("resource", ""))
	var amount := int(op.get("amount", 0))
	if res == "":
		return
	for tid in _ids(kernel, op, ctx, "self"):
		var u: Dictionary = kernel.state.players.get(str(tid), {})
		if u.is_empty():
			continue
		var res_map: Dictionary = u.get("resources", {})
		res_map[res] = int(res_map.get(res, 0)) + amount
		u["resources"] = res_map
		kernel.state.log({"type": "RESOURCE", "player": str(tid), "resource": res, "amount": amount})
		kernel.emit_event("resource_changed", {"source_id": str(ctx.get("source_id", "")), "owner_id": str(tid), "target_id": str(tid), "resource": res, "delta": amount, "state": kernel.state})

static func _add_modifier(kernel, op: Dictionary, ctx: Dictionary) -> void:
	for tid in _ids(kernel, op, ctx, "self"):
		add_modifier(
			kernel,
			str(tid),
			str(op.get("stat", "")),
			str(op.get("mode", "add")),
			op.get("value", op.get("amount", 0)),
			int(op.get("duration_turns", 1)),
			str(ctx.get("source_id", ""))
		)

static func add_modifier(kernel, pid: String, stat: String, mode: String, value, duration_turns: int, source_id: String) -> void:
	var u: Dictionary = kernel.state.players.get(pid, {})
	if u.is_empty() or stat == "":
		return
	(u["modifiers"] as Array).append({
		"stat": stat,
		"mode": mode,
		"value": value,
		"duration_turns": duration_turns,
		"source": source_id
	})
	kernel.state.log({"type": "MODIFIER", "player": pid, "stat": stat, "value": value, "mode": mode})
	kernel.emit_event("modifier_added", {"source_id": source_id, "owner_id": pid, "target_id": pid, "stat": stat, "value": value, "mode": mode, "state": kernel.state})

# ---------------------------------------------------------------- 状态

static func _apply_status(kernel, op: Dictionary, ctx: Dictionary) -> void:
	var sid := str(op.get("status", ""))
	var stacks := int(op.get("stacks", 1))
	var duration := int(op.get("duration_turns", 1))
	for tid in _ids(kernel, op, ctx, "self"):
		apply_status(kernel, str(tid), sid, stacks, duration, str(ctx.get("source_id", "")))

static func apply_status(kernel, pid: String, status_id: String, stacks: int, duration_turns: int, source_id: String) -> bool:
	var state = kernel.state
	if status_id == "" or not state.players.has(pid):
		return false
	var def: Dictionary = kernel.content.get_status(status_id)
	if def.is_empty():
		kernel.warn("未定义状态: " + status_id)
		return false
	var ectx := {
		"source_id": source_id,
		"owner_id": pid,
		"target_id": pid,
		"status": status_id,
		"stacks": stacks,
		"duration_turns": duration_turns,
		"state": state
	}
	kernel.emit_event("before_status", ectx)
	if bool(ectx.get("cancelled", false)):
		return false
	var u: Dictionary = state.players[pid]
	var all: Dictionary = u.get("statuses", {})
	var existing: Dictionary = all.get(status_id, {})
	if existing.is_empty():
		all[status_id] = {"stacks": maxi(0, stacks), "duration": duration_turns, "source": source_id}
	else:
		var mode := str(def.get("stack_mode", "refresh"))
		if mode == "add":
			existing["stacks"] = mini(int(existing.get("stacks", 1)) + stacks, int(def.get("max_stacks", 99)))
		elif mode == "replace":
			existing["stacks"] = stacks
		existing["duration"] = maxi(int(existing.get("duration", 0)), duration_turns) if mode != "replace" else duration_turns
		all[status_id] = existing
	u["statuses"] = all
	state.log({"type": "STATUS", "player": pid, "status": status_id, "stacks": stacks, "duration": duration_turns})
	kernel.emit_event("status_applied", ectx)
	return true

static func _remove_status(kernel, op: Dictionary, ctx: Dictionary) -> void:
	var sid := str(op.get("status", ""))
	for tid in _ids(kernel, op, ctx, "self"):
		remove_status(kernel, str(tid), sid)

static func remove_status(kernel, pid: String, status_id: String) -> void:
	var u: Dictionary = kernel.state.players.get(pid, {})
	if u.is_empty():
		return
	var all: Dictionary = u.get("statuses", {})
	if not all.has(status_id):
		return
	all.erase(status_id)
	u["statuses"] = all
	kernel.state.log({"type": "STATUS_END", "player": pid, "status": status_id})
	kernel.emit_event("status_removed", {"owner_id": pid, "target_id": pid, "status": status_id, "state": kernel.state})

# ---------------------------------------------------------------- 手牌

static func _draw(kernel, op: Dictionary, ctx: Dictionary) -> void:
	for tid in _ids(kernel, op, ctx, "self"):
		var n := int(op.get("count", op.get("amount", 1)))
		kernel.state.draw(str(tid), n)
		kernel.state.log({"type": "DRAW", "player": str(tid), "count": n})

static func _discard(kernel, op: Dictionary, ctx: Dictionary) -> void:
	var count := int(op.get("count", op.get("amount", 1)))
	for tid in _ids(kernel, op, ctx, "self"):
		var u: Dictionary = kernel.state.players.get(str(tid), {})
		if u.is_empty():
			continue
		var hand: Array = u.get("hand", [])
		var discarded: Array = []
		for _i in range(mini(count, hand.size())):
			var idx := 0
			if str(op.get("mode", "random")) == "last":
				idx = hand.size() - 1
			elif str(op.get("mode", "random")) == "random":
				idx = kernel.state.rng_range(0, hand.size() - 1)
			var cid = hand[idx]
			hand.remove_at(idx)
			(u["discard"] as Array).append(cid)
			discarded.append(cid)
		if not discarded.is_empty():
			kernel.state.log({"type": "DISCARD", "player": str(tid), "count": discarded.size()})
			kernel.emit_event("cards_discarded", {"source_id": str(ctx.get("source_id", tid)), "owner_id": str(tid), "target_id": str(tid), "count": discarded.size(), "cards": discarded, "state": kernel.state})

static func _set_aside_exclusive(kernel, op: Dictionary, ctx: Dictionary) -> void:
	var pid := str(ctx.get("owner_id", ctx.get("source_id", "")))
	var u: Dictionary = kernel.state.players.get(pid, {})
	if u.is_empty():
		return
	var char_def: Dictionary = kernel.content.get_character(str(u.get("character_id", "")))
	var exclusive: Array = char_def.get("exclusive_cards", [])
	var hand: Array = u.get("hand", [])
	var max_count := int(op.get("max", 1))
	var moved := 0
	for cid in hand.duplicate():
		if moved >= max_count:
			break
		if exclusive.has(cid):
			hand.erase(cid)
			(u["set_aside"] as Array).append(cid)
			moved += 1
	if moved > 0:
		kernel.state.log({"type": "SET_ASIDE", "player": pid, "count": moved})

# ---------------------------------------------------------------- 移动

static func _move(kernel, op: Dictionary, ctx: Dictionary) -> void:
	var mode := str(op.get("mode", "dash"))
	var distance := int(op.get("distance", 1))
	for tid in _ids(kernel, op, ctx, "self"):
		var pid := str(tid)
		if not kernel.state.players.has(pid):
			continue
		var u: Dictionary = kernel.state.players[pid]
		var from_pos := int(u.get("position", 0))
		var to_pos := from_pos
		if mode == "teleport" and op.has("cell"):
			to_pos = int(op["cell"])
		else:
			var anchor := _move_anchor(kernel, op, ctx, pid, mode)
			if anchor != "":
				var from_cell := kernel.state.cell_of(from_pos)
				var to_cell := kernel.state.cell_of(anchor)
				var dir := Vector2i(signi(to_cell.x - from_cell.x), signi(to_cell.y - from_cell.y))
				if dir == Vector2i.ZERO:
					dir = Vector2i(1, 0)
				var steps := 0
				var cur := from_cell
				while steps < distance:
					cur += dir
					if not kernel.state.in_bounds(cur):
						break
					var cand := kernel.state.pos_of(cur)
					if kernel.state.is_cell_free(cand):
						to_pos = cand
						steps += 1
					else:
						break
		if to_pos == from_pos:
			continue
		to_pos = kernel.state.nearest_free_cell(from_pos, to_pos)
		u["position"] = to_pos
		kernel.state.log({"type": "MOVE", "player": pid, "from": from_pos, "to": to_pos})
		kernel.emit_event("unit_moved", {"source_id": pid, "owner_id": pid, "target_id": pid, "from": from_pos, "to": to_pos, "state": kernel.state})

static func _move_anchor(kernel, op: Dictionary, ctx: Dictionary, pid: String, mode: String) -> String:
	var state = kernel.state
	var u: Dictionary = state.players[pid]
	if str(op.get("anchor", "")) != "":
		return str(op["anchor"])
	var enemies: Array = state.enemies_of(pid)
	if mode == "pull" or mode == "toward":
		var src := str(ctx.get("source_id", ""))
		return src if src != "" and src != pid else (str(enemies[0]) if not enemies.is_empty() else "")
	# dash / push：以最近的敌人为锚点
	if enemies.is_empty():
		return ""
	var nearest := str(enemies[0])
	var best := 999999
	for e in enemies:
		var d := state.distance(int(u.get("position", 0)), int(state.players[str(e)].get("position", 0)))
		if d < best:
			best = d
			nearest = str(e)
	return nearest

# ---------------------------------------------------------------- 交互

static func _choose(kernel, op: Dictionary, ctx: Dictionary) -> void:
	var options: Array = op.get("options", [])
	if options.is_empty():
		return
	if options.size() == 1:
		exec(kernel, options[0], ctx)
		return
	var prompt := {
		"type": "CHOOSE_OPTION",
		"text": str(op.get("text", "选择一个效果：")),
		"options": options.duplicate(true),
		"player_id": str(ctx.get("owner_id", ctx.get("source_id", "")))
	}
	kernel.ask(prompt, func(choice: Dictionary):
		var idx := int(choice.get("index", 0))
		if idx >= 0 and idx < options.size():
			exec(kernel, options[idx], ctx)
	)

static func _ask(kernel, op: Dictionary, ctx: Dictionary) -> void:
	var prompt := {
		"type": "YES_NO",
		"text": str(op.get("text", "是否发动？")),
		"player_id": str(ctx.get("owner_id", ctx.get("source_id", "")))
	}
	kernel.ask(prompt, func(choice: Dictionary):
		if bool(choice.get("accepted", false)):
			for sub in op.get("do", []):
				if sub is Dictionary:
					exec(kernel, sub, ctx)
	)

static func _modify(op: Dictionary, ctx: Dictionary) -> void:
	var path := str(op.get("path", "amount"))
	var mode := str(op.get("mode", "add"))
	var value = op.get("value", 0)
	var cur = ctx.get(path, 0)
	if mode == "mul":
		ctx[path] = float(cur) * float(value)
	elif mode == "set":
		ctx[path] = value
	else:
		ctx[path] = cur + value

static func _run_script(kernel, op: Dictionary, ctx: Dictionary) -> void:
	var pid := str(ctx.get("owner_id", ctx.get("source_id", "")))
	var sel := str(op.get("unit", "self"))
	if sel == "source":
		pid = str(ctx.get("source_id", ""))
	elif sel != "self":
		pid = sel
	var script = kernel.script_of(pid)
	if script == null:
		return
	script.call_hook(str(op.get("hook", "")), ctx)

# ---------------------------------------------------------------- 数值修正

static func _apply_modifiers(state, pid: String, stat: String, value: int) -> int:
	if not state.players.has(pid):
		return value
	var flat := 0
	var pct := 1.0
	for mod in state.players[pid].get("modifiers", []):
		if str(mod.get("stat", "")) != stat:
			continue
		if str(mod.get("mode", "add")) == "mul":
			pct *= float(mod.get("value", 1))
		else:
			flat += int(mod.get("value", 0))
	return int(round(float(value + flat) * pct))
