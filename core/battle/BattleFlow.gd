extends RefCounted
class_name BattleFlow
#
# 回合与阶段流程控制器。
# 不持有独立战斗数据；所有读写都通过同一个 BattleKernel.state 完成。

var kernel = null

func setup(p_kernel) -> void:
	kernel = p_kernel

func begin_turn(uid: String, do_draw: bool = true) -> void:
	var state = kernel.state
	if state == null or not state.is_alive(uid):
		return
	if state.is_clone(uid):
		var nxt0: Dictionary = kernel._next_alive(uid)
		if str(nxt0.get("id", "")) != "":
			kernel.begin_turn(str(nxt0["id"]))
		return
	state.turn_index = state.order.find(uid)
	state.phase = "ACTION"
	var ctrl: Dictionary = kernel.control_of(uid)
	if bool(ctrl.get("skip", false)):
		state.log({"type": "TURN_SKIPPED", "player": uid, "reason": str(ctrl.get("skip_reason", "stun"))})
		kernel._tick_unit(uid)
		kernel.end_turn(uid)
		return
	var unit: Dictionary = state.players[uid]
	var regen: int = energy_regen_for(uid)
	if regen > 0:
		BattleOps.grant_energy(kernel, uid, regen)
	unit["limits"]["turn"] = {}
	unit["move_points"] = maxi(0, kernel.rules.move_points_per_turn)
	unit["move_remaining"] = maxi(0, kernel.rules.move_points_per_turn)
	(unit["limits"]["turn"] as Dictionary)["charge_window_open"] = true
	if do_draw and kernel.rules.draw_per_turn > 0:
		state.draw(uid, kernel.rules.draw_per_turn)
	state.log({"type": "TURN_START", "player": uid})
	kernel.emit_event("turn_start", {"source_id": uid, "owner_id": uid, "target_id": uid})
	if not state.is_alive(uid):
		kernel.end_turn(uid)
		return
	kernel._tick_unit(uid)

func energy_regen_for(pid: String) -> int:
	var state = kernel.state
	if state == null:
		return kernel.rules.energy_regen
	var def: Dictionary = kernel.content.get_weather(state.weather) if kernel.content != null else {}
	if def.has("energy_regen"):
		return maxi(0, int(def["energy_regen"]))
	return maxi(0, kernel.rules.energy_regen)

func end_turn(pid: String) -> bool:
	var state = kernel.state
	if state == null or not kernel.is_running():
		return false
	if state.phase != "ACTION" or kernel._resolving > 0:
		return false
	if kernel.rules.strict_turn and pid != state.current_player_id():
		return false
	if state.is_alive(pid):
		state.log({"type": "TURN_END", "player": pid})
		kernel.emit_event("turn_end", {"source_id": pid, "owner_id": pid, "target_id": pid})
	if kernel._ended:
		return true
	var nxt: Dictionary = kernel._next_alive(pid)
	if str(nxt.get("id", "")) == "":
		return true
	if bool(nxt.get("wrapped", false)):
		kernel.emit_event("round_end", {"source_id": pid, "owner_id": pid, "target_id": pid})
		kernel._tick_aid_cooldowns()
		state.round += 1
		state.draw_weather(kernel.content.weather_names)
		for alive in state.alive_ids():
			state.players[str(alive)]["limits"]["round"] = {}
		kernel._run_weather_hooks("round_start")
		kernel.emit_event("round_start", {"source_id": str(nxt["id"]), "owner_id": str(nxt["id"])})
		if state.round > kernel.rules.max_rounds:
			kernel._finish(-1)
			return true
	kernel.begin_turn(str(nxt["id"]))
	kernel.changed.emit()
	return true
