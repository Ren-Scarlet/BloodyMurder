extends RefCounted
class_name BattleKernel
#
# 战斗内核：动作流水线 + 事件派发 + 胜负判定。
#
# 刻意不引用任何 autoload，方便无头测试和服务器复用。
# 表现层通过 setup / start / submit 驱动它，通过 state.serialize() 读它。

signal changed
signal battle_ended(winner_team: int)

var content = null          # BattleContentDB
var rules: BattleRules = BattleRules.new()
var state: BattleState = null
var prompt_handler: Callable = Callable()

var _scripts: Dictionary = {}     # unit_id -> CharacterScript
var _card_stack: Array = []
var _running: bool = false
var _ended: bool = false
var _warnings: Array = []

func setup(p_content, p_rules: BattleRules = null) -> void:
	content = p_content
	rules = p_rules if p_rules != null else BattleRules.new()

# ---------------------------------------------------------------- 开局

func start(players: Array, deck_pool: Array = [], p_seed: int = 0) -> bool:
	if content == null:
		warn("BattleKernel 未注入内容库")
		return false
	state = BattleState.new(p_seed)
	_scripts.clear()
	_card_stack.clear()
	_running = true
	_ended = false
	_warnings.clear()

	var spec_map: Dictionary = {}
	for spec in players:
		if not (spec is Dictionary):
			continue
		var char_id := str(spec.get("character_id", ""))
		var char_def: Dictionary = content.get_character(char_id)
		if char_def.is_empty():
			warn("角色数据不存在: " + char_id)
			continue
		var uid := str(spec.get("id", "p%d" % (state.order.size() + 1)))
		state.add_player(uid, char_id, int(spec.get("team", 0)), str(spec.get("name", uid)), char_def)
		if spec.has("position"):
			state.players[uid]["position"] = int(spec["position"])
		spec_map[uid] = spec
		_init_script(uid, char_def)

	if state.order.size() < 1:
		warn("没有可用角色，战斗无法开始")
		_running = false
		return false

	_assign_positions(spec_map)
	for uid in state.order:
		_build_deck(str(uid), spec_map.get(str(uid), {}).get("deck", []), deck_pool)
	for uid in state.order:
		state.draw(str(uid), rules.starting_hand)
	state.draw_weather(content.weather_names)
	state.log({"type": "GAME_START", "player": str(state.order[0]), "text": "对局开始"})
	emit_event("battle_start", {"source_id": str(state.order[0]), "owner_id": str(state.order[0])})
	begin_turn(str(state.order[0]), false)
	changed.emit()
	return true

func _assign_positions(spec_map: Dictionary) -> void:
	var n := state.order.size()
	var taken: Dictionary = {}
	for i in range(n):
		var uid := str(state.order[i])
		var spec: Dictionary = spec_map.get(uid, {})
		if spec.has("position"):
			taken[int(state.players[uid]["position"])] = true
	for i in range(n):
		var uid := str(state.order[i])
		var u: Dictionary = state.players[uid]
		var spec: Dictionary = spec_map.get(uid, {})
		if spec.has("position"):
			continue
		# 没有显式位置：沿中线均匀铺开，互不重叠
		var cell := Vector2i.ZERO
		if n <= 1:
			cell = Vector2i(int(state.cols / 2), int(state.rows / 2))
		else:
			var x := int(round(2.0 + float(i) * float(state.cols - 5) / float(n - 1)))
			var y := int(state.rows / 2) + (i % 2) * 2 - 1
			cell = Vector2i(clampi(x, 0, state.cols - 1), clampi(y, 0, state.rows - 1))
		var pos := state.pos_of(cell)
		if taken.has(pos):
			pos = state.nearest_free_cell(pos, pos)
		u["position"] = pos
		taken[pos] = true

func _build_deck(uid: String, deck: Array, pool: Array) -> void:
	var u: Dictionary = state.players[uid]
	var cards: Array = []
	if not deck.is_empty():
		for cid in deck:
			cards.append(str(cid))
	else:
		var i := 0
		while cards.size() < rules.fill_deck_size:
			if pool.is_empty():
				break
			cards.append(str(pool[i % pool.size()]))
			i += 1
	u["deck"] = cards
	state.shuffle(u["deck"])

func _init_script(uid: String, char_def: Dictionary) -> void:
	var path := str(char_def.get("_script_path", ""))
	if path == "":
		return
	if not ResourceLoader.exists(path):
		warn("角色脚本不存在: " + path)
		return
	var res = load(path)
	if res == null:
		warn("角色脚本加载失败: " + path)
		return
	var inst = res.new()
	if inst is CharacterScript:
		inst.setup(self, uid)
		_scripts[uid] = inst
	else:
		warn("角色脚本必须 extends CharacterScript: " + path)

# ---------------------------------------------------------------- 回合流程

func begin_turn(uid: String, do_draw: bool = true) -> void:
	if not state.is_alive(uid):
		return
	state.turn_index = state.order.find(uid)
	var u: Dictionary = state.players[uid]
	u["energy"] = int(u.get("max_energy", rules.energy_for(int(u.get("level", 1)))))
	u["limits"]["turn"] = {}
	state.phase = "ACTION"
	if do_draw and rules.draw_per_turn > 0:
		state.draw(uid, rules.draw_per_turn)
	state.log({"type": "TURN_START", "player": uid})
	emit_event("turn_start", {"source_id": uid, "owner_id": uid, "target_id": uid})

func end_turn(pid: String) -> bool:
	if not _can_act(pid):
		return false
	state.log({"type": "TURN_END", "player": pid})
	emit_event("turn_end", {"source_id": pid, "owner_id": pid, "target_id": pid})
	_tick_unit(pid)
	if _ended:
		return true
	var nxt := _next_alive(pid)
	if str(nxt.get("id", "")) == "":
		return true
	if bool(nxt.get("wrapped", false)):
		emit_event("round_end", {"source_id": pid, "owner_id": pid, "target_id": pid})
		state.round += 1
		state.draw_weather(content.weather_names)
		for alive in state.alive_ids():
			state.players[str(alive)]["limits"]["round"] = {}
		emit_event("round_start", {"source_id": str(nxt["id"]), "owner_id": str(nxt["id"])})
	begin_turn(str(nxt["id"]))
	changed.emit()
	return true

func _next_alive(pid: String) -> Dictionary:
	var idx := state.order.find(pid)
	if idx < 0:
		return {"id": "", "wrapped": false}
	var n := state.order.size()
	for off in range(1, n + 1):
		var i := (idx + off) % n
		var cand := str(state.order[i])
		if state.is_alive(cand):
			return {"id": cand, "wrapped": i <= idx}
	return {"id": "", "wrapped": true}

func _tick_unit(pid: String) -> void:
	if not state.players.has(pid):
		return
	var u: Dictionary = state.players[pid]
	var statuses: Dictionary = u.get("statuses", {})
	for sid in statuses.keys():
		var s: Dictionary = statuses[sid]
		s["duration"] = int(s.get("duration", 0)) - 1
		if int(s["duration"]) <= 0:
			statuses.erase(sid)
			state.log({"type": "STATUS_END", "player": pid, "status": str(sid)})
			emit_event("status_expired", {"source_id": pid, "owner_id": pid, "target_id": pid, "status": str(sid)})
		else:
			statuses[sid] = s
	u["statuses"] = statuses
	var kept: Array = []
	for mod in u.get("modifiers", []):
		var d := int(mod.get("duration_turns", 0)) - 1
		if d > 0:
			mod["duration_turns"] = d
			kept.append(mod)
	u["modifiers"] = kept

# ---------------------------------------------------------------- 出牌

func play_card(pid: String, card_id: String, target_id: String = "") -> bool:
	if not _can_act(pid):
		return false
	var u: Dictionary = state.players[pid]
	if not (u.get("hand", []) as Array).has(card_id):
		return false
	var card: Dictionary = content.get_card(card_id)
	if card.is_empty():
		warn("卡牌不存在: " + card_id)
		return false
	var cost := int(card.get("cost", 0))
	if int(u.get("energy", 0)) < cost:
		return false

	var ctx := {
		"source_id": pid,
		"owner_id": pid,
		"target_id": target_id,
		"card": card,
		"state": state
	}
	var targets: Array = resolve_targets(card.get("target", "self"), ctx)
	var needs_target := _card_needs_target(card)
	if needs_target and targets.is_empty():
		return false
	if target_id != "" and not targets.has(target_id):
		return false
	ctx["targets"] = targets

	u["energy"] = int(u.get("energy", 0)) - cost
	(u["hand"] as Array).erase(card_id)
	(u["discard"] as Array).append(card_id)
	state.log({"type": "PLAY_CARD", "player": pid, "card": card_id, "target": target_id})

	_card_stack.append(card)
	emit_event("card_played", ctx)
	if _card_is_exclusive(pid, card):
		emit_event("exclusive_card_played", ctx)
	if bool(ctx.get("cancelled", false)):
		emit_event("card_cancelled", ctx)
		_card_stack.pop_back()
		changed.emit()
		return true
	for op in card.get("ops", []):
		if op is Dictionary:
			BattleOps.exec(self, op, ctx)
	emit_event("card_resolved", ctx)
	_card_stack.pop_back()
	changed.emit()
	return true

func _card_needs_target(card: Dictionary) -> bool:
	var sel = card.get("target", "self")
	if sel is Dictionary:
		var side := str(sel.get("side", "any"))
		return side != "self"
	return str(sel) in ["selected", "target", "enemy", "other_ally", "all_enemies", "random_enemy", "nearest_enemy", "any_enemy"]

func _card_is_exclusive(pid: String, card: Dictionary) -> bool:
	var u: Dictionary = state.players.get(pid, {})
	var char_def: Dictionary = content.get_character(str(u.get("character_id", "")))
	if (char_def.get("exclusive_cards", []) as Array).has(str(card.get("id", ""))):
		return true
	return (card.get("tags", []) as Array).has("专属")

func mulligan(pid: String, indices: Array) -> int:
	if state == null:
		return 0
	var count := state.mulligan(pid, indices)
	if count > 0:
		state.log({"type": "MULLIGAN", "player": pid, "count": count})
		changed.emit()
	return count

# ---------------------------------------------------------------- 事件

func emit_event(event: String, ctx: Dictionary) -> void:
	if state == null:
		return
	ctx["event"] = event
	ctx["state"] = state
	ctx["api"] = self
	if not ctx.has("owner_id"):
		ctx["owner_id"] = str(ctx.get("source_id", ""))
	var entries: Array = []
	var n := 0
	for pid in state.order:
		var uid := str(pid)
		if not state.is_alive(uid):
			continue
		var u: Dictionary = state.players[uid]
		# 数据特质
		for tid in u.get("traits", []):
			var tdef: Dictionary = content.get_trait(str(tid))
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
			var sdef: Dictionary = content.get_status(str(sid))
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
		if _scripts.has(uid):
			entries.append({"prio": 10, "order": n, "kind": "script", "uid": uid, "script": _scripts[uid]})
			n += 1
	entries.sort_custom(func(a, b):
		if int(a["prio"]) == int(b["prio"]):
			return int(a["order"]) < int(b["order"])
		return int(a["prio"]) > int(b["prio"])
	)
	for e in entries:
		if _ended:
			return
		if str(e["kind"]) == "script":
			var scr = e["script"]
			if scr != null and scr.has_method("on_event"):
				scr.on_event(event, ctx)
		else:
			_run_hook(e, ctx)

func _run_hook(entry: Dictionary, ctx: Dictionary) -> void:
	var hook: Dictionary = entry["hook"]
	if hook.has("when") and not check(hook["when"], ctx):
		return
	if hook.has("limits") and not _consume_limit(str(entry["uid"]), str(entry["key"]), hook["limits"]):
		return
	var prev_owner := str(ctx.get("owner_id", ""))
	ctx["owner_id"] = str(entry["uid"])
	for op in hook.get("do", []):
		if op is Dictionary:
			BattleOps.exec(self, op, ctx)
	ctx["owner_id"] = prev_owner

func _consume_limit(uid: String, key: String, limits: Dictionary) -> bool:
	if limits.is_empty() or not state.players.has(uid):
		return true
	var u: Dictionary = state.players[uid]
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

# ---------------------------------------------------------------- 查询 / 工具

func resolve_targets(selector, ctx: Dictionary) -> Array:
	if state == null:
		return []
	ctx["state"] = state
	return BattleTarget.resolve(state, content, self, selector, ctx)

func check(cond, ctx: Dictionary) -> bool:
	if state == null:
		return false
	ctx["state"] = state
	return BattleCondition.check(cond, ctx, state, content, self)

func check_death(pid: String, killer_id: String = "") -> void:
	if state == null or not state.players.has(pid):
		return
	var u: Dictionary = state.players[pid]
	if not bool(u.get("alive", false)) or int(u.get("hp", 0)) > 0:
		return
	u["alive"] = false
	u["hp"] = 0
	u["statuses"] = {}
	u["modifiers"] = []
	if killer_id != "" and state.players.has(killer_id) and killer_id != pid:
		state.players[killer_id]["wins"] = int(state.players[killer_id].get("wins", 0)) + 1
	state.log({"type": "UNIT_KILLED", "player": killer_id, "target": pid})
	emit_event("unit_killed", {"source_id": killer_id, "owner_id": pid, "target_id": pid, "killer": killer_id, "victim": pid})
	_check_win()

func _check_win() -> void:
	if _ended:
		return
	var alive: Array = state.alive_ids()
	if alive.is_empty():
		_finish(-1)
		return
	if rules.win_by_team:
		var teams: Dictionary = {}
		for pid in alive:
			teams[state.team_of(str(pid))] = true
		if teams.size() <= 1:
			_finish(int(teams.keys()[0]))
			return
	else:
		for pid in alive:
			if int(state.players[str(pid)].get("wins", 0)) >= rules.kills_to_win:
				_finish(state.team_of(str(pid)))
				return
	if state.round > rules.max_rounds:
		_finish(-1)

func _finish(team: int) -> void:
	if _ended:
		return
	_ended = true
	_running = false
	state.winner_team = team
	state.log({"type": "GAME_OVER", "team": team})
	battle_ended.emit(team)
	changed.emit()

func is_running() -> bool:
	return _running and not _ended

func current_card() -> Dictionary:
	if _card_stack.is_empty():
		return {}
	return _card_stack.back()

func script_of(pid: String):
	return _scripts.get(pid, null)

func warn(msg: String) -> void:
	_warnings.append(msg)
	push_warning("[BattleKernel] " + msg)

func warnings() -> Array:
	return _warnings.duplicate()

func _can_act(pid: String) -> bool:
	if state == null or not is_running():
		return false
	if state.phase != "ACTION":
		return false
	if not state.is_alive(pid):
		return false
	if rules.strict_turn and pid != state.current_player_id():
		return false
	return true

# ---------------------------------------------------------------- 提示 / 外部动作

func ask(prompt: Dictionary, callback: Callable) -> void:
	if prompt_handler.is_valid():
		prompt_handler.call(prompt, callback)
		return
	# 无 UI 时自动决策，保证服务器与测试可以跑完
	if str(prompt.get("type", "")) == "CHOOSE_OPTION":
		callback.call({"index": 0})
	else:
		callback.call({"accepted": false})

func submit(action: Dictionary) -> bool:
	if state == null:
		return false
	match str(action.get("type", "")):
		"PLAY_CARD":
			return play_card(str(action.get("player", "")), str(action.get("card", "")), str(action.get("target", "")))
		"END_TURN":
			return end_turn(str(action.get("player", "")))
		"MULLIGAN":
			return mulligan(str(action.get("player", "")), action.get("indices", [])) > 0
		"DRAW":
			state.draw(str(action.get("player", "")), int(action.get("count", 1)))
			changed.emit()
			return true
		"CONCEDE":
			_finish(-1)
			return true
		_:
			return false

# ---------------------------------------------------------------- 存档 / 读档

func load_state(data: Dictionary) -> void:
	state = BattleState.new(int(data.get("rng_seed", 0)))
	state.deserialize(data)
	_scripts.clear()
	for pid in state.order:
		var u: Dictionary = state.players[str(pid)]
		var char_def: Dictionary = content.get_character(str(u.get("character_id", "")))
		if not char_def.is_empty():
			_init_script(str(pid), char_def)
	_running = int(state.winner_team) < 0
	_ended = not _running
	changed.emit()
