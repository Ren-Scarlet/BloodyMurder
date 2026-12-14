extends RefCounted
class_name BattleTrigger
#
# 事件触发器：扫描并执行特质、状态、角色脚本、卡牌词条和卡牌钩子。
# 不持有战斗状态副本，所有状态操作都委托给唯一 BattleKernel。

var kernel = null

const SUPPORTED_EVENTS: Array[String] = [
	"battle_start", "round_start", "round_end", "turn_start", "turn_end",
	"card_played", "card_resolved", "card_cancelled", "exclusive_card_played", "reaction_played",
	"before_reaction", "before_unit", "before_target", "before_attack", "before_death",
	"before_damage", "modify_damage", "after_damage", "hit", "hp_lost",
	"before_heal", "modify_heal", "after_heal",
	"shield_gained", "modifier_added", "resource_changed", "max_hp_changed", "charge_action",
	"before_status", "status_applied", "status_removed", "status_expired",
	"cards_discarded", "unit_moved", "unit_killed", "unit_revived",
	"omen_applied", "global_effect", "card_sealed"
]


func setup(p_kernel) -> void:
	kernel = p_kernel

func emit_event(event: String, ctx: Dictionary) -> void:
	if kernel.state == null:
		return
	ctx["event"] = event
	ctx["state"] = kernel.state
	ctx["api"] = kernel
	if not ctx.has("owner_id"):
		ctx["owner_id"] = str(ctx.get("source_id", ""))
	var entries: Array = []
	var n := 0
	for pid in kernel.state.order:
		var uid := str(pid)
		if not kernel.state.is_alive(uid):
			continue
		var u: Dictionary = kernel.state.players[uid]
		# 数据特质
		for tid in u.get("traits", []):
			var tdef: Dictionary = kernel.content.get_trait(str(tid))
			var hooks: Array = tdef.get("hooks", [])
			for hi in range(hooks.size()):
				var h: Dictionary = hooks[hi]
				if str(h.get("on", "")) == event:
					entries.append({
						"prio": int(h.get("priority", 50)),
						"order": n,
						"kind": "trait",
						"uid": uid,
						"hook": h,
						"key": "trait:%s:%d" % [str(tid), hi]
					})
					n += 1
		# 状态
		var st: Dictionary = u.get("statuses", {})
		for sid in st.keys():
			var sdef: Dictionary = kernel.content.get_status(str(sid))
			var shooks: Array = sdef.get("hooks", [])
			for hi in range(shooks.size()):
				var sh: Dictionary = shooks[hi]
				if str(sh.get("on", "")) == event:
					entries.append({
						"prio": int(sh.get("priority", 100)),
						"order": n,
						"kind": "status",
						"uid": uid,
						"hook": sh,
						"key": "status:%s:%d" % [str(sid), hi]
					})
					n += 1
		# 角色脚本
		if kernel._scripts.has(uid):
			entries.append({"prio": 10, "order": n, "kind": "script", "uid": uid, "script": kernel._scripts[uid]})
			n += 1
	# 卡牌词条 + 卡牌自身钩子：owner 是打出这张卡的人
	var ac = ctx.get("active_card", null)
	if ac is Dictionary and not (ac as Dictionary).is_empty():
		var aowner := str(ctx.get("active_card_owner", ctx.get("source_id", "")))
		var kws: Array = (ac as Dictionary).get("keywords", [])
		for kw in kws:
			var kdef: Dictionary = kernel.content.get_keyword(str(kw))
			var khooks: Array = kdef.get("hooks", [])
			for hi in range(khooks.size()):
				var kh: Dictionary = khooks[hi]
				if str(kh.get("on", "")) == event:
					entries.append({
						"prio": int(kh.get("priority", 40)), "order": n, "kind": "keyword",
						"uid": aowner, "hook": kh, "key": "kw:%s:%d" % [str(kw), hi]
					})
					n += 1
		var chooks: Array = (ac as Dictionary).get("hooks", [])
		for hi in range(chooks.size()):
			var ch: Dictionary = chooks[hi]
			if str(ch.get("on", "")) == event:
				entries.append({
					"prio": int(ch.get("priority", 45)), "order": n, "kind": "card",
					"uid": aowner, "hook": ch,
					"key": "card:%s:%d" % [str((ac as Dictionary).get("id", "")), hi]
				})
				n += 1
	entries.sort_custom(func(a, b):
		if int(a["prio"]) == int(b["prio"]):
			return int(a["order"]) < int(b["order"])
		return int(a["prio"]) > int(b["prio"])
	)
	for e in entries:
		if kernel._ended:
			return
		if str(e["kind"]) == "script":
			var scr = e["script"]
			if scr != null and scr.has_method("on_event"):
				var prev_owner := str(ctx.get("owner_id", ""))
				ctx["owner_id"] = str(e["uid"])
				scr.on_event(event, ctx)
				ctx["owner_id"] = prev_owner
		else:
			run_hook(e, ctx)

func run_hook(entry: Dictionary, ctx: Dictionary) -> void:
	var hook: Dictionary = entry["hook"]
	var prev_owner := str(ctx.get("owner_id", ""))
	# when 条件必须站在钩子拥有者的视角判断（例如 owner_is_target / owner_is_candidate）
	ctx["owner_id"] = str(entry["uid"])
	var ok := true
	if hook.has("when") and not kernel.check(hook["when"], ctx):
		ok = false
	if ok and hook.has("limits") and not consume_limit(str(entry["uid"]), str(entry["key"]), hook["limits"]):
		ok = false
	if ok:
		for op in hook.get("do", []):
			if op is Dictionary:
				BattleOps.exec(kernel, op, ctx)
	ctx["owner_id"] = prev_owner

func consume_limit(uid: String, key: String, limits: Dictionary) -> bool:
	if limits.is_empty() or not kernel.state.players.has(uid):
		return true
	var u: Dictionary = kernel.state.players[uid]
	if not u.has("limits"):
		u["limits"] = {"turn": {}, "round": {}, "battle": {}}
	var L: Dictionary = u["limits"]
	var scopes := [["turn", "per_turn"], ["round", "per_round"], ["battle", "per_battle"]]
	for pair in scopes:
		var scope := str(pair[0])
		var cap := int(limits.get(str(pair[1]), 0))
		if cap > 0 and int((L.get(scope, {}) as Dictionary).get(key, 0)) >= cap:
			return false
	for pair in scopes:
		var scope := str(pair[0])
		var cap := int(limits.get(str(pair[1]), 0))
		if cap > 0:
			var m: Dictionary = L.get(scope, {})
			m[key] = int(m.get(key, 0)) + 1
			L[scope] = m
	u["limits"] = L
	return true

