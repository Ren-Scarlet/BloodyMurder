extends Node

signal state_changed(state: Dictionary)
signal prompt_requested(prompt: Dictionary, callback: Callable)
signal game_over(winner_id: String)

var state: GameState
var _pending: Dictionary = {}
var _responders: Array[String] = []
var _response_index: int = 0
var _ability_uses: Dictionary = {}

# 框架阶段：默认跳过响应窗口，让「出牌→结算→刷新」闭环顺畅。
# 接入完整响应/连锁规则时，把此项设为 false。
var enable_response_window: bool = false

func _ready() -> void:
	GameRegistry.loaded.connect(_on_registry_loaded)
	if not GameRegistry.cards.is_empty():
		_on_registry_loaded()

func _on_registry_loaded() -> void:
	EffectRegistry.ensure_ready()

func start_game(player_specs: Array) -> void:
	state = GameState.new()
	_ability_uses.clear()
	for spec in player_specs:
		state.add_player(
			str(spec["id"]),
			str(spec["character_id"]),
			int(spec.get("team", 0)),
			str(spec.get("name", spec["id"]))
		)
	var pool: Array = GameRegistry.all_card_ids()
	state.deck.clear()
	# 补足牌库：示例卡池很小，循环装填到足够 4 人抽牌+调度（每人 6 张）。
	var need: int = maxi(60, player_specs.size() * 12)
	while state.deck.size() < need:
		for card_id in pool:
			state.deck.append(str(card_id))
		if pool.is_empty():
			state.deck.append("attack_boost")
	state.shuffle_deck()
	for pid in state.player_ids():
		state.draw(pid, 6)
	# 开局天气：每回合开始抽一张，游戏开始时先抽第一张
	state.draw_weather()
	var first := state.current_player_id()
	if state.players.has(first):
		state.players[first]["energy"] = 4
	_emit_trigger("ON_GAME_START", {"source_player": first})
	emit_state()

# 游戏开始时的手牌调度：把选中的手牌放到一旁，抽等量，再洗回。
func mulligan(player_id: String, discard_indices: Array) -> int:
	if state == null:
		return 0
	var count := state.mulligan(player_id, discard_indices)
	if count > 0:
		state.action_log.append({
			"type": "MULLIGAN",
			"player": player_id,
			"count": count,
			"round": state.round
		})
		emit_state()
	return count

func play_card(player_id: String, card_id: String, target_id: String = "") -> bool:
	if state == null:
		return false
	var card := GameRegistry.get_card(card_id)
	if card.is_empty() or not state.players.has(player_id):
		return false
	var p: Dictionary = state.players[player_id]
	var cost := int(card.get("cost", 0))
	if int(p.get("energy", 0)) < cost or not p["hand"].has(card_id):
		return false
	state.spend_energy(player_id, cost)
	p["hand"].erase(card_id)
	p["discard"].append(card_id)
	state.action_log.append({
		"type": "PLAY_CARD",
		"player": player_id,
		"card": card_id,
		"target": target_id,
		"round": state.round
	})
	var ctx := {
		"source_player": player_id,
		"target_player": target_id,
		"card": card
	}
	_emit_trigger("ON_CARD_PLAYED", ctx)
	if enable_response_window:
		_open_response_window(player_id, card, target_id)
	else:
		_pending = {
			"source_player": player_id,
			"card": card,
			"target_player": target_id,
			"responses": []
		}
		_resolve_pending()
	return true

func end_turn(player_id: String) -> void:
	if state == null or player_id != state.current_player_id():
		return
	var ids := state.player_ids()
	var idx := ids.find(player_id)
	state.current_player_index = (idx + 1) % ids.size()
	var is_new_round := state.current_player_index == 0
	if is_new_round:
		state.round += 1
		_emit_trigger("ON_ROUND_END", {"source_player": player_id})
		# 每回合开始抽取新天气
		state.draw_weather()
		var next := state.current_player_id()
		state.draw(next, 1)
		if state.players.has(next):
			var level := int(state.players[next].get("level", 1))
			state.players[next]["energy"] = 3 + level
	_tick_modifiers()
	emit_state()

func emit_state() -> void:
	if state != null:
		state_changed.emit(state.serialize())

func apply_state(data: Dictionary) -> void:
	if state == null:
		state = GameState.new()
	state.deserialize(data)
	emit_state()

func apply_network_action(action: Dictionary) -> void:
	var type := str(action.get("type", ""))
	if type == "PLAY_CARD":
		play_card(
			str(action.get("player", "")),
			str(action.get("card", "")),
			str(action.get("target", ""))
		)
	elif type == "END_TURN":
		end_turn(str(action.get("player", "")))
	elif type == "DRAW":
		if state != null:
			state.draw(str(action.get("player", "")), int(action.get("count", 1)))
			emit_state()

func _open_response_window(source_pid: String, card: Dictionary, target_id: String) -> void:
	_pending = {
		"source_player": source_pid,
		"card": card,
		"target_player": target_id,
		"responses": []
	}
	_responders.clear()
	for pid in state.player_ids():
		if pid != source_pid:
			_responders.append(str(pid))
	_response_index = 0
	_ask_next_response()

func _ask_next_response() -> void:
	if _response_index >= _responders.size():
		_resolve_pending()
		return
	var responder := _responders[_response_index]
	var card_name := str(_pending.get("card", {}).get("name", ""))
	var prompt := {
		"type": "YES_NO",
		"text": "玩家 %s 是否响应「%s」？" % [responder, card_name],
		"player_id": responder
	}
	prompt_requested.emit(prompt, Callable(self, "_on_response"))

func _on_response(choice: Dictionary) -> void:
	if _response_index >= _responders.size():
		return
	var responder := _responders[_response_index]
	if bool(choice.get("accepted", false)):
		var cid := str(choice.get("card_id", "attack_boost"))
		if state != null and state.players.has(responder) and state.players[responder]["hand"].has(cid):
			state.players[responder]["hand"].erase(cid)
			state.players[responder]["discard"].append(cid)
			_pending["responses"].append({"player_id": responder, "card_id": cid})
			_emit_trigger("ON_INTERVENE", {"source_player": responder})
	_response_index += 1
	_ask_next_response()

func _resolve_pending() -> void:
	if _pending.is_empty():
		return
	var ctx := {
		"source_player": _pending.get("source_player", ""),
		"target_player": _pending.get("target_player", ""),
		"card": _pending.get("card", {})
	}
	var effects: Array = ctx["card"].get("effects", [])
	for effect in effects:
		EffectRegistry.execute(effect, ctx)
	_pending.clear()
	emit_state()

func _emit_trigger(trigger: String, base_ctx: Dictionary) -> void:
	if state == null:
		return
	for pid in state.player_ids():
		var char_def := GameRegistry.get_character(str(state.players[pid].get("character_id", "")))
		for ability_id in char_def.get("passives", []):
			var ability := GameRegistry.get_ability(str(ability_id))
			if str(ability.get("trigger", "")) != trigger:
				continue
			var key := "%d:%s" % [state.round, str(ability_id)]
			var limit := int(ability.get("limits", {}).get("per_round", 0))
			var used := int(_ability_uses.get(key, 0))
			if limit > 0 and used >= limit:
				continue
			var ctx := base_ctx.duplicate(true)
			ctx["source_player"] = str(pid)
			var ok := true
			for cond in ability.get("conditions", []):
				if not EffectRegistry.check_condition(cond, ctx):
					ok = false
					break
			if not ok:
				continue
			_ability_uses[key] = used + 1
			for effect in ability.get("effects", []):
				EffectRegistry.execute(effect, ctx)

func _tick_modifiers() -> void:
	if state == null:
		return
	for pid in state.player_ids():
		var kept := []
		for mod in state.players[pid].get("modifiers", []):
			var windows := int(mod.get("windows", 0)) - 1
			if windows > 0:
				mod["windows"] = windows
				kept.append(mod)
		state.players[pid]["modifiers"] = kept
