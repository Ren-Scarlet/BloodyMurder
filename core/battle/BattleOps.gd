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

