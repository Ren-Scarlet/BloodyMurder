extends RefCounted
class_name BattleTarget
#
# 目标选择器。卡牌、特质、脚本都通过它挑目标，保证「射程 / 阵营 / 不可选中」只有一处实现。
#
# 字符串简写：self / source / selected / other_ally / all_allies / all_enemies /
#             random_enemy / nearest_enemy / any_enemy / all / <单位id>
# 对象写法：{"side":"enemy","range":3,"select":"single","filter":{...},"exclude_self":false}

static func resolve(state, content, kernel, selector, ctx: Dictionary) -> Array:
	if state == null:
		return []
	var owner_id := str(ctx.get("owner_id", ctx.get("source_id", "")))
	var ids: Array = []
	if selector is Array:
		for pid in selector:
			if state.players.has(str(pid)) and state.is_alive(str(pid)):
				ids.append(str(pid))
		return _apply_taunt(state, content, ids, owner_id, ctx)
	if selector is Dictionary:
		return _resolve_dict(state, content, kernel, selector, ctx)
	var s := str(selector)
	match s:
		"self", "":
			if state.players.has(owner_id):
				return [owner_id]
			return []
		"source":
			var src := str(ctx.get("source_id", ""))
			return [src] if state.players.has(src) and state.is_alive(src) else []
		"caster":
			# 响应卡里指向「被打断的那张卡的施放者」
			var caster := str(ctx.get("caster_id", ""))
			return [caster] if state.players.has(caster) and state.is_alive(caster) else []
		"selected", "target":
			var tid := str(ctx.get("target_id", ""))
			if tid != "" and state.players.has(tid) and state.is_alive(tid):
				return _apply_taunt(state, content, [tid], owner_id, ctx)
			return []
		"other_ally":
			for pid in state.allies_of(owner_id, false):
				return [str(pid)]
			return []
		"all_allies", "allies":
			return state.allies_of(owner_id, true)
		"all_enemies", "enemies":
			return _apply_taunt(state, content, _targetable(state, content, kernel, state.enemies_of(owner_id), ctx), owner_id, ctx)
		"random_enemy":
			var enemies := _apply_taunt(state, content, _targetable(state, content, kernel, state.enemies_of(owner_id), ctx), owner_id, ctx)
			if enemies.is_empty():
				return []
			return [str(state.rng_pick(enemies))]
		"nearest_enemy", "any_enemy":
			var pool := _apply_taunt(state, content, _targetable(state, content, kernel, state.enemies_of(owner_id), ctx), owner_id, ctx)
			pool = _sort_by_distance(state, pool, owner_id)
			return [str(pool[0])] if not pool.is_empty() else []
		"all":
			return _apply_taunt(state, content, _targetable(state, content, kernel, state.alive_ids(), ctx), owner_id, ctx)
		_:
			if state.players.has(s) and state.is_alive(s):
				return _apply_taunt(state, content, [s], owner_id, ctx)
			return []

# 供 UI / 脚本查询「此刻这个选择器能选谁」。
# 与 resolve 共用阵营、射程、不可选中、嘲讽的全部过滤，只把选择模式改成"全给"，
# 因此 UI 高亮出来的目标，和内核实际能命中的目标永远一致，不会出现两边各写一套。
static func candidates(state, content, kernel, selector, ctx: Dictionary) -> Array:
	if state == null:
		return []
	if selector is Dictionary:
		var sel: Dictionary = (selector as Dictionary).duplicate()
		sel["select"] = "all"
		return resolve(state, content, kernel, sel, ctx)
	var owner_id := str(ctx.get("owner_id", ctx.get("source_id", "")))
	match str(selector):
		"selected", "target":
			var pool: Array = []
			for pid in state.alive_ids():
				if str(pid) != owner_id:
					pool.append(str(pid))
			return _apply_taunt(state, content, _targetable(state, content, kernel, pool, ctx), owner_id, ctx)
		"nearest_enemy", "any_enemy", "random_enemy":
			return _apply_taunt(state, content, _targetable(state, content, kernel, state.enemies_of(owner_id), ctx), owner_id, ctx)
		"other_ally":
			return _targetable(state, content, kernel, state.allies_of(owner_id, false), ctx)
		_:
			return []

static func _resolve_dict(state, content, kernel, sel: Dictionary, ctx: Dictionary) -> Array:
	var owner_id := str(ctx.get("owner_id", ctx.get("source_id", "")))
	var side := str(sel.get("side", "enemy"))
	var pool: Array = []
	match side:
		"self":
			pool = [owner_id] if state.players.has(owner_id) else []
		"ally":
			pool = state.allies_of(owner_id, true)
		"enemy":
			pool = state.enemies_of(owner_id)
		_:
			pool = state.alive_ids()
	if bool(sel.get("exclude_self", false)):
		pool = pool.filter(func(x): return str(x) != owner_id)
	# 显式指定的目标：只保留它，并校验阵营/射程，避免 UI 传错目标
	var explicit := str(ctx.get("target_id", ""))
	if explicit != "":
		pool = pool.filter(func(x): return str(x) == explicit)
	# 射程
	if sel.has("range"):
		var rng := int(sel["range"])
		if rng >= 0:
			var owner_pos := int(state.players.get(owner_id, {}).get("position", 0))
			pool = pool.filter(func(x): return state.distance(owner_pos, int(state.players[str(x)].get("position", 0))) <= rng)
	# 远程攻击：必须一条直线，且路径上先撞到的敌人会被改打（瞄准则不受此限）
	if bool(sel.get("line", false)):
		var from_pos := int(state.players.get(owner_id, {}).get("position", 0))
		var redirected: Array = []
		for x in pool:
			var hit := _first_on_line(state, owner_id, from_pos, int(state.players[str(x)].get("position", 0)))
			if hit != "" and not redirected.has(hit):
				redirected.append(hit)
		pool = redirected
	if bool(sel.get("unique", false)):
		pool = pool.filter(func(x): return str(x) != owner_id)
	# 过滤条件
	var filter_cond = sel.get("filter", null)
	if filter_cond != null:
		var kept: Array = []
		for pid in pool:
			var fctx := ctx.duplicate()
			fctx["candidate_id"] = str(pid)
			if BattleCondition.check(filter_cond, fctx, state, content, kernel):
				kept.append(str(pid))
		pool = kept
	# 不可选中 / 免疫等反应
	pool = _targetable(state, content, kernel, pool, ctx)
	# 自己回合主动打出攻击卡时，只能选择对自己施加嘲讽的来源。
	pool = _apply_taunt(state, content, pool, owner_id, ctx)
	# 选择模式
	var select := str(sel.get("select", "single"))
	match select:
		"all":
			return pool
		"random":
			return [str(state.rng_pick(pool))] if not pool.is_empty() else []
		"nearest":
			var sorted := _sort_by_distance(state, pool, owner_id)
			return [str(sorted[0])] if not sorted.is_empty() else []
		_:
			var sorted2 := _sort_by_distance(state, pool, owner_id)
			return [str(sorted2[0])] if not sorted2.is_empty() else []

static func _targetable(state, content, kernel, pool: Array, ctx: Dictionary) -> Array:
	if kernel == null:
		return pool
	# 范围攻击与范围效果依然能选到「不可选中」的目标（词条原文）
	var aoe := false
	var src_card: Dictionary = ctx.get("card", {})
	if not src_card.is_empty():
		aoe = bool(kernel.keyword_policy(src_card, ctx, "aoe", false))
	if aoe:
		return pool
	var out: Array = []
	for pid in pool:
		var tctx := {
			"source_id": str(ctx.get("source_id", "")),
			"owner_id": str(ctx.get("owner_id", ctx.get("source_id", ""))),
			"target_id": str(pid),
			"candidate_id": str(pid),
			"card": ctx.get("card", {}),
			"state": state
		}
		kernel.emit_event("before_target", tctx)
		if not bool(tctx.get("cancelled", false)):
			out.append(str(pid))
	return out

# 嘲讽只限制持有者在自己回合主动打出的攻击卡；响应和其他行动不受影响。
static func _apply_taunt(state, content, pool: Array, owner_id: String, ctx: Dictionary = {}) -> Array:
	if pool.is_empty() or state == null or owner_id == "":
		return pool
	if state.current_player_id() != owner_id or bool(ctx.get("reacting", false)):
		return pool
	var card: Dictionary = ctx.get("card", {})
	if card.is_empty() or not (card.get("tags", []) as Array).has("攻击"):
		return pool
	var owner: Dictionary = state.players.get(owner_id, {})
	var statuses: Dictionary = owner.get("statuses", {})
	var taunt: Dictionary = statuses.get("taunt", {})
	if taunt.is_empty():
		return pool
	var taunter_id := str(taunt.get("source", ""))
	if taunter_id == "" or not state.is_alive(taunter_id):
		return pool
	var owner_team: int = state.team_of(owner_id)
	if state.team_of(taunter_id) == owner_team:
		return pool
	var enemy_targets: Array = []
	for pid in pool:
		if state.team_of(str(pid)) != owner_team:
			enemy_targets.append(str(pid))
	if enemy_targets.is_empty():
		return pool
	return enemy_targets.filter(func(pid): return str(pid) == taunter_id)


# 远程攻击的直线与阻挡：从起点沿格子逐步推进，第一个撞到的单位就是实际目标。
# 不在一条直线（同行/同列/同对角）上则返回空串 = 打不到。
static func _first_on_line(state, owner_id, from_pos: int, to_pos: int) -> String:
	var a: Vector2i = state.cell_of(from_pos)
	var b: Vector2i = state.cell_of(to_pos)
	var delta: Vector2i = b - a
	if delta == Vector2i.ZERO:
		return ""
	if not (delta.x == 0 or delta.y == 0 or absi(delta.x) == absi(delta.y)):
		return ""
	var step := Vector2i(signi(delta.x), signi(delta.y))
	var cur: Vector2i = a
	var guard := 0
	while guard < 64:
		guard += 1
		cur += step
		if not state.in_bounds(cur):
			return ""
		var cell: int = state.pos_of(cur)
		for pid in state.alive_ids():
			if str(pid) == str(owner_id):
				continue
			if int(state.players[str(pid)].get("position", -1)) == cell:
				return str(pid)
		if cur == b:
			return ""
	return ""


static func _sort_by_distance(state, pool: Array, from_id: String) -> Array:
	var from_pos := int(state.players.get(from_id, {}).get("position", 0))
	var copy: Array = pool.duplicate()
	copy.sort_custom(func(a, b):
		var da: int = state.distance(from_pos, int(state.players[str(a)].get("position", 0)))
		var db: int = state.distance(from_pos, int(state.players[str(b)].get("position", 0)))
		if da == db:
			return state.order.find(str(a)) < state.order.find(str(b))
		return da < db
	)
	return copy
