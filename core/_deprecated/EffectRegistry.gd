extends Node
#
# 【已废弃 · 死代码 · 不要引用】
#
# 这是第一版战斗系统的效果注册表，已经被 core/battle/ 完全取代：
#   伤害/治疗/护盾/状态 → core/battle/BattleOps.gd
#   条件判断           → core/battle/BattleCondition.gd
#   卡牌流转           → core/battle/BattleKernel.gd
#
# 现状：
#   - 不在 project.godot 的 autoload 里，不会被当成单例加载
#   - 全项目无任何 preload / 调用点（可 grep 验证）
#   - 文件内对 RuleEngine.state / RuleEngine.prompt_requested 的引用只是历史残留，
#     不会被执行
#
# 保留原因：仅作数据格式迁移对照。旧卡的 effects 会在 BattleContentDB 加载时
# 自动转换成 ops，不需要看这个文件。
#
# 结论：不要在这里改任何东西；要改战斗规则去 core/battle/。

var handlers: Dictionary = {}
var conditions: Dictionary = {}

func _ready() -> void:
	_register_defaults()

func ensure_ready() -> void:
	if handlers.is_empty():
		_register_defaults()

func execute(effect: Dictionary, ctx: Dictionary) -> void:
	if effect.is_empty():
		return
	var type := str(effect.get("type", ""))
	if effect.has("condition") and not check_condition(effect["condition"], ctx):
		return
	if handlers.has(type):
		handlers[type].call(effect, ctx)
	else:
		push_warning("未实现的效果类型: " + type)

func check_condition(cond: Dictionary, ctx: Dictionary) -> bool:
	if cond.is_empty():
		return true
	var type := str(cond.get("type", ""))
	if conditions.has(type):
		return conditions[type].call(cond, ctx)
	return true

func _register_defaults() -> void:
	handlers["DRAW_CARDS"] = _draw_cards
	handlers["GAIN_ENERGY"] = _gain_energy
	handlers["DEAL_DAMAGE"] = _deal_damage
	handlers["ADD_MODIFIER"] = _add_modifier
	handlers["ADD_RESOURCE"] = _add_resource
	handlers["ADD_STATUS"] = _add_status
	handlers["SET_ASIDE_EXCLUSIVE_CARD"] = _set_aside_exclusive
	handlers["CHOOSE_EFFECT"] = _choose_effect
	handlers["ASK_PLAY_ATTACK"] = _ask_play_attack
	conditions["CARD_HAS_TAG"] = _cond_card_has_tag
	conditions["RESOURCE_AT_LEAST"] = _cond_resource_at_least
	conditions["TARGET_IN_RANGE"] = _cond_target_in_range

func _player_id(ctx: Dictionary, target: String) -> String:
	if target == "SELF":
		return str(ctx.get("source_player", ""))
	if target == "OTHER_ALLY":
		var state = RuleEngine.state
		var source := str(ctx.get("source_player", ""))
		if state != null and state.players.has(source):
			var team = state.players[source].get("team", 0)
			for pid in state.players.keys():
				if pid != source and state.players[pid].get("team", 0) == team:
					return str(pid)
		return source
	return str(ctx.get("target_player", ctx.get("source_player", "")))

func _draw_cards(effect: Dictionary, ctx: Dictionary) -> void:
	var pid := _player_id(ctx, str(effect.get("target", "SELF")))
	var amount := int(effect.get("amount", 1))
	if RuleEngine.state != null:
		RuleEngine.state.draw(pid, amount)

func _gain_energy(effect: Dictionary, ctx: Dictionary) -> void:
	var pid := _player_id(ctx, str(effect.get("target", "SELF")))
	var amount := int(effect.get("amount", 0))
	var state = RuleEngine.state
	if state != null and state.players.has(pid):
		state.players[pid]["energy"] = int(state.players[pid].get("energy", 0)) + amount

func _deal_damage(effect: Dictionary, ctx: Dictionary) -> void:
	var target := _player_id(ctx, "SELECTED")
	var source := str(ctx.get("source_player", ""))
	var amount := int(effect.get("amount", 0))
	var state = RuleEngine.state
	if state == null or not state.players.has(target):
		return
	var bonus := 0
	if state.players.has(source):
		for mod in state.players[source].get("modifiers", []):
			if mod.get("stat", "") == "final_damage":
				bonus += int(mod.get("amount", 0))
	var final_amount: int = maxi(0, amount + bonus)
	state.players[target]["hp"] = int(state.players[target].get("hp", 0)) - final_amount
	if int(state.players[target]["hp"]) <= 0:
		RuleEngine.game_over.emit(source)

func _add_modifier(effect: Dictionary, ctx: Dictionary) -> void:
	var pid := _player_id(ctx, str(effect.get("target", "SELF")))
	var state = RuleEngine.state
	if state == null or not state.players.has(pid):
		return
	state.players[pid]["modifiers"].append({
		"stat": str(effect.get("stat", "")),
		"amount": int(effect.get("amount", 0)),
		"windows": int(effect.get("duration_windows", 1))
	})

func _add_resource(effect: Dictionary, ctx: Dictionary) -> void:
	var pid := _player_id(ctx, str(effect.get("target", "SELF")))
	var resource := str(effect.get("resource", ""))
	var amount := int(effect.get("amount", 0))
	var state = RuleEngine.state
	if state == null or not state.players.has(pid):
		return
	var res: Dictionary = state.players[pid].get("resources", {})
	res[resource] = int(res.get(resource, 0)) + amount
	state.players[pid]["resources"] = res

func _add_status(effect: Dictionary, ctx: Dictionary) -> void:
	var pid := _player_id(ctx, str(effect.get("target", "SELF")))
	var status := str(effect.get("status", ""))
	var windows := int(effect.get("duration_windows", 1))
	var state = RuleEngine.state
	if state == null or not state.players.has(pid):
		return
	state.players[pid]["statuses"][status] = windows

func _set_aside_exclusive(effect: Dictionary, ctx: Dictionary) -> void:
	var pid := _player_id(ctx, "SELF")
	var state = RuleEngine.state
	if state == null or not state.players.has(pid):
		return
	var char_def := GameRegistry.get_character(str(state.players[pid].get("character_id", "")))
	var exclusive: Array = char_def.get("exclusive_cards", [])
	var hand: Array = state.players[pid].get("hand", [])
	var max_count := int(effect.get("max", 1))
	var moved := 0
	for card_id in hand.duplicate():
		if moved >= max_count:
			break
		if exclusive.has(card_id):
			hand.erase(card_id)
			state.players[pid]["set_aside"].append(card_id)
			moved += 1

func _choose_effect(effect: Dictionary, ctx: Dictionary) -> void:
	var options: Array = effect.get("options", [])
	if options.is_empty():
		return
	if options.size() == 1:
		execute(options[0], ctx)
		return
	var prompt := {
		"type": "CHOOSE_OPTION",
		"text": "选择一个效果：",
		"options": options
	}
	RuleEngine.prompt_requested.emit(prompt, Callable(self, "_on_choose_effect").bind(options, ctx))

func _on_choose_effect(choice: Dictionary, options: Array, ctx: Dictionary) -> void:
	var idx := int(choice.get("index", 0))
	if idx >= 0 and idx < options.size():
		execute(options[idx], ctx)

func _ask_play_attack(effect: Dictionary, ctx: Dictionary) -> void:
	var prompt := {
		"type": "YES_NO",
		"text": "是否特殊打出一张1-2级专属攻击卡？"
	}
	RuleEngine.prompt_requested.emit(prompt, Callable(self, "_on_ask_play_attack").bind(ctx))

func _on_ask_play_attack(choice: Dictionary, ctx: Dictionary) -> void:
	if bool(choice.get("accepted", false)):
		execute({"type": "DEAL_DAMAGE", "amount": 3, "target": "SELECTED"}, ctx)

func _cond_card_has_tag(cond: Dictionary, ctx: Dictionary) -> bool:
	var card: Dictionary = ctx.get("card", {})
	var tags: Array = card.get("tags", [])
	return tags.has(str(cond.get("tag", "")))

func _cond_resource_at_least(cond: Dictionary, ctx: Dictionary) -> bool:
	var pid := _player_id(ctx, "SELF")
	var state = RuleEngine.state
	if state == null or not state.players.has(pid):
		return false
	var res: Dictionary = state.players[pid].get("resources", {})
	return int(res.get(str(cond.get("resource", "")), 0)) >= int(cond.get("amount", 0))

func _cond_target_in_range(cond: Dictionary, ctx: Dictionary) -> bool:
	var state = RuleEngine.state
	if state == null:
		return false
	var source := str(ctx.get("source_player", ""))
	var target := str(ctx.get("target_player", ""))
	if not state.players.has(source) or not state.players.has(target):
		return false
	var distance := absi(int(state.players[source].get("position", 0)) - int(state.players[target].get("position", 0)))
	return distance <= int(cond.get("value", 0))
