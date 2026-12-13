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
		return ids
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
		"selected", "target":
			var tid := str(ctx.get("target_id", ""))
			if tid != "" and state.players.has(tid) and state.is_alive(tid):
				return [tid]
			return []
		"other_ally":
			for pid in state.allies_of(owner_id, false):
				return [str(pid)]
			return []
		"all_allies", "allies":
			return state.allies_of(owner_id, true)
		"all_enemies", "enemies":
			return _targetable(state, content, kernel, state.enemies_of(owner_id), ctx)
		"random_enemy":
			var enemies := _targetable(state, content, kernel, state.enemies_of(owner_id), ctx)
			if enemies.is_empty():
				return []
			return [str(state.rng_pick(enemies))]
		"nearest_enemy", "any_enemy":
			var pool := _targetable(state, content, kernel, state.enemies_of(owner_id), ctx)
			pool = _sort_by_distance(state, pool, owner_id)
			return [str(pool[0])] if not pool.is_empty() else []
		"all":
			return _targetable(state, content, kernel, state.alive_ids(), ctx)
		_:
			if state.players.has(s) and state.is_alive(s):
				return [s]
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

static func _sort_by_distance(state, pool: Array, from_id: String) -> Array:
	var from_pos := int(state.players.get(from_id, {}).get("position", 0))
	var copy: Array = pool.duplicate()
	copy.sort_custom(func(a, b):
		var da := state.distance(from_pos, int(state.players[str(a)].get("position", 0)))
		var db := state.distance(from_pos, int(state.players[str(b)].get("position", 0)))
		if da == db:
			return state.order.find(str(a)) < state.order.find(str(b))
		return da < db
	)
	return copy
