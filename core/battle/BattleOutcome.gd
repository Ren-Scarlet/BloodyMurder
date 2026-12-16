extends RefCounted
class_name BattleOutcome
#
# 战斗结果服务：统一处理濒死、毅力消耗、击败记录与胜负判定。
# 不持有状态副本；通过唯一 BattleKernel 读写 BattleState 并派发事件。
#
var kernel = null

func setup(p_kernel) -> void:
	kernel = p_kernel

func check_death(pid: String, killer_id: String = "", opts: Dictionary = {}) -> void:
	if kernel == null or kernel.state == null or not kernel.state.players.has(pid):
		return
	var state = kernel.state
	var unit: Dictionary = state.players[pid]
	if not bool(unit.get("alive", false)) or int(unit.get("hp", 0)) > 0:
		return
	if kernel.is_temporarily_undefeatable(pid):
		unit["hp"] = 0
		kernel.defer_death(pid, killer_id, opts)
		state.log({"type": "DEATH_DEFERRED", "player": pid, "killer": killer_id})
		return
	if bool((unit.get("flags", {}) as Dictionary).get("unbeatable", false)):
		unit["hp"] = 0
		state.log({"type": "UNBEATABLE", "player": pid})
		return
	var death_ctx := {
		"source_id": killer_id, "owner_id": pid, "target_id": pid,
		"execute": bool(opts.get("execute", false)),
		"card": kernel.current_card(), "active_card": kernel.current_card(),
		"state": state
	}
	kernel.emit_event("before_death", death_ctx)
	if not bool(death_ctx.get("execute", false)):
		var survive_status := _survive_charge(pid)
		if survive_status != "":
			_consume_one_stack(pid, survive_status)
			unit["hp"] = 0
			state.log({"type": "RESOLVE_KEEP", "player": pid, "status": survive_status})
			return
	unit["alive"] = false
	unit["hp"] = 0
	unit["statuses"] = {}
	unit["modifiers"] = []
	if killer_id != "" and state.players.has(killer_id) and killer_id != pid:
		state.players[killer_id]["wins"] = int(state.players[killer_id].get("wins", 0)) + 1
	state.log({"type": "UNIT_KILLED", "player": killer_id, "target": pid})
	kernel.emit_event("unit_killed", {
		"source_id": killer_id, "owner_id": pid, "target_id": pid,
		"killer": killer_id, "victim": pid
	})
	check_win()

func _survive_charge(pid: String) -> String:
	if not kernel.state.players.has(pid):
		return ""
	var statuses: Dictionary = kernel.state.players[pid].get("statuses", {})
	for status_id in statuses.keys():
		var definition: Dictionary = kernel.content.get_status(str(status_id))
		if bool(definition.get("survive", false)) and int((statuses[status_id] as Dictionary).get("stacks", 0)) > 0:
			return str(status_id)
	return ""

func _consume_one_stack(pid: String, status_id: String) -> void:
	var statuses: Dictionary = kernel.state.players[pid].get("statuses", {})
	if not statuses.has(status_id):
		return
	var instance: Dictionary = statuses[status_id]
	instance["stacks"] = int(instance.get("stacks", 0)) - 1
	if int(instance["stacks"]) <= 0:
		statuses.erase(status_id)
	kernel.state.players[pid]["statuses"] = statuses

func check_win() -> void:
	if kernel == null or kernel._ended or kernel.state == null:
		return
	var state = kernel.state
	var alive: Array = state.alive_ids()
	if alive.is_empty():
		kernel._finish(-1)
		return
	if kernel.rules.win_by_team:
		var teams: Dictionary = {}
		for pid in alive:
			teams[state.team_of(str(pid))] = true
		if teams.size() <= 1:
			kernel._finish(int(teams.keys()[0]))
			return
	else:
		for pid in alive:
			if int(state.players[str(pid)].get("wins", 0)) >= kernel.rules.kills_to_win:
				kernel._finish(state.team_of(str(pid)))
				return
	if state.round > kernel.rules.max_rounds:
		kernel._finish(-1)
