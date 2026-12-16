extends RefCounted
class_name BattleOps

const BattleMovementScript = preload("res://core/battle/BattleMovement.gd")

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
		"drain":
			_drain(kernel, op, ctx)
		"lose_hp":
			_lose_hp(kernel, op, ctx)
		"heal":
			_heal(kernel, op, ctx)
		"revive":
			_revive(kernel, op, ctx)
		"modify_max_hp":
			_modify_max_hp(kernel, op, ctx)
		"execute":
			_execute(kernel, op, ctx)
		"shield":
			_shield(kernel, op, ctx)
		"gain_energy":
			_gain_energy(kernel, op, ctx)
		"gain_resource":
			_gain_resource(kernel, op, ctx)
		"modify_aid_cooldown":
			_modify_aid_cooldown(kernel, op, ctx)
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


static func _modify_aid_cooldown(kernel, op: Dictionary, ctx: Dictionary) -> void:
	var source_id := str(ctx.get("source_id", ""))
	var source_team: int = int(kernel.state.team_of(source_id))
	var team_value: Variant = op.get("team", "own")
	var team: int = source_team
	if str(team_value) == "enemy":
		var target_id := str(ctx.get("target_id", ""))
		team = int(kernel.state.team_of(target_id)) if target_id != "" else -1
	elif str(team_value) not in ["own", "self"]:
		team = int(team_value)
	if team < 0:
		return
	var amount := maxi(0, int(op.get("amount", 1)))
	kernel.modify_aid_cooldown(team, amount, str(op.get("aid_id", "")), str(op.get("mode", "reduce")))

# ---------------------------------------------------------------- 目标辅助

static func _ids(kernel, op: Dictionary, ctx: Dictionary, fallback: String) -> Array:
	var sel = op.get("target", fallback)
	return kernel.resolve_targets(sel, ctx)

# 复活等效果要能选中已死亡单位，跳过 by-alive 过滤
static func _ids_including_dead(kernel, op: Dictionary, ctx: Dictionary, fallback: String) -> Array:
	var sel = op.get("target", fallback)
	if sel is String and kernel.state.players.has(str(sel)):
		return [str(sel)]
	if sel is Array:
		var out: Array = []
		for pid in sel:
			if kernel.state.players.has(str(pid)):
				out.append(str(pid))
		return out
	return _ids(kernel, op, ctx, fallback)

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

# 效果数值：优先用卡面写死的 amount；没写就按 amount_ref 从结算上下文里取。
# 「连击 / 吸血 / 反伤」这类词条需要引用「本次实际伤害」，就靠这个读。
static func _number(op: Dictionary, ctx: Dictionary) -> int:
	if op.has("amount"):
		return int(op["amount"])
	var ref := str(op.get("amount_ref", ""))
	if ref == "":
		return 0
	var n := int(ctx.get(ref, 0))
	if op.has("ratio"):
		n = int(round(float(n) * float(op["ratio"])))
	return n

# ---------------------------------------------------------------- 伤害 / 治疗

static func _damage(kernel, op: Dictionary, ctx: Dictionary) -> void:
	var src := _source(kernel, op, ctx)
	var opts := _damage_opts(op, ctx)
	if op.get("segments", null) is Array and not (op["segments"] as Array).is_empty():
		_damage_segments(kernel, op, ctx, opts)
		return
	var amount := _number(op, ctx)
	for tid in _ids(kernel, op, ctx, "selected"):
		if not _emit_before_attack(kernel, src, str(tid)):
			continue
		deal_damage(kernel, src, str(tid), amount, opts)
		if not kernel.is_running():
			return


# 「一次攻击」的开头：幻影这类「免疫整次攻击（含多段）」的词条挂在这里。
# 返回 false = 这次攻击被整段挡掉了。
static func _emit_before_attack(kernel, src: String, tid: String) -> bool:
	var actx := {
		"source_id": src, "owner_id": src, "target_id": tid,
		"card": kernel.current_card(), "active_card": kernel.current_card(),
		"active_card_owner": src, "state": kernel.state
	}
	kernel.emit_event("before_attack", actx)
	return not bool(actx.get("cancelled", false))

# 相杀时双方伤害先落地、后统一判死：事务会在两个单元都结算完再 check_death
static func _damage_opts(op: Dictionary, ctx: Dictionary) -> Dictionary:
	var needs_defer := bool(ctx.get("defer_death", false)) and not bool(op.get("defer_death", false))
	var needs_reacting := bool(ctx.get("reacting", false))
	if not needs_defer and not needs_reacting:
		return op
	var out: Dictionary = op.duplicate()
	if needs_defer:
		out["defer_death"] = true
	if needs_reacting:
		out["reacting"] = true
	return out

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
		"pierce": maxi(0, int(opts.get("pierce", 0))),
		"card": kernel.current_card(),
		# 让「卡牌词条」能收到伤害事件
		"active_card": kernel.current_card(),
		"active_card_owner": source_id,
		"state": state
	}
	# 卡牌词条的「伤害策略」：全部从数据来，内核不认词条名
	var cur: Dictionary = kernel.current_card()
	var suppress_hit_effects := false
	if not cur.is_empty():
		var pctx := {
			"source_id": source_id, "owner_id": source_id, "target_id": target_id,
			"card": cur, "active_card": cur, "active_card_owner": source_id,
			"candidate_id": target_id, "state": state,
			"reacting": bool(opts.get("reacting", false))
		}
		suppress_hit_effects = bool(kernel.keyword_policy(cur, pctx, "no_hit_effects", false)) and bool(pctx.get("reacting", false))
		ectx["ignore_block"] = bool(kernel.keyword_policy(cur, pctx, "ignore_block", false))
		ectx["crit"] = bool(kernel.keyword_policy(cur, pctx, "crit", false))
		ectx["crit_bonus"] = int(kernel.keyword_policy(cur, pctx, "crit_bonus", 0))
		ectx["execute"] = bool(kernel.keyword_policy(cur, pctx, "pierce_resolve", false))
		ectx["no_trade"] = bool(kernel.keyword_policy(cur, pctx, "no_trade", false))
	kernel.emit_event("before_damage", ectx)
	if bool(ectx.get("cancelled", false)):
		state.log({"type": "DAMAGE_BLOCKED", "player": source_id, "target": target_id, "reason": str(ectx.get("cancel_reason", ""))})
		return 0
	var amt := maxi(0, int(ectx.get("amount", amount)))
	var is_following_segment := bool(opts.get("multi", false))
	# 多段伤害的基础/最终伤害加成与暴击只作用于第一段。
	if not is_following_segment:
		amt = _apply_modifiers(state, source_id, "damage_dealt", amt, cur)
	# 贯穿：无法被抵挡 → 不经过「抵挡/取消」这类 damage_taken 修正
	if not bool(ectx.get("ignore_block", false)):
		amt = _apply_modifiers(state, target_id, "damage_taken", amt)
	# 暴击率修正：无基础暴击的攻击也可获得暴击判定；多个修正累加到同一次 D6 结果。
	if not is_following_segment:
		var crit_roll_bonus := _modifier_total(state, source_id, "crit_roll_bonus", cur)
		var has_crit := bool(ectx.get("crit", false)) or crit_roll_bonus > 0
		if has_crit:
			var crit_result := int(state.rng_range(1, 6)) + crit_roll_bonus
			if crit_result >= 6:
				var bonus := 1 + int(ectx.get("crit_bonus", 0)) + _modifier_total(state, source_id, "crit_bonus", cur)
				amt += bonus
				state.log({"type": "CRIT", "player": source_id, "target": target_id, "roll": crit_result, "bonus": bonus})
	amt = maxi(0, amt)
	ectx["amount"] = amt
	kernel.emit_event("modify_damage", ectx)
	if bool(ectx.get("cancelled", false)):
		return 0
	amt = maxi(0, int(ectx.get("amount", amt)))
	# 穿透：这部分伤害不经过护盾
	var pierce := clampi(int(ectx.get("pierce", 0)), 0, amt)
	var shield_part := amt - pierce
	var absorbed := 0
	if not bool(ectx.get("ignore_shield", false)):
		var shield := maxi(0, int(state.players[target_id].get("shield", 0)))
		if shield > 0 and shield_part > 0:
			absorbed = mini(shield, shield_part)
			state.players[target_id]["shield"] = shield - absorbed
	var dealt := shield_part - absorbed + pierce
	if dealt > 0:
		state.players[target_id]["hp"] = int(state.players[target_id].get("hp", 0)) - dealt
		# 升龙后手结算时不触发受击方的命中时效果。
		if suppress_hit_effects:
			state.log({"type": "HIT_EFFECTS_SUPPRESSED", "source": source_id, "target": target_id, "card": str(cur.get("id", ""))})
		else:
			# 命中时：卡牌/词条的 on_hit 在这里结算（抽牌、连击、附加状态等）
			kernel.emit_event("hit", {
				"source_id": source_id,
				"owner_id": source_id,
				"target_id": target_id,
				"amount": dealt,
				"damage_type": str(ectx.get("damage_type", "normal")),
				"card": kernel.current_card(),
				"active_card": ectx.get("active_card", kernel.current_card()),
				"active_card_owner": str(ectx.get("active_card_owner", source_id)),
				"state": state
			})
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
	if not bool(opts.get("defer_death", false)):
		kernel.check_death(target_id, source_id, {"execute": bool(ectx.get("execute", false))})
	return dealt


# 多段/多次伤害：卡面写 segments:[3,1,1] 就拆成多次结算。
# 第 2 段起标 multi=true，供「仅多段能相杀多段」这类规则识别。
static func _damage_segments(kernel, op: Dictionary, ctx: Dictionary, opts: Dictionary) -> void:
	var src := _source(kernel, op, ctx)
	for tid in _ids(kernel, op, ctx, "selected"):
		if not _emit_before_attack(kernel, src, str(tid)):
			continue
		for i in range(op["segments"].size()):
			var o2: Dictionary = opts.duplicate()
			o2["segment"] = i
			o2["multi"] = i > 0
			deal_damage(kernel, src, str(tid), int(op["segments"][i]), o2)
			if not kernel.is_running():
				return

static func _heal(kernel, op: Dictionary, ctx: Dictionary) -> void:
	var src := _source(kernel, op, ctx)
	var amount := _number(op, ctx)
	for tid in _ids(kernel, op, ctx, "self"):
		heal(kernel, src, str(tid), amount)

# 吸血：造成伤害后按实际伤害回复自身
static func _drain(kernel, op: Dictionary, ctx: Dictionary) -> void:
	var src := _source(kernel, op, ctx)
	var opts := _damage_opts(op, ctx)
	for tid in _ids(kernel, op, ctx, "selected"):
		var dealt := deal_damage(kernel, src, str(tid), int(op.get("amount", 0)), opts)
		if dealt > 0:
			heal(kernel, src, src, int(round(float(dealt) * float(op.get("ratio", 1.0)))))
		if not kernel.is_running():
			return

# 失去生命：无视护盾与增减伤，用于代价、中毒、反噬
static func _lose_hp(kernel, op: Dictionary, ctx: Dictionary) -> void:
	var src := _source(kernel, op, ctx)
	var amount := _number(op, ctx)
	for tid in _ids(kernel, op, ctx, "self"):
		lose_hp(kernel, src, str(tid), amount)

static func lose_hp(kernel, source_id: String, target_id: String, amount: int) -> int:
	var state = kernel.state
	if state == null or not state.players.has(target_id) or not state.is_alive(target_id):
		return 0
	if amount <= 0:
		return 0
	var u: Dictionary = state.players[target_id]
	var lost := mini(amount, int(u.get("hp", 0)))
	u["hp"] = int(u.get("hp", 0)) - lost
	state.log({"type": "HP_LOSS", "player": source_id, "target": target_id, "amount": lost})
	kernel.emit_event("hp_lost", {
		"source_id": source_id, "owner_id": source_id, "target_id": target_id,
		"amount": lost, "state": state
	})
	kernel.check_death(target_id, source_id)
	return lost

# 复活：只在死亡后可用；target 可以直接写单位 id
static func _revive(kernel, op: Dictionary, ctx: Dictionary) -> void:
	for tid in _ids_including_dead(kernel, op, ctx, "self"):
		revive(kernel, str(tid), int(op.get("hp", 1)))

static func revive(kernel, pid: String, hp: int) -> bool:
	var state = kernel.state
	if state == null or not state.players.has(pid):
		return false
	var u: Dictionary = state.players[pid]
	if bool(u.get("alive", false)):
		return false
	u["alive"] = true
	u["hp"] = clampi(hp, 1, maxi(1, int(u.get("max_hp", 1))))
	u["shield"] = 0
	state.log({"type": "REVIVE", "player": pid, "hp": int(u["hp"])})
	kernel.emit_event("unit_revived", {
		"source_id": pid, "owner_id": pid, "target_id": pid, "hp": int(u["hp"]), "state": state
	})
	kernel.check_win()
	return true

# 生命上限：add 时同步补血，set 时压低当前生命
static func _modify_max_hp(kernel, op: Dictionary, ctx: Dictionary) -> void:
	var mode := str(op.get("mode", "add"))
	var value := int(op.get("amount", op.get("value", 0)))
	for tid in _ids(kernel, op, ctx, "self"):
		var u: Dictionary = kernel.state.players.get(str(tid), {})
		if u.is_empty():
			continue
		var old_max := int(u.get("max_hp", 1))
		var new_max := maxi(1, old_max + value) if mode == "add" else maxi(1, value)
		u["max_hp"] = new_max
		u["hp"] = clampi(int(u.get("hp", 0)) + (new_max - old_max), 0, new_max)
		kernel.state.log({"type": "MAX_HP", "player": str(tid), "from": old_max, "to": new_max})
		kernel.emit_event("max_hp_changed", {
			"source_id": str(ctx.get("source_id", "")), "owner_id": str(tid),
			"target_id": str(tid), "from": old_max, "to": new_max, "state": kernel.state
		})
		kernel.check_death(str(tid), str(ctx.get("source_id", "")))

# 处决：生命百分比低于阈值直接击杀（对首领/残血用）
static func _execute(kernel, op: Dictionary, ctx: Dictionary) -> void:
	var threshold := float(op.get("threshold", 0))
	var src := _source(kernel, op, ctx)
	for tid in _ids(kernel, op, ctx, "selected"):
		var u: Dictionary = kernel.state.players.get(str(tid), {})
		if u.is_empty():
			continue
		var pct := float(int(u.get("hp", 0))) * 100.0 / float(maxi(1, int(u.get("max_hp", 1))))
		if pct <= threshold:
			lose_hp(kernel, src, str(tid), int(u.get("hp", 0)))
		if not kernel.is_running():
			return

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
	amt = _apply_modifiers(state, source_id, "heal_done", amt, kernel.current_card())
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
	var active_card: Dictionary = ctx.get("active_card", ctx.get("card", kernel.current_card()))
	for tid in _ids(kernel, op, ctx, "self"):
		if not kernel.state.players.has(str(tid)):
			continue
		var u: Dictionary = kernel.state.players[str(tid)]
		var amt := _number(op, ctx)
		amt = _apply_modifiers(kernel.state, str(tid), "shield_gained", amt, active_card)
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
	var card_tags: Array = op.get("card_tags", [])
	for tid in _ids(kernel, op, ctx, "self"):
		add_modifier(
			kernel,
			str(tid),
			str(op.get("stat", "")),
			str(op.get("mode", "add")),
			op.get("value", op.get("amount", 0)),
			int(op.get("duration_turns", 1)),
			str(ctx.get("source_id", "")),
			int(op.get("uses", -1)),
			card_tags,
			str(op.get("card_type", "")),
			bool(op.get("exclusive_only", false))
		)

static func add_modifier(
	kernel,
	pid: String,
	stat: String,
	mode: String,
	value,
	duration_turns: int,
	source_id: String,
	uses: int = -1,
	card_tags: Array = [],
	card_type: String = "",
	exclusive_only: bool = false
) -> void:
	var u: Dictionary = kernel.state.players.get(pid, {})
	if u.is_empty() or stat == "" or uses == 0:
		return
	var modifier := {
		"stat": stat,
		"mode": mode,
		"value": value,
		"duration_turns": duration_turns,
		"source": source_id
	}
	if uses > 0:
		modifier["remaining_uses"] = uses
	if not card_tags.is_empty():
		modifier["card_tags"] = card_tags.duplicate()
	if card_type != "":
		modifier["card_type"] = card_type
	if exclusive_only:
		modifier["exclusive_only"] = true
	(u["modifiers"] as Array).append(modifier)
	kernel.state.log({"type": "MODIFIER", "player": pid, "stat": stat, "value": value, "mode": mode, "uses": uses})
	kernel.emit_event("modifier_added", {"source_id": source_id, "owner_id": pid, "target_id": pid, "stat": stat, "value": value, "mode": mode, "uses": uses, "state": kernel.state})

# 在卡牌确认打出后，为该卡快照并消耗符合条件的有限次数修正。
# 快照挂在本次卡牌副本上，确保多目标、多段伤害只消耗一次，但本卡所有对应效果都能使用。
static func snapshot_card_modifiers(kernel, pid: String, card: Dictionary) -> void:
	var u: Dictionary = kernel.state.players.get(pid, {})
	if u.is_empty():
		return
	var snapshot: Dictionary = {}
	var kept: Array = []
	for entry in u.get("modifiers", []):
		if not (entry is Dictionary):
			continue
		var modifier: Dictionary = entry
		var remaining := int(modifier.get("remaining_uses", -1))
		if remaining == 0:
			continue
		if remaining < 0 or not _modifier_matches_card(kernel, pid, modifier, card):
			kept.append(modifier)
			continue
		var stat := str(modifier.get("stat", ""))
		if stat == "":
			kept.append(modifier)
			continue
		var bucket: Array = snapshot.get(stat, [])
		bucket.append({"mode": str(modifier.get("mode", "add")), "value": modifier.get("value", 0)})
		snapshot[stat] = bucket
		modifier["remaining_uses"] = remaining - 1
		if int(modifier["remaining_uses"]) > 0:
			kept.append(modifier)
		else:
			kernel.state.log({"type": "MODIFIER_CONSUMED", "player": pid, "stat": stat})
	u["modifiers"] = kept
	if not snapshot.is_empty():
		card["_modifier_snapshot"] = snapshot


static func _modifier_matches_card(kernel, pid: String, modifier: Dictionary, card: Dictionary) -> bool:
	var required_type := str(modifier.get("card_type", ""))
	if required_type != "" and str(card.get("type", "")) != required_type:
		return false
	var required_tags: Array = modifier.get("card_tags", [])
	var card_tags: Array = card.get("tags", [])
	for tag in required_tags:
		if not card_tags.has(tag):
			return false
	if bool(modifier.get("exclusive_only", false)) and not kernel.is_exclusive_card(pid, card):
		return false
	return true

# ---------------------------------------------------------------- 状态

static func _apply_status(kernel, op: Dictionary, ctx: Dictionary) -> void:
	var sid := str(op.get("status", ""))
	var stacks := int(op.get("stacks", 1))
	var duration := int(op.get("duration_turns", 1))
	for tid in _ids(kernel, op, ctx, "self"):
		apply_status(kernel, str(tid), sid, stacks, duration, str(ctx.get("source_id", "")), ctx)

static func apply_status(kernel, pid: String, status_id: String, stacks: int, duration_turns: int, source_id: String, ctx: Dictionary = {}) -> bool:
	var state = kernel.state
	if status_id == "" or not state.players.has(pid):
		return false
	var def: Dictionary = kernel.content.get_status(status_id)
	if def.is_empty():
		kernel.warn("未定义状态: " + status_id)
		return false
	var active_card: Dictionary = ctx.get("active_card", ctx.get("card", {}))
	var active_owner := str(ctx.get("active_card_owner", ctx.get("owner_id", "")))
	var card_owns_target := not active_card.is_empty() and active_owner == pid
	var source_ignores_armor := not active_card.is_empty() and bool(kernel.keyword_policy(active_card, ctx, "ignore_armor", false))
	# 状态型霸体/不动由 status flag 提供；卡牌型霸体/不动在本卡结算期间提供同样免疫。
	# 抓取的 ignore_armor 会越过目标的霸体/不动免疫。
	if bool(def.get("hit_state", false)):
		var card_ignores_hit_state := card_owns_target and bool(kernel.keyword_policy(active_card, ctx, "ignore_hit_state", false))
		var target_ignores_hit_state: bool = bool(kernel.status_flag(pid, "ignore_hit_state")) or card_ignores_hit_state
		if target_ignores_hit_state and not source_ignores_armor:
			state.log({"type": "STATUS_BLOCKED", "player": pid, "status": status_id, "reason": "ignore_hit_state"})
			return false
	if str(def.get("control", "")) == "skip":
		# 状态型 ignore_stun 保留眩晕标记，只在 control_of 判定时忽略跳回合；
		# 卡牌型霸体则在本卡结算期间直接阻止眩晕施加。
		var card_ignores_stun := card_owns_target and bool(kernel.keyword_policy(active_card, ctx, "immune_stun", false))
		if card_ignores_stun:
			state.log({"type": "STATUS_BLOCKED", "player": pid, "status": status_id, "reason": "immune_stun"})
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
		existing["duration"] = (maxi(int(existing.get("duration", 0)), duration_turns) if mode != "replace" else duration_turns)
		all[status_id] = existing
	u["statuses"] = all
	state.log({"type": "STATUS", "player": pid, "status": status_id, "stacks": stacks, "duration": duration_turns})
	kernel.emit_event("status_applied", ectx)
	return true

static func _remove_status(kernel, op: Dictionary, ctx: Dictionary) -> void:
	var sid := str(op.get("status", ""))
	var n := int(op.get("stacks", 0))
	for tid in _ids(kernel, op, ctx, "self"):
		remove_status(kernel, str(tid), sid, n)

static func remove_status(kernel, pid: String, status_id: String, n: int = 0) -> void:
	var u: Dictionary = kernel.state.players.get(pid, {})
	if u.is_empty():
		return
	var all: Dictionary = u.get("statuses", {})
	if not all.has(status_id):
		return
	# n > 0 时只减层，减到 0 才移除（幻影这类「每层挡一次」的用法）
	if n > 0 and all.has(status_id):
		var inst: Dictionary = all[status_id]
		inst["stacks"] = int(inst.get("stacks", 1)) - n
		if int(inst["stacks"]) > 0:
			all[status_id] = inst
			u["statuses"] = all
			kernel.state.log({"type": "STATUS_TICK", "player": pid, "status": status_id, "stacks": int(inst["stacks"])})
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
	var active_card: Dictionary = ctx.get("card", {})
	var mode := str(op.get("mode", "dash"))
	if not op.has("mode"):
		if bool(kernel.keyword_policy(active_card, ctx, "teleport", false)):
			mode = "teleport"
		elif bool(kernel.keyword_policy(active_card, ctx, "jump", false)):
			mode = "jump"
		elif bool(kernel.keyword_policy(active_card, ctx, "rush", false)):
			mode = "forward"
		elif bool(kernel.keyword_policy(active_card, ctx, "forward", false)):
			mode = "forward"
		elif bool(kernel.keyword_policy(active_card, ctx, "retreat", false)):
			mode = "backward"
	var steps := maxi(0, int(op.get("distance_max", op.get("distance", 1))))
	var min_steps := maxi(1, int(op.get("distance_min", 1)))
	var deferred := bool(ctx.get("defer_movement", false))
	var participants: Array = ctx.get("movement_participants", [])
	for tid in _ids(kernel, op, ctx, "self"):
		var pid := str(tid)
		if not kernel.state.players.has(pid):
			continue
		var unit: Dictionary = kernel.state.players[pid]
		var flags: Dictionary = unit.get("flags", {})
		var is_teleport := mode == "teleport"
		if not is_teleport and (bool((kernel.control_of(pid) as Dictionary).get("no_move", false)) or bool(flags.get("move_locked", false))):
			kernel.state.log({"type": "MOVE_BLOCKED", "player": pid, "reason": "control_or_intercept"})
			continue
		var movement := BattleMovementScript.new()
		var result: Dictionary = {"ok": false}
		var drag_enabled := mode == "drag" or bool(kernel.keyword_policy(active_card, ctx, "drag", false))
		if drag_enabled:
			var drag_target := str(ctx.get("target_id", ""))
			if drag_target == "" or drag_target == pid:
				drag_target = str(ctx.get("caster_id", ""))
			if drag_target == "" or drag_target == pid or not kernel.state.players.has(drag_target):
				continue
			var target_unit: Dictionary = kernel.state.players[drag_target]
			var target_flags: Dictionary = target_unit.get("flags", {})
			if bool((kernel.control_of(drag_target) as Dictionary).get("no_move", false)) or bool(target_flags.get("move_locked", false)):
				kernel.state.log({"type": "MOVE_BLOCKED", "player": drag_target, "reason": "drag_target_locked"})
				continue
			var drag_direction := Vector2i.ZERO
			var choice: Dictionary = ctx.get("move_choice", {})
			if mode == "dash" and choice.has("to"):
				var choice_cell: Vector2i = kernel.state.cell_of(int(choice["to"]))
				var origin_cell: Vector2i = kernel.state.cell_of(int(unit.get("position", -1)))
				var delta: Vector2i = choice_cell - origin_cell
				if delta.x == 0 or delta.y == 0:
					drag_direction = Vector2i(signi(delta.x), signi(delta.y))
			else:
				var drag_anchor_pos := int(target_unit.get("position", -1))
				var drag_origin_pos := int(unit.get("position", -1))
				var drag_anchor_cell: Vector2i = kernel.state.cell_of(drag_anchor_pos)
				var drag_origin_cell: Vector2i = kernel.state.cell_of(drag_origin_pos)
				drag_direction = Vector2i(signi(drag_anchor_cell.x - drag_origin_cell.x), signi(drag_anchor_cell.y - drag_origin_cell.y))
				if mode == "dash" or mode == "push" or mode == "backward":
					drag_direction = -drag_direction
			if drag_direction == Vector2i.ZERO:
				continue
			var drag_steps := steps
			if bool(kernel.keyword_policy(active_card, ctx, "ranged", false)):
				var attack_range := int(active_card.get("range", 0))
				var traveled: int = kernel.state.distance(int(unit.get("position", -1)), int(target_unit.get("position", -1)))
				drag_steps = maxi(0, attack_range - traveled)
			var pair_intents: Array = movement.preview_drag_pair(kernel.state, pid, drag_target, drag_direction, drag_steps)
			if pair_intents.is_empty():
				continue
			if deferred:
				for pair_intent in pair_intents:
					pair_intent["mode"] = "drag"
					(ctx["movement_intents"] as Array).append(pair_intent)
			else:
				var pair_results: Array = movement.resolve_simultaneous(kernel.state, pair_intents)
				for pair_result in pair_results:
					if not bool(pair_result.get("applied", false)):
						continue
					var moved_id := str(pair_result["pid"])
					kernel.state.log({"type": "MOVE", "player": moved_id, "from": int(pair_result["from"]), "to": int(pair_result["to"]), "mode": "drag"})
					kernel.emit_event("unit_moved", {"source_id": moved_id, "owner_id": moved_id, "target_id": moved_id, "from": int(pair_result["from"]), "to": int(pair_result["to"]), "path": pair_result.get("path", []), "state": kernel.state})
			continue
		if mode == "teleport":
			var teleport_pos := int(op.get("cell", -1))
			if teleport_pos < 0:
				var teleport_target := str(ctx.get("target_id", ""))
				if teleport_target != "" and kernel.state.players.has(teleport_target):
					teleport_pos = int(kernel.state.players[teleport_target].get("position", -1))
			if teleport_pos >= 0:
				var allow_occupied := bool(op.get("allow_occupied", false))
				result = movement.preview_teleport(kernel.state, pid, teleport_pos, allow_occupied) if deferred else movement.teleport(kernel.state, pid, teleport_pos, allow_occupied)
		elif mode == "jump":
			var jump_target := _move_anchor(kernel, op, ctx, pid, mode)
			if jump_target == "" or not kernel.state.players.has(jump_target):
				continue
			var jump_pos := int(kernel.state.players[jump_target].get("position", -1))
			result = movement.preview_teleport(kernel.state, pid, jump_pos, true) if deferred else movement.teleport(kernel.state, pid, jump_pos, true)
		elif (mode == "forward" or mode == "toward") and ctx.get("move_choice", {}) is Dictionary and (ctx.get("move_choice", {}) as Dictionary).has("to"):
			var anchor := _move_anchor(kernel, op, ctx, pid, mode)
			if anchor == "" or not kernel.state.players.has(anchor):
				continue
			var forward_choice_pos := int((ctx["move_choice"] as Dictionary)["to"])
			result = movement.preview_toward_choice(kernel.state, pid, anchor, forward_choice_pos, min_steps, steps) if deferred else movement.move_toward_choice(kernel.state, pid, anchor, forward_choice_pos, min_steps, steps)
		elif mode == "dash" and ctx.get("move_choice", {}) is Dictionary and (ctx.get("move_choice", {}) as Dictionary).has("to"):
			var choice_pos := int((ctx["move_choice"] as Dictionary)["to"])
			result = movement.preview_choice(kernel.state, pid, choice_pos, steps, participants) if deferred else movement.move_to_choice(kernel.state, pid, choice_pos, steps)
		else:
			var anchor := _move_anchor(kernel, op, ctx, pid, mode)
			if anchor == "" or not kernel.state.players.has(anchor):
				continue
			var from_pos := int(unit.get("position", 0))
			var anchor_pos := int(kernel.state.players[anchor].get("position", from_pos))
			var from_cell: Vector2i = kernel.state.cell_of(from_pos)
			var anchor_cell: Vector2i = kernel.state.cell_of(anchor_pos)
			if mode == "forward" and bool(kernel.keyword_policy(active_card, ctx, "ranged", false)) and not bool(kernel.keyword_policy(active_card, ctx, "aimed", false)):
				if from_cell.x != anchor_cell.x and from_cell.y != anchor_cell.y:
					continue
				var line_direction := Vector2i(signi(anchor_cell.x - from_cell.x), signi(anchor_cell.y - from_cell.y))
				result = movement.preview_direction(kernel.state, pid, line_direction, steps, participants) if deferred else movement.move_direction(kernel.state, pid, line_direction, steps)
			elif mode == "forward" or mode == "pull" or mode == "toward":
				result = movement.preview_toward(kernel.state, pid, anchor, steps) if deferred else movement.move_toward(kernel.state, pid, anchor, steps)
			elif mode == "backward":
				if bool(ctx.get("is_reaction", false)):
					var retreat_direction := Vector2i(signi(from_cell.x - anchor_cell.x), signi(from_cell.y - anchor_cell.y))
					result = movement.preview_direction(kernel.state, pid, retreat_direction, steps, participants) if deferred else movement.move_direction(kernel.state, pid, retreat_direction, steps)
				else:
					result = movement.preview_away(kernel.state, pid, anchor, steps) if deferred else movement.move_away(kernel.state, pid, anchor, steps)
			else:
				var direction := Vector2i(signi(anchor_cell.x - from_cell.x), signi(anchor_cell.y - from_cell.y))
				if direction == Vector2i.ZERO:
					continue
				if mode == "dash" or mode == "push":
					direction = -direction
				result = movement.preview_direction(kernel.state, pid, direction, steps, participants) if deferred else movement.move_direction(kernel.state, pid, direction, steps)
		if not bool(result.get("ok", false)):
			continue
		if deferred:
			result["pid"] = pid
			result["mode"] = mode
			(ctx["movement_intents"] as Array).append(result)
			continue
		kernel.state.log({"type": "MOVE", "player": pid, "from": int(result["from"]), "to": int(result["to"]), "mode": mode})
		kernel.emit_event("unit_moved", {
			"source_id": pid, "owner_id": pid, "target_id": pid,
			"from": int(result["from"]), "to": int(result["to"]),
			"path": result.get("path", []), "state": kernel.state
		})


static func _move_anchor(kernel, op: Dictionary, ctx: Dictionary, pid: String, mode: String) -> String:
	var state = kernel.state
	var u: Dictionary = state.players[pid]
	var configured_anchor := str(op.get("anchor", ""))
	if configured_anchor in ["selected", "target"]:
		return str(ctx.get("target_id", ""))
	if configured_anchor in ["self", "owner"]:
		return pid
	if configured_anchor in ["source", "caster"]:
		return str(ctx.get("source_id", ctx.get("caster_id", "")))
	if configured_anchor != "":
		return configured_anchor
	# 击飞/推动：锚点是施放者，远离他
	if mode == "push":
		var pusher := str(ctx.get("source_id", ""))
		if pusher != "" and pusher != pid and state.players.has(pusher) and state.is_alive(pusher):
			return pusher
	# 前进 / 冲刺 / 牵引：优先朝玩家选定的目标
	var picked := str(ctx.get("target_id", ""))
	if picked != "" and picked != pid and state.players.has(picked) and state.is_alive(picked):
		if mode != "pull" and mode != "teleport":
			return picked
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
		var d: int = state.distance(int(u.get("position", 0)), int(state.players[str(e)].get("position", 0)))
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

# 只累加同一个 stat 的固定值（暴击伤害提升这类）
static func _modifier_total(state, pid: String, stat: String, card: Dictionary = {}) -> int:
	if not state.players.has(pid):
		return 0
	var flat := 0
	for mod in state.players[pid].get("modifiers", []):
		# 有限次数修正只在当前卡的快照中生效，不能作为全局常驻值重复套用。
		if mod.has("remaining_uses"):
			continue
		if str(mod.get("stat", "")) == stat and str(mod.get("mode", "add")) != "mul":
			flat += int(mod.get("value", 0))
	var snapshot: Dictionary = card.get("_modifier_snapshot", {})
	for mod in snapshot.get(stat, []):
		if str(mod.get("mode", "add")) != "mul":
			flat += int(mod.get("value", 0))
	return flat


static func _apply_modifiers(state, pid: String, stat: String, value: int, card: Dictionary = {}) -> int:
	if not state.players.has(pid):
		return value
	var flat := 0
	var pct := 1.0
	for mod in state.players[pid].get("modifiers", []):
		# 有限次数修正已经快照到当前卡；留在玩家身上的部分只负责等待后续合格卡牌。
		if mod.has("remaining_uses") or str(mod.get("stat", "")) != stat:
			continue
		if str(mod.get("mode", "add")) == "mul":
			pct *= float(mod.get("value", 1))
		else:
			flat += int(mod.get("value", 0))
	var snapshot: Dictionary = card.get("_modifier_snapshot", {})
	for mod in snapshot.get(stat, []):
		if str(mod.get("mode", "add")) == "mul":
			pct *= float(mod.get("value", 1))
		else:
			flat += int(mod.get("value", 0))
	return int(round(float(value + flat) * pct))
