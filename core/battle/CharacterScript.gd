extends RefCounted
class_name CharacterScript
#
# 角色脚本基类：给「数据写不出来的独特机制」留的口子。
#
# 约定：
# - 每个单位一份脚本实例，可以存自己的状态到 unit["script_state"]。
# - 不要直接改别的单位数据，统一走 api（BattleKernel）的方法，保证事件、日志、死亡判定都触发。
# - 脚本只处理自己角色的逻辑；通用效果优先写成 data/traits.json 里的数据特质。
#
# 可用钩子（方法名固定，按需实现，不用全写）：
#   on_event(event: String, ctx: Dictionary)
#   on_battle_start(ctx) / on_turn_start(ctx) / on_turn_end(ctx)
#   on_before_damage(ctx) / on_modify_damage(ctx) / on_after_damage(ctx)
#   on_card_played(ctx) / on_unit_killed(ctx)
# 另外可以用 ops 里的 {"op":"script","hook":"my_hook"} 调到任意自定义方法（签名 func(ctx)）。

var api = null
var unit_id: String = ""

func setup(kernel, pid: String) -> void:
	api = kernel
	unit_id = pid

func on_event(_event: String, _ctx: Dictionary) -> void:
	pass

func call_hook(hook: String, ctx: Dictionary) -> void:
	if has_method(hook):
		call(hook, ctx)

func state() -> Dictionary:
	if api == null or api.state == null:
		return {}
	return api.state.players.get(unit_id, {})

func set_flag(key: String, value) -> void:
	var u := state()
	if u.is_empty():
		return
	if not u.has("script_state"):
		u["script_state"] = {}
	u["script_state"][key] = value

func get_flag(key: String, default_value = null):
	var u := state()
	if u.is_empty():
		return default_value
	return (u.get("script_state", {}) as Dictionary).get(key, default_value)
