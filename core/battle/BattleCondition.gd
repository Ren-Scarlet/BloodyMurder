extends RefCounted
class_name BattleCondition
#
# 条件表达式：数据里的 when / filter 都走这里。
#
# 支持两种书写方式：
#   {"all": [cond, cond]} / {"any": [...]} / {"not": cond}
#   {"type": "hp_pct", "of": "target", "cmp": "<=", "value": 50}
#
# of 的取值：self（钩子拥有者）/ source（效果来源）/ target / candidate / 具体单位 id

static func check(cond, ctx: Dictionary, state, content = null, kernel = null) -> bool:
	if cond == null:
		return true
	if cond is Array:
		for c in cond:
			if not check(c, ctx, state, content, kernel):
				return false
		return true
	if not (cond is Dictionary) or (cond as Dictionary).is_empty():
		return true
	var c: Dictionary = cond
	if c.has("all"):
		for sub in c["all"]:
			if not check(sub, ctx, state, content, kernel):
				return false
		return true
	if c.has("any"):
		for sub in c["any"]:
			if check(sub, ctx, state, content, kernel):
				return true
		return false
	if c.has("not"):
		return not check(c["not"], ctx, state, content, kernel)

	var kind := str(c.get("type", "always"))
	match kind:
		"always":
			return true
		"owner_is_target":
			return str(ctx.get("owner_id", "")) == str(ctx.get("target_id", ""))
		"owner_is_source":
			return str(ctx.get("owner_id", "")) == str(ctx.get("source_id", ""))
		"owner_is_candidate":
			return str(ctx.get("owner_id", "")) == str(ctx.get("candidate_id", ""))
		"hp_pct":
			var u := _unit(ctx, str(c.get("of", "self")))
			if u.is_empty():
				return false
			var pct := 0.0
			var max_hp := int(u.get("max_hp", 0))
			if max_hp > 0:
				pct = float(int(u.get("hp", 0))) * 100.0 / float(max_hp)
			return _cmp(pct, str(c.get("cmp", ">=")), float(c.get("value", 0)))
		"hp":
			var u2 := _unit(ctx, str(c.get("of", "self")))
			return not u2.is_empty() and _cmp(float(u2.get("hp", 0)), str(c.get("cmp", ">=")), float(c.get("value", 0)))
		"energy":
			var u3 := _unit(ctx, str(c.get("of", "self")))
			return not u3.is_empty() and _cmp(float(u3.get("energy", 0)), str(c.get("cmp", ">=")), float(c.get("value", 0)))
		"shield":
			var u4 := _unit(ctx, str(c.get("of", "self")))
			return not u4.is_empty() and _cmp(float(u4.get("shield", 0)), str(c.get("cmp", ">=")), float(c.get("value", 0)))
		"has_status":
			var u5 := _unit(ctx, str(c.get("of", "self")))
			if u5.is_empty():
				return false
			var statuses: Dictionary = u5.get("statuses", {})
			var sid := str(c.get("status", ""))
			var has := statuses.has(sid)
			return has if not c.has("negate") else not has
		"resource":
			var u6 := _unit(ctx, str(c.get("of", "self")))
			if u6.is_empty():
				return false
			var res: Dictionary = u6.get("resources", {})
			var val := float(res.get(str(c.get("resource", "")), 0))
			return _cmp(val, str(c.get("cmp", ">=")), float(c.get("value", 0)))
		"card_tag":
			var card: Dictionary = ctx.get("card", {})
			return (card.get("tags", []) as Array).has(str(c.get("tag", "")))
		"in_range":
			var from := _unit(ctx, str(c.get("from", "source")))
			var to := _unit(ctx, str(c.get("to", "target")))
			if from.is_empty() or to.is_empty():
				return false
			var limit := int(c.get("value", 0))
			if limit < 0:
				return true
			return state.distance(int(from.get("position", 0)), int(to.get("position", 0))) <= limit
		"alive_count":
			if state == null:
				return false
			var side := str(c.get("side", "enemy"))
			var owner_id := str(ctx.get("owner_id", ctx.get("source_id", "")))
			var ids: Array = []
			if side == "enemy":
				ids = state.enemies_of(owner_id)
			elif side == "ally":
				ids = state.allies_of(owner_id)
			else:
				ids = state.alive_ids()
			if c.has("team"):
				var t := int(c["team"])
				ids = ids.filter(func(x): return state.team_of(str(x)) == t)
			return _cmp(float(ids.size()), str(c.get("cmp", ">=")), float(c.get("value", 0)))
		"round":
			return state != null and _cmp(float(state.round), str(c.get("cmp", ">=")), float(c.get("value", 0)))
		"has_trait":
			var u7 := _unit(ctx, str(c.get("of", "self")))
			return not u7.is_empty() and (u7.get("traits", []) as Array).has(str(c.get("trait", "")))
		_:
			return true

static func _unit(ctx: Dictionary, of: String) -> Dictionary:
	var state = ctx.get("state", null)
	if state == null:
		return {}
	var pid := ""
	match of:
		"self", "owner", "":
			pid = str(ctx.get("owner_id", ctx.get("source_id", "")))
		"source":
			pid = str(ctx.get("source_id", ""))
		"target":
			pid = str(ctx.get("target_id", ""))
		"candidate":
			pid = str(ctx.get("candidate_id", ""))
		_:
			pid = of
	if pid == "" or not state.players.has(pid):
		return {}
	return state.players[pid]

static func _cmp(a: float, op: String, b: float) -> bool:
	match op:
		"<": return a < b
		"<=": return a <= b
		">": return a > b
		">=": return a >= b
		"==", "=": return is_equal_approx(a, b)
		"!=": return not is_equal_approx(a, b)
		_:
			return a >= b
