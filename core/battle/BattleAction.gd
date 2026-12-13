extends RefCounted
class_name BattleAction
#
# 行动入口控制器：只调度受信任的战斗行动，不维护第二份状态。

var kernel = null

func setup(p_kernel) -> void:
	kernel = p_kernel

func can_act(player_id: String) -> bool:
	var state = kernel.state
	if state == null or not kernel.is_running():
		return false
	if state.phase != "ACTION" or not state.is_alive(player_id):
		return false
	if kernel.rules.strict_turn and player_id != state.current_player_id():
		return false
	return true

func submit(action: Dictionary) -> bool:
	if kernel.state == null:
		return false
	var player_id := str(action.get("player", ""))
	if player_id == "":
		return false
	match str(action.get("type", "")):
		"PLAY_CARD":
			return kernel.play_card(player_id, str(action.get("card", "")), str(action.get("target", "")))
		"END_TURN":
			return kernel.end_turn(player_id)
		"CHARGE":
			return kernel.charge(player_id)
		"MULLIGAN":
			return kernel.mulligan(player_id, action.get("indices", [])) > 0
		_:
			# DRAW / CONCEDE 属于服务器管理动作，不允许通过普通客户端行动入口提交。
			return false
