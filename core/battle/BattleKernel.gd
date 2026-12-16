extends RefCounted
class_name BattleKernel

const BattleFlowController = preload("res://core/battle/BattleFlow.gd")
const BattleActionController = preload("res://core/battle/BattleAction.gd")
const BattleTriggerController = preload("res://core/battle/BattleTrigger.gd")
const BattleFollowUpController = preload("res://core/battle/BattleFollowUp.gd")
const BattleOutcomeController = preload("res://core/battle/BattleOutcome.gd")
const BattleCardRulesController = preload("res://core/battle/BattleCardRules.gd")
const BattleCardPlayController = preload("res://core/battle/BattleCardPlay.gd")
const BattleMovementScript = preload("res://core/battle/BattleMovement.gd")
#
# 战斗内核：唯一状态所有者、领域服务组装器与兼容 API 门面。
#
# 刻意不引用任何 autoload，方便无头测试和服务器复用。
# 表现层通过 setup / start / submit 驱动它，通过 state.serialize() 读它。

signal changed
signal battle_ended(winner_team: int)

var content = null          # BattleContentDB
var rules: BattleRules = BattleRules.new()
var state: BattleState = null
var prompt_handler: Callable = Callable()
var _flow = null
var _action = null
var _trigger = null
var _follow_up = null
var _outcome = null
var _card_rules = null
var _card_play = null

var _scripts: Dictionary = {}     # unit_id -> CharacterScript
var _card_stack: Array = []
var _running: bool = false
var _ended: bool = false
var _warnings: Array = []
var _resolving: int = 0           # 正在结算的效果层数（>0 时不自动交接回合）
var _no_instant_effects_depth: int = 0
var _unbeatable_depths: Dictionary = {}
var _deferred_deaths: Dictionary = {}

func setup(p_content, p_rules: BattleRules = null) -> void:
	content = p_content
	rules = p_rules if p_rules != null else BattleRules.new()
	_flow = BattleFlowController.new()
	_flow.setup(self)
	_action = BattleActionController.new()
	_action.setup(self)
	_trigger = BattleTriggerController.new()
	_trigger.setup(self)
	_follow_up = BattleFollowUpController.new()
	_follow_up.setup(self)
	_outcome = BattleOutcomeController.new()
	_outcome.setup(self)
	_card_rules = BattleCardRulesController.new()
	_card_rules.setup(self)
	_card_play = BattleCardPlayController.new()
	_card_play.setup(self)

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
	_follow_up.reset()
	_resolving = 0
	state.hand_limit = rules.hand_limit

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
		state.players[uid]["move_points"] = maxi(0, rules.move_points_per_turn)
		state.players[uid]["move_remaining"] = maxi(0, rules.move_points_per_turn)
		if spec.has("position"):
			state.players[uid]["position"] = int(spec["position"])
		spec_map[uid] = spec
		_init_script(uid, char_def)

	if state.order.size() < 1:
		warn("没有可用角色，战斗无法开始")
		_running = false
		return false

	_assign_positions(spec_map)
	var aid_owners: Dictionary = {}
	for uid in state.order:
		var spec: Dictionary = spec_map.get(str(uid), {})
		var aid_id := str(spec.get("aid", ""))
		if aid_id == "":
			continue
		var aid_card: Dictionary = content.get_card(aid_id)
		if aid_card.is_empty() or str(aid_card.get("type", "")) != "aid":
			warn("援助卡不存在或类型错误: " + aid_id)
			_running = false
			return false
		var team_key := str(state.team_of(str(uid)))
		var aid_name := str(aid_card.get("name", aid_id))
		var uniqueness_key := team_key + ":" + aid_name
		if aid_owners.has(uniqueness_key):
			warn("同队不能携带同名援助: " + aid_name)
			_running = false
			return false
		aid_owners[uniqueness_key] = true
		state.aids[str(uid)] = {
			"card_id": aid_id,
			"owner_id": str(uid),
			"team": int(state.team_of(str(uid))),
			"cooldown_remaining": 0
		}
	for uid in state.order:
		_build_deck(str(uid), spec_map.get(str(uid), {}).get("deck", []), deck_pool)
	for uid in state.order:
		state.draw(str(uid), rules.starting_hand)
	state.draw_weather(content.weather_names)
	state.log({"type": "GAME_START", "player": str(state.order[0]), "text": "对局开始"})
	emit_event("battle_start", {"source_id": str(state.order[0]), "owner_id": str(state.order[0])})
	_run_weather_hooks("battle_start")
	begin_turn(str(state.order[0]), false)
	changed.emit()
	return true

func _assign_positions(spec_map: Dictionary) -> void:
	# 框架期的出生阵型：围绕棋盘中线铺开，保证开局彼此在基础射程内。
	# 正式玩法有 ban/pick 与出生点选择后，把这里换成地图出生区即可。
	var offsets := [
		Vector2i(-1, 0), Vector2i(1, 0), Vector2i(0, -1), Vector2i(0, 1),
		Vector2i(-1, -1), Vector2i(1, 1), Vector2i(-1, 1), Vector2i(1, -1),
		Vector2i(0, 0)
	]
	var center := Vector2i(int(state.cols / 2), int(state.rows / 2))
	var taken: Dictionary = {}
	for i in range(state.order.size()):
		var uid := str(state.order[i])
		var spec: Dictionary = spec_map.get(uid, {})
		if spec.has("position"):
			taken[int(state.players[uid]["position"])] = true
	for i in range(state.order.size()):
		var uid := str(state.order[i])
		var u: Dictionary = state.players[uid]
		var spec: Dictionary = spec_map.get(uid, {})
		if spec.has("position"):
			continue
		var cell: Vector2i = center + offsets[i % offsets.size()]
		cell.x = clampi(cell.x, 0, state.cols - 1)
		cell.y = clampi(cell.y, 0, state.rows - 1)
		var pos := state.pos_of(cell)
		if taken.has(pos) or not state.is_cell_free(pos):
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
	if _flow != null:
		_flow.begin_turn(uid, do_draw)

# ---------------------------------------------------------------- 能量

func energy_regen_for(pid: String) -> int:
	return _flow.energy_regen_for(pid) if _flow != null else rules.energy_regen

# 集气：+N 能量（受上限限制），本回合不能再用移动力，但仍可出牌。
# 这是「行动」不是「卡」，所以不检 silence / no_card。
func charge(pid: String) -> bool:
	if not _can_act(pid):
		return false
	if rules.charges_per_turn <= 0:
		return false
	if not can_charge(pid):
		state.log({"type": "CHARGE_REJECTED", "player": pid, "reason": "window_closed"})
		return false
	if not _consume_limit(pid, "charge", {"per_turn": maxi(1, rules.charges_per_turn)}):
		state.log({"type": "CHARGE_REJECTED", "player": pid, "reason": "per_turn"})
		return false
	var gain := maxi(0, rules.charge_gain)
	BattleOps.grant_energy(self, pid, gain, not rules.charge_capped)
	var u: Dictionary = state.players[pid]
	(u["limits"]["turn"] as Dictionary)["charge_window_open"] = false
	if rules.charge_blocks_move:
		(u["limits"]["turn"] as Dictionary)["charged"] = 1
	state.log({"type": "CHARGE", "player": pid, "gain": gain})
	emit_event("charge_action", {"source_id": pid, "owner_id": pid, "target_id": pid})
	changed.emit()
	return true

# UI 用：这个单位此刻能不能集气（按钮置灰判定和 charge 共用一处规则）
func can_charge(pid: String) -> bool:
	if not _can_act(pid):
		return false
	if rules.charges_per_turn <= 0:
		return false
	var u: Dictionary = state.players.get(pid, {})
	if u.is_empty():
		return false
	var turn_limits: Dictionary = u.get("limits", {}).get("turn", {})
	var used := int(turn_limits.get("charge", 0))
	return bool(turn_limits.get("charge_window_open", false)) and used < rules.charges_per_turn

func end_turn(pid: String) -> bool:
	return _flow.end_turn(pid) if _flow != null else false

# ---------------------------------------------------------------- 援助
# 援助不进入手牌；每名携带者独立拥有一张援助，同队按卡牌名称限制重复。
func can_use_aid(pid: String) -> bool:
	if state == null or not is_running() or not state.is_alive(pid):
		return false
	if not state.aids.has(pid):
		return false
	var aid: Dictionary = state.aids[pid]
	if str(aid.get("owner_id", "")) != pid:
		return false
	if int(aid.get("cooldown_remaining", 0)) > 0:
		return false
	var card: Dictionary = content.get_card(str(aid.get("card_id", "")))
	if card.is_empty() or str(card.get("type", "")) != "aid":
		return false
	if _resolving > 0 and not bool(card.get("allow_during_resolution", false)):
		return false
	return true

func use_aid(pid: String) -> bool:
	if not can_use_aid(pid):
		return false
	close_charge_window(pid, "aid")
	var aid: Dictionary = state.aids[pid]
	var card_id := str(aid.get("card_id", ""))
	var card: Dictionary = content.get_card(card_id).duplicate(true)
	var ctx := {
		"source_id": pid, "owner_id": pid, "target_id": pid,
		"targets": [pid], "card": card, "active_card": card,
		"active_card_owner": pid, "state": state, "api": self,
		"aid": true
	}
	var was_resolving := _resolving > 0
	enter_resolution()
	push_resolving_card(card)
	for op in card.get("ops", []):
		if op is Dictionary:
			BattleOps.exec(self, op, ctx)
		if bool(ctx.get("cancelled", false)) or not is_running():
			break
	pop_resolving_card()
	leave_resolution()
	if not was_resolving:
		state.phase = "ACTION"
	aid = state.aids[pid]
	aid["cooldown_remaining"] = maxi(0, int(card.get("cooldown", card.get("cooldown_rounds", 0))))
	state.aids[pid] = aid
	state.log({"type": "AID_USED", "player": pid, "team": state.team_of(pid), "card": card_id})
	emit_event("aid_used", ctx)
	changed.emit()
	return true

func modify_aid_cooldown(team: int, amount: int, aid_id: String = "", mode: String = "reduce") -> int:
	if state == null:
		return 0
	var total_changed := 0
	for owner_id in state.aids.keys():
		var aid: Dictionary = state.aids[str(owner_id)]
		if int(aid.get("team", -1)) != team:
			continue
		if aid_id != "" and str(aid.get("card_id", "")) != aid_id:
			continue
		var before := int(aid.get("cooldown_remaining", 0))
		var after := before
		match mode:
			"increase":
				after = before + maxi(0, amount)
			"set":
				after = maxi(0, amount)
			_:
				after = maxi(0, before - maxi(0, amount))
		aid["cooldown_remaining"] = after
		state.aids[str(owner_id)] = aid
		total_changed += absi(after - before)
		if after != before:
			state.log({"type": "AID_COOLDOWN_CHANGED", "player": str(owner_id), "team": team, "remaining": after, "card": str(aid.get("card_id", ""))})
	return total_changed

func _tick_aid_cooldowns() -> void:
	if state == null:
		return
	for owner_id in state.aids.keys():
		var aid: Dictionary = state.aids[str(owner_id)]
		var before := int(aid.get("cooldown_remaining", 0))
		if before > 0:
			aid["cooldown_remaining"] = before - 1
			state.aids[str(owner_id)] = aid
			state.log({"type": "AID_COOLDOWN_TICK", "player": str(owner_id), "team": int(aid.get("team", -1)), "remaining": before - 1})

# ---------------------------------------------------------------- 主动走位

# 本回合这个单位最多还能走几格；0 = 不能走。
# UI 用它高亮可达格，和 move_unit 的判定共用同一处规则。
func move_range_of(pid: String) -> int:
	if state == null or not state.is_alive(pid) or rules.moves_per_turn <= 0:
		return 0
	var u: Dictionary = state.players.get(pid, {})
	if u.is_empty() or bool(control_of(pid).get("no_move", false)):
		return 0
	# 集气占用了本回合的机动：只有主动走位被禁，卡牌里的位移仍然生效。
	if rules.charge_blocks_move and int((u.get("limits", {}).get("turn", {}) as Dictionary).get("charged", 0)) > 0:
		return 0
	return maxi(0, int(u.get("move_remaining", rules.move_points_per_turn)))

func reachable_cells(pid: String) -> Array:
	var out: Array = []
	if state == null:
		return out
	var paths: Dictionary = BattleMovementScript.new().reachable_paths(state, pid, move_range_of(pid))
	var origin := int(state.players.get(pid, {}).get("position", -1))
	for pos_value in paths.keys():
		var pos := int(pos_value)
		if pos != origin:
			out.append(pos)
	return out


func forward_move_cells(pid: String, target_id: String, min_steps: int, max_steps: int) -> Array:
	if state == null:
		return []
	return BattleMovementScript.new().toward_cells(state, pid, target_id, min_steps, max_steps)

func can_move_to(pid: String, to_pos: int) -> bool:
	var reach := move_range_of(pid)
	if reach <= 0 or state == null:
		return false
	var paths: Dictionary = BattleMovementScript.new().reachable_paths(state, pid, reach)
	return paths.has(to_pos) and to_pos != int(state.players[pid].get("position", -1))

# 任何实际行动都会关闭回合开始的集气决策窗口。
func close_charge_window(pid: String, reason: String = "action") -> void:
	if state == null or not state.players.has(pid):
		return
	var limits: Dictionary = state.players[pid].get("limits", {}).get("turn", {})
	limits["charge_window_open"] = false
	state.players[pid]["limits"]["turn"] = limits

# 棋盘上主动移动（不经过卡牌）。通过统一路径规则计算消耗。
func directional_move_cells(pid: String, max_steps: int) -> Array:
	if state == null or not state.is_alive(pid) or bool(control_of(pid).get("no_move", false)):
		return []
	var unit: Dictionary = state.players.get(pid, {})
	if bool(unit.get("flags", {}).get("move_locked", false)):
		return []
	return BattleMovementScript.new().directional_cells(state, pid, max_steps)

func move_unit(pid: String, to_pos: int) -> bool:
	if not _can_act(pid):
		return false
	var remaining := move_range_of(pid)
	var result: Dictionary = BattleMovementScript.new().move_unit(state, pid, to_pos, remaining)
	if not bool(result.get("ok", false)):
		state.log({"type": "MOVE_REJECTED", "player": pid, "to": to_pos})
		return false
	close_charge_window(pid, "move")
	var u: Dictionary = state.players[pid]
	u["move_remaining"] = maxi(0, remaining - int(result.get("cost", 0)))
	state.log({"type": "MOVE", "player": pid, "from": int(result["from"]), "to": int(result["to"]), "cost": int(result["cost"]), "remaining": int(u["move_remaining"])})
	emit_event("unit_moved", {
		"source_id": pid, "owner_id": pid, "target_id": pid,
		"from": int(result["from"]), "to": int(result["to"]), "path": result.get("path", [])
	})
	changed.emit()
	return true

# ---------------------------------------------------------------- 规则查询

# 这张卡「此刻」会以什么形态结算（含派生/条件升级）。
# UI 查询目标、显示费用都用它，保证和真正打出去时完全一致。
func preview_card(pid: String, card_id: String) -> Dictionary:
	if content == null:
		return {}
	var card: Dictionary = content.get_card(card_id)
	if card.is_empty():
		return {}
	if state == null or not state.players.has(pid):
		return card
	return _derived_card(pid, card)

# 查询某个选择器此刻的完整合法候选（给 UI 高亮用）
func target_candidates(selector, ctx: Dictionary) -> Array:
	if state == null or content == null:
		return []
	return BattleTarget.candidates(state, content, self, selector, ctx)

# 这张卡是否需要玩家手动点一个目标。
# 群体、自动选最近、随机目标都不需要点选；自己/友方增益也不需要。
func needs_pick(card: Dictionary) -> bool:
	return _card_rules.needs_pick(card)
func pick_selector(card: Dictionary):
	return _card_rules.pick_selector(card)
func _selector_needs_pick(selector) -> bool:
	return _card_rules.selector_needs_pick(selector)
func _find_pick_selector(ops: Array, forward_distance: int):
	return _card_rules.find_pick_selector(ops, forward_distance)
func _next_alive(pid: String) -> Dictionary:
	var idx := state.order.find(pid)
	if idx < 0:
		return {"id": "", "wrapped": false}
	var n := state.order.size()
	for off in range(1, n + 1):
		var i := (idx + off) % n
		var cand := str(state.order[i])
		# 分身只是「可被选中的目标」，不占出手顺位
		if state.is_alive(cand) and not state.is_clone(cand):
			return {"id": cand, "wrapped": i <= idx}
	return {"id": "", "wrapped": true}

func _tick_unit(pid: String) -> void:
	if not state.players.has(pid):
		return
	var u: Dictionary = state.players[pid]
	var statuses: Dictionary = u.get("statuses", {})
	for sid in statuses.keys():
		var s: Dictionary = statuses[sid]
		var dur := int(s.get("duration", 0))
		if dur < 0:
			continue                      # 负数 = 永久，直到被 remove_status 移除
		dur -= 1
		s["duration"] = dur
		if dur <= 0:
			statuses.erase(sid)
			state.log({"type": "STATUS_END", "player": pid, "status": str(sid)})
			emit_event("status_expired", {"source_id": pid, "owner_id": pid, "target_id": pid, "status": str(sid)})
		else:
			statuses[sid] = s
	u["statuses"] = statuses
	var kept: Array = []
	for mod in u.get("modifiers", []):
		var d := int(mod.get("duration_turns", 0))
		if d < 0:
			kept.append(mod)              # 负数 = 永久修正（光环 / 装备）
			continue
		d -= 1
		if d > 0:
			mod["duration_turns"] = d
			kept.append(mod)
	u["modifiers"] = kept

# ---------------------------------------------------------------- 出牌

func play_card(pid: String, card_id: String, target_id: String = "", play_ctx: Dictionary = {}) -> bool:
	return _card_play.play_card(pid, card_id, target_id, play_ctx) if _card_play != null else false
func _can_play_now(pid: String, card: Dictionary, ctx: Dictionary, play_ctx: Dictionary) -> bool:
	return _card_play.can_play_now(pid, card, ctx, play_ctx) if _card_play != null else false
func _can_pay(pid: String, card: Dictionary, cost: int) -> bool:
	return _card_rules.can_pay(pid, card, cost)
func _pay_cost(pid: String, card: Dictionary, cost: int) -> void:
	if _card_play != null:
		_card_play.pay_cost(pid, card, cost)
func resource_cost_of(card: Dictionary) -> Dictionary:
	return _card_rules.resource_cost_of(card) if _card_rules != null else (card.get("cost_resource", {}) as Dictionary).duplicate(true)
func _flush_pending(pid: String, base_ctx: Dictionary) -> void:
	if _card_play != null:
		_card_play.flush_pending(pid, base_ctx)
func _uses_line(card: Dictionary) -> bool:
	return _card_rules.uses_line(card)
func _derived_card(pid: String, card: Dictionary) -> Dictionary:
	return _card_rules.derived_card(pid, card)
func _card_playable(pid: String, card: Dictionary) -> bool:
	return _card_rules.card_playable(pid, card)
func _is_exhaust(card: Dictionary) -> bool:
	return _card_rules.is_exhaust(card)
func cost_of(pid: String, card_or_id) -> int:
	return _card_rules.cost_of(pid, card_or_id)
func control_of(pid: String) -> Dictionary:
	var out: Dictionary = {}
	if state == null or content == null:
		return out
	var u: Dictionary = state.players.get(pid, {})
	if u.is_empty():
		return out
	# 霸体 / 不动：不会被眩晕，也不受受击状态影响（由状态数据的 ignore_stun / ignore_hit_state 声明）
	var immune_stun := _status_flag(pid, "ignore_stun")
	for sid in (u.get("statuses", {}) as Dictionary).keys():
		var def: Dictionary = content.get_status(str(sid))
		var c := str(def.get("control", ""))
		if c == "skip" and immune_stun:
			continue
		if c != "" and not out.has(c):
			out[c] = true
			out[c + "_reason"] = str(sid)
	return out

# 这个单位身上有没有某个「状态标志」（数据里 status 的任意布尔字段，如 ignore_stun / ignore_hit_state）
func _status_flag(pid: String, flag: String) -> bool:
	if state == null or content == null or not state.players.has(pid):
		return false
	for sid in (state.players[pid].get("statuses", {}) as Dictionary).keys():
		var def: Dictionary = content.get_status(str(sid))
		if bool(def.get(flag, false)):
			return true
	return false

func status_flag(pid: String, flag: String) -> bool:
	return _status_flag(pid, flag)

# 行动者死亡但战斗未结束时，把回合交出去，避免卡死
func _settle_after_action(pid: String) -> void:
	if _resolving > 0 or _ended or state == null:
		return
	if state.phase != "ACTION":
		return
	if not state.is_alive(pid) and is_running():
		end_turn(pid)

func _card_needs_target(card: Dictionary) -> bool:
	return _card_rules.card_needs_target(card)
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

# ---------------------------------------------------------------- 响局效果（天气 / 令咒）

func apply_omens(omens: Array) -> void:
	if state == null or content == null:
		return
	state.omens.clear()
	for o in omens:
		var id := str(o.get("id", o.get("name", ""))) if o is Dictionary else str(o)
		if id == "":
			continue
		state.omens.append(id)
		var def: Dictionary = content.get_omen(id)
		if def.is_empty():
			continue
		state.log({"type": "OMEN", "player": state.current_player_id(), "text": id})
		_run_global_hooks(def.get("hooks", []), "battle_start")
		_run_global_hooks(def.get("hooks", []), "omen_applied")
	changed.emit()

func _run_weather_hooks(event: String) -> void:
	if state == null or content == null:
		return
	var def: Dictionary = content.get_weather(state.weather)
	if def.is_empty():
		return
	_run_global_hooks(def.get("hooks", []), event)

func _run_global_hooks(hooks: Array, event: String) -> void:
	if state == null or hooks.is_empty():
		return
	var owner := state.current_player_id()
	for h in hooks:
		if not (h is Dictionary):
			continue
		if str(h.get("on", "")) != event:
			continue
		var gctx := {"source_id": owner, "owner_id": owner, "state": state}
		if h.has("when") and not check(h["when"], gctx):
			continue
		state.log({"type": "GLOBAL_EFFECT", "player": owner, "text": str(h.get("name", event))})
		for op in h.get("do", []):
			if op is Dictionary:
				BattleOps.exec(self, op, gctx)

# ---------------------------------------------------------------- 事件

func emit_event(event: String, ctx: Dictionary) -> void:
	if _trigger != null:
		_trigger.emit_event(event, ctx)

func _run_hook(entry: Dictionary, ctx: Dictionary) -> void:
	if _trigger != null:
		_trigger.run_hook(entry, ctx)

func _consume_limit(uid: String, key: String, limits: Dictionary) -> bool:
	return _trigger.consume_limit(uid, key, limits) if _trigger != null else false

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

# 记录「这张卡被打出」（主动打出与响应打出都算）。
# 先制要看「本回合打出的第一张攻击卡」，就靠 limits.turn.attack_cards 这个计数。
# begin_turn 里 limits.turn = {} 会把它清零，不需要额外重置。
func note_card_played(pid: String, card: Dictionary, target_id: String = "", target_ids: Array = []) -> void:
	if not state.players.has(pid):
		return
	var u: Dictionary = state.players[pid]
	if not u.has("limits"):
		u["limits"] = {"turn": {}, "round": {}, "battle": {}}
	var t = u["limits"].get("turn", {})
	if not (t is Dictionary):
		t = {}
	t["cards"] = int(t.get("cards", 0)) + 1
	t["last_card"] = str(card.get("id", ""))
	var played: Array = t.get("played", [])
	if played.size() < 40:
		played.append(str(card.get("id", "")))
	t["played"] = played
	if (card.get("tags", []) as Array).has("攻击"):
		t["attack_cards"] = int(t.get("attack_cards", 0)) + 1
		# 只有自己回合主动打出的攻击卡，实际命中嘲讽来源时才消耗一层。
		_satisfy_taunt(pid, target_id, target_ids)
	u["limits"]["turn"] = t


# 嘲讽：自己回合主动打出的攻击卡命中嘲讽来源时，消耗一层。
# target_ids 覆盖范围攻击、自动选目标和远程拦截后的实际命中对象。
func _satisfy_taunt(pid: String, target_id: String, target_ids: Array = []) -> void:
	if state.current_player_id() != pid:
		return
	var mine: Dictionary = state.players[pid].get("statuses", {})
	if not mine.has("taunt"):
		return
	var mi: Dictionary = mine["taunt"]
	var giver := str(mi.get("source", ""))
	if giver == "":
		return
	var hit_giver := target_id == giver
	if not hit_giver and target_id != "":
		hit_giver = str(state.players.get(target_id, {}).get("clone_owner", "")) == giver
	if not hit_giver:
		for tid in target_ids:
			var actual_target := str(tid)
			if actual_target == giver or str(state.players.get(actual_target, {}).get("clone_owner", "")) == giver:
				hit_giver = true
				break
	if not hit_giver:
		return
	mi["stacks"] = int(mi.get("stacks", 1)) - 1
	if int(mi["stacks"]) <= 0:
		mine.erase("taunt")
	state.players[pid]["statuses"] = mine
	state.log({"type": "TAUNT_SATISFIED", "player": pid, "target": giver, "stacks": int(mi.get("stacks", 0))})


# 这张卡本次结算「实际带有哪些词条」= 卡面词条 + 由词条赋予的词条。
# 例：先制 → 本回合第一张攻击卡获得「快速」。所以快速的效果（含响应限制）也一起生效。
func effective_keywords(card: Dictionary, ctx: Dictionary) -> Array:
	var out: Array = []
	for k in (card.get("keywords", []) as Array):
		if not out.has(str(k)):
			out.append(str(k))
	# 赋予可能连锁（A 给 B、B 给 C），最多展开 3 层
	var guard := 0
	while guard < 3:
		guard += 1
		var added := false
		for kid in out.duplicate():
			var kdef: Dictionary = content.get_keyword(str(kid))
			for g in (kdef.get("grants", []) as Array):
				if not (g is Dictionary):
					continue
				var gid := str((g as Dictionary).get("keyword", ""))
				if gid == "" or out.has(gid):
					continue
				if (g as Dictionary).has("when") and not check((g as Dictionary)["when"], ctx):
					continue
				out.append(gid)
				added = true
		if not added:
			break
	return out


# 词条策略：词条数据里的 "policy" 是一组开关，内核在固定检查点问一句「这张卡有没有这个策略」。
# 例：{"no_response": true}（不可响应/追加打出/演出卡）
#     {"no_trade": true}（霸体：不相杀，双方互承伤害）
#     {"ignore_block": true}（贯穿：无法被抵挡）
#     {"crit": true}（暴击：D6 出 6 则最终伤害 +1）
# 加词条只写数据，不在内核里写词条名。
func keyword_policy(card: Dictionary, ctx: Dictionary, key: String, default_value = false):
	if card == null or (card as Dictionary).is_empty():
		return default_value
	var pctx: Dictionary = ctx.duplicate()
	pctx["state"] = state
	pctx["api"] = self
	for kid in effective_keywords(card, pctx):
		var kdef: Dictionary = content.get_keyword(str(kid))
		var p = kdef.get("policy", null)
		if p is Dictionary and (p as Dictionary).has(key):
			return (p as Dictionary)[key]
	return default_value


func push_no_instant_effects() -> void:
	_no_instant_effects_depth += 1


func pop_no_instant_effects() -> void:
	_no_instant_effects_depth = maxi(0, _no_instant_effects_depth - 1)


func no_instant_effects_active() -> bool:
	return _no_instant_effects_depth > 0


func push_undefeatable(pid: String) -> void:
	_unbeatable_depths[pid] = int(_unbeatable_depths.get(pid, 0)) + 1


func is_temporarily_undefeatable(pid: String) -> bool:
	return int(_unbeatable_depths.get(pid, 0)) > 0


func defer_death(pid: String, killer_id: String, opts: Dictionary = {}) -> void:
	_deferred_deaths[pid] = {"killer_id": killer_id, "opts": opts.duplicate(true)}


func pop_undefeatable(pid: String) -> void:
	var depth := int(_unbeatable_depths.get(pid, 0))
	if depth <= 1:
		_unbeatable_depths.erase(pid)
	else:
		_unbeatable_depths[pid] = depth - 1
	if is_temporarily_undefeatable(pid) or not _deferred_deaths.has(pid):
		return
	var pending: Dictionary = _deferred_deaths[pid]
	_deferred_deaths.erase(pid)
	if state == null or not state.players.has(pid) or not state.is_alive(pid):
		return
	if int(state.players[pid].get("hp", 0)) <= 0:
		var pending_opts: Dictionary = pending.get("opts", {})
		check_death(pid, str(pending.get("killer_id", "")), pending_opts)


func check_death(pid: String, killer_id: String = "", opts: Dictionary = {}) -> void:
	if _outcome != null:
		_outcome.check_death(pid, killer_id, opts)


# ---------------------------------------------------------------- 出牌时序查询

# 本回合打出的上一张卡（派生用）。响应打出也算，按词条原文「响应也是打出」。
func last_card_of(pid: String) -> String:
	if state == null or not state.players.has(pid):
		return ""
	var t = (state.players[pid].get("limits", {}) as Dictionary).get("turn", {})
	if not (t is Dictionary):
		return ""
	return str((t as Dictionary).get("last_card", ""))


# 本回合是否打出过某张卡（连携用）
func played_this_turn(pid: String, card_id: String) -> bool:
	if state == null or not state.players.has(pid):
		return false
	var t = (state.players[pid].get("limits", {}) as Dictionary).get("turn", {})
	if not (t is Dictionary):
		return false
	return ((t as Dictionary).get("played", []) as Array).has(card_id)


# 封印：把一张卡封在卡槽里（打出时失去所有效果），n 层用完解除
func seal_card(pid: String, card_id: String, n: int = 1) -> void:
	if state == null or not state.players.has(pid) or card_id == "":
		return
	var u: Dictionary = state.players[pid]
	var sealed: Array = u.get("sealed_cards", [])
	for _i in range(maxi(1, n)):
		if not sealed.has(card_id):
			sealed.append(card_id)
	u["sealed_cards"] = sealed
	state.log({"type": "SEAL", "player": pid, "card": card_id})
	emit_event("card_sealed", {"source_id": pid, "owner_id": pid, "target_id": pid, "card_id": card_id, "state": state})


# ---------------------------------------------------------------- 追打窗口

# 追打询问与候选管理由 BattleFollowUp 负责；Kernel 只保留稳定门面。
func open_follow_up(triggers: Array, actor_id: String, others: Array = []) -> bool:
	return _follow_up.open_follow_up(triggers, actor_id, others) if _follow_up != null else false


func continue_follow_up(triggers: Array, actor_id: String, others: Array = []) -> void:
	if _follow_up != null:
		_follow_up.continue_after_card(triggers, actor_id, others)


func end_follow_up() -> void:
	if _follow_up != null:
		_follow_up.end_follow_up()


func check_win() -> void:
	_check_win()

func _check_win() -> void:
	if _outcome != null:
		_outcome.check_win()


func _finish(team: int) -> void:
	if _ended:
		return
	_ended = true
	_running = false
	state.winner_team = team
	state.log({"type": "GAME_OVER", "team": team})
	battle_ended.emit(team)
	changed.emit()

# ---------------------------------------------------------------- 结算事务支持

func enter_resolution() -> void:
	_resolving += 1

func leave_resolution() -> void:
	_resolving = maxi(0, _resolving - 1)

func push_resolving_card(c: Dictionary) -> void:
	_card_stack.append(c)

func pop_resolving_card() -> void:
	if not _card_stack.is_empty():
		_card_stack.pop_back()

func settle_after(pid: String) -> void:
	_settle_after_action(pid)

func is_exclusive_card(pid: String, c: Dictionary) -> bool:
	return _card_is_exclusive(pid, c)

func is_exhaust_card(c: Dictionary) -> bool:
	return _is_exhaust(c)

func is_running() -> bool:
	return _running and not _ended

func current_card() -> Dictionary:
	if _card_stack.is_empty():
		return {}
	return _card_stack.back()

func script_of(pid: String):
	return _scripts.get(pid, null)

func record_log(entry: Dictionary) -> void:
	if state != null:
		state.log(entry)

func warn(msg: String) -> void:
	_warnings.append(msg)
	push_warning("[BattleKernel] " + msg)

func warnings() -> Array:
	return _warnings.duplicate()

func _can_act(pid: String) -> bool:
	return _action.can_act(pid) if _action != null else false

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
	return _action.submit(action) if _action != null else false

# ---------------------------------------------------------------- 存档 / 读档

func load_state(data: Dictionary) -> void:
	state = BattleState.new(int(data.get("rng_seed", 0)))
	state.deserialize(data)
	_scripts.clear()
	_card_stack.clear()
	_follow_up.reset()
	_resolving = 0
	if state.hand_limit <= 0:
		state.hand_limit = rules.hand_limit
	for pid in state.order:
		var u: Dictionary = state.players[str(pid)]
		var char_def: Dictionary = content.get_character(str(u.get("character_id", "")))
		if not char_def.is_empty():
			_init_script(str(pid), char_def)
	_running = int(state.winner_team) < 0
	_ended = not _running
	changed.emit()
