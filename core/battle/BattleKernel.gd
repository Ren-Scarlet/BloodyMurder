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
var _reaction_depth: int = 0      # 当前响应窗口嵌套深度
var _resolving: int = 0           # 正在结算的效果层数（>0 时不自动交接回合）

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
	_reaction_depth = 0
	_follow_up_depth = 0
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
	if state == null or not state.is_alive(uid):
		return
	# 分身不行动：轮到它就跳过去
	if state.is_clone(uid):
		var nxt0 := _next_alive(uid)
		if str(nxt0.get("id", "")) != "":
			begin_turn(str(nxt0["id"]))
		return
	state.turn_index = state.order.find(uid)
	state.phase = "ACTION"
	# 眩晕：整个回合跳过，也不刷新能量/抽牌
	var ctrl := control_of(uid)
	if bool(ctrl.get("skip", false)):
		state.log({"type": "TURN_SKIPPED", "player": uid, "reason": str(ctrl.get("skip_reason", "stun"))})
		_tick_unit(uid)
		end_turn(uid)
		return
	var u: Dictionary = state.players[uid]
	# 回能量：固定值（天气可覆盖），不再回满。集气是主要的补充手段。
	var regen := energy_regen_for(uid)
	if regen > 0:
		BattleOps.grant_energy(self, uid, regen)
	u["limits"]["turn"] = {}
	u["move_remaining"] = maxi(0, int(u.get("move_points", 3)))
	if do_draw and rules.draw_per_turn > 0:
		state.draw(uid, rules.draw_per_turn)
	state.log({"type": "TURN_START", "player": uid})
	emit_event("turn_start", {"source_id": uid, "owner_id": uid, "target_id": uid})
	# 回合开始的伤害（中毒 / 灼烧）可能直接打死行动者，死了就交接，别让他继续动
	if not state.is_alive(uid):
		end_turn(uid)
		return
	# 状态/修正在拥有者回合开始结算：这样「1 回合」能覆盖其他所有人的行动
	_tick_unit(uid)

# ---------------------------------------------------------------- 能量

# 这个单位本回合开始回几点能量。天气是环境层，优先覆盖全局规则；
# 天气数据里没写 energy_regen 时就退回 BattleRules.energy_regen。
func energy_regen_for(pid: String) -> int:
	if state == null:
		return rules.energy_regen
	var def: Dictionary = content.get_weather(state.weather) if content != null else {}
	if def.has("energy_regen"):
		return maxi(0, int(def["energy_regen"]))
	return maxi(0, rules.energy_regen)

# 集气：+N 能量（受上限限制），本回合不能再用移动力，但仍可出牌。
# 这是「行动」不是「卡」，所以不检 silence / no_card。
func charge(pid: String) -> bool:
	if not _can_act(pid):
		return false
	if rules.charges_per_turn <= 0:
		return false
	if not _consume_limit(pid, "charge", {"per_turn": maxi(1, rules.charges_per_turn)}):
		state.log({"type": "CHARGE_REJECTED", "player": pid, "reason": "per_turn"})
		return false
	var gain := maxi(0, rules.charge_gain)
	BattleOps.grant_energy(self, pid, gain, not rules.charge_capped)
	var u: Dictionary = state.players[pid]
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
	var used := int((u.get("limits", {}).get("turn", {}) as Dictionary).get("charge", 0))
	return used < rules.charges_per_turn

func end_turn(pid: String) -> bool:
	if state == null or not is_running():
		return false
	# 结算中（响应窗口 / 选择提示）不允许手动结束回合，避免把状态打断在半途
	if state.phase != "ACTION" or _resolving > 0:
		return false
	if rules.strict_turn and pid != state.current_player_id():
		return false
	# 行动者已死亡也允许结束：否则同队还有存活时会卡在这个回合
	if state.is_alive(pid):
		state.log({"type": "TURN_END", "player": pid})
		emit_event("turn_end", {"source_id": pid, "owner_id": pid, "target_id": pid})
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
		_run_weather_hooks("round_start")
		emit_event("round_start", {"source_id": str(nxt["id"]), "owner_id": str(nxt["id"])})
		if state.round > rules.max_rounds:
			_finish(-1)
			return true
	begin_turn(str(nxt["id"]))
	changed.emit()
	return true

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
	return maxi(0, int(u.get("move_remaining", u.get("move_points", 3))))

func can_move_to(pid: String, to_pos: int) -> bool:
	var reach := move_range_of(pid)
	if reach <= 0:
		return false
	var u: Dictionary = state.players.get(pid, {})
	var from_pos := int(u.get("position", -1))
	if to_pos == from_pos:
		return false
	if not state.in_bounds(state.cell_of(to_pos)) or not state.is_cell_free(to_pos):
		return false
	return state.distance(from_pos, to_pos) <= reach

# 棋盘上主动移动（不经过卡牌）。走位是行动，会消耗本回合的移动次数，但不动能量。
func move_unit(pid: String, to_pos: int) -> bool:
	if not _can_act(pid):
		return false
	if not can_move_to(pid, to_pos):
		state.log({"type": "MOVE_REJECTED", "player": pid, "to": to_pos})
		return false
	var u: Dictionary = state.players[pid]
	var from_pos := int(u.get("position", -1))
	var cost := state.distance(from_pos, to_pos)
	var remaining := int(u.get("move_remaining", u.get("move_points", 3)))
	if cost <= 0 or cost > remaining:
		return false
	u["move_remaining"] = remaining - cost
	u["position"] = to_pos
	state.log({"type": "MOVE", "player": pid, "from": from_pos, "to": to_pos, "cost": cost, "remaining": int(u["move_remaining"])})
	emit_event("unit_moved", {
		"source_id": pid, "owner_id": pid, "target_id": pid,
		"from": from_pos, "to": to_pos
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
	return pick_selector(card) != null


# 返回这张卡第一个需要玩家手动指定的目标选择器。
# 卡面目标优先；若卡面目标为 self，则按效果执行顺序检查子效果。
# forward / toward 会先朝选定目标移动，因此预览范围可加上此前的移动距离；
# 实际结算仍由 BattleTarget 按移动后的真实位置重新校验。
func pick_selector(card: Dictionary):
	var card_selector = card.get("target", "self")
	if _selector_needs_pick(card_selector):
		return card_selector
	return _find_pick_selector(card.get("ops", []), 0)


func _selector_needs_pick(selector) -> bool:
	if selector is Dictionary:
		return str(selector.get("side", "enemy")) != "self" and str(selector.get("select", "single")) == "single"
	return str(selector) in ["selected", "target"]


func _find_pick_selector(ops: Array, forward_distance: int):
	var moved := forward_distance
	for entry in ops:
		if not (entry is Dictionary):
			continue
		var op: Dictionary = entry
		var selector = op.get("target", null)
		if selector != null and _selector_needs_pick(selector):
			if selector is Dictionary and moved > 0 and selector.has("range"):
				var adjusted: Dictionary = selector.duplicate(true)
				var original_range := int(adjusted.get("range", -1))
				if original_range >= 0:
					adjusted["range"] = original_range + moved
				return adjusted
			return selector
		if str(op.get("op", "")) == "move":
			var mode := str(op.get("mode", "dash"))
			if mode in ["forward", "toward"]:
				moved += maxi(0, int(op.get("distance", 1)))
		if str(op.get("op", "")) == "sequence":
			var nested = _find_pick_selector(op.get("steps", []), moved)
			if nested != null:
				return nested
		if str(op.get("op", "")) == "ask":
			var nested_ask = _find_pick_selector(op.get("do", []), moved)
			if nested_ask != null:
				return nested_ask
	return null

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
	if state == null or not is_running() or not state.players.has(pid):
		return false
	var u: Dictionary = state.players[pid]
	if not (u.get("hand", []) as Array).has(card_id):
		return false
	var card: Dictionary = content.get_card(card_id)
	if card.is_empty():
		warn("卡牌不存在: " + card_id)
		return false
	# 派生/条件形态：满足条件时换成派生版，只影响本次结算
	card = _derived_card(pid, card)
	var gate_ctx := {
		"source_id": pid, "owner_id": pid, "target_id": target_id,
		"card": card, "active_card": card, "active_card_owner": pid,
		"follow_up": bool(play_ctx.get("follow_up", false)),
		"state": state, "api": self
	}
	if not _can_play_now(pid, card, gate_ctx, play_ctx):
		return false
	if not _card_playable(pid, card):
		return false
	# 等级门槛：只能打出不高于自身等级的卡
	var req_level := int(card.get("level", 1))
	if int(u.get("level", 1)) < req_level:
		state.log({"type": "PLAY_REJECTED", "player": pid, "card": card_id, "reason": "level"})
		return false
	var cost := cost_of(pid, card)
	if not _can_pay(pid, card, cost):
		state.log({"type": "PLAY_REJECTED", "player": pid, "card": card_id, "reason": "cost"})
		return false

	# 封印：打在被封印的卡槽上的卡牌失去所有卡牌效果（仍然要付费用、仍然算打出）
	if (u.get("sealed_cards", []) as Array).has(card_id):
		card = card.duplicate(true)
		card["ops"] = []
		card["sealed"] = true
		state.log({"type": "CARD_SEALED", "player": pid, "card": card_id})

	var ctx := {
		"source_id": pid,
		"owner_id": pid,
		"target_id": target_id,
		"card": card,
		"active_card": card,
		"active_card_owner": pid,
		"derived": bool(card.get("derived", false)),
		"follow_up": bool(play_ctx.get("follow_up", false)),
		"state": state
	}
	# 目标预检只对「卡面自己声明了敌方目标」的卡做。
	# 「先前进、再打相邻敌人」这类卡的目标写在子效果上，移动前还不成立，
	# 交给结算事务在移动后重新判定。
	var needs_target := _card_needs_target(card)
	if needs_target:
		var targets: Array = resolve_targets(card.get("target", "others"), ctx)
		if targets.is_empty():
			return false
		# 远程攻击（选择器 line:true）允许「瞄准的是 B、实际撞到路径上的 C」，
		# 所以不在这里用 B 是否出现在候选里来否决。
		if target_id != "" and not targets.has(target_id) and not _uses_line(card):
			return false
		ctx["targets"] = targets
	else:
		ctx["targets"] = [target_id] if target_id != "" else []

	if bool(card.get("once_per_turn", false)) and not _consume_limit(pid, "card:%s" % card_id, {"per_turn": 1}):
		state.log({"type": "PLAY_REJECTED", "player": pid, "card": card_id, "reason": "once_per_turn"})
		return false

	if bool(play_ctx.get("special", false)):
		_consume_limit(pid, "special_play", {"per_turn": 1})
	_pay_cost(pid, card, cost)
	(u["hand"] as Array).erase(card_id)
	(u["discard"] as Array).append(card_id)
	state.log({"type": "PLAY_CARD", "player": pid, "card": card_id, "target": target_id})
	note_card_played(pid, card, target_id)

	# 延迟：打出时不生效，挂起等下一个打牌时点与下一张卡一起结算
	if bool(keyword_policy(card, ctx, "delay", false)):
		emit_event("card_played", ctx)
		(u.get("pending", []) as Array).append({
			"card_id": card_id, "target_id": target_id, "card": card
		})
		state.log({"type": "CARD_DELAYED", "player": pid, "card": card_id})
		changed.emit()
		if bool(play_ctx.get("follow_up", false)):
			end_follow_up()
		return true

	# 上一个「延迟」的卡在这个打牌时点先结算（与这张卡同时）
	_flush_pending(pid, ctx)

	# 结算事务：前置效果一次 → 顺位收集响应 → 逐目标一对一结算
	ctx["played_card_id"] = card_id
	var res := BattleResolution.new()
	res.setup(self, pid, card, ctx)
	res.run()
	return true


# 「此刻能不能打这张卡」：正常回合行动，或「特殊打出」的下一个窗口。
func _can_play_now(pid: String, card: Dictionary, ctx: Dictionary, play_ctx: Dictionary) -> bool:
	if _can_act(pid):
		return true
	if bool(play_ctx.get("force", false)):
		return state.is_alive(pid)
	if not state.is_alive(pid) or state.phase == "RESOLVE":
		return false
	if not bool(keyword_policy(card, ctx, "special_play", false)):
		return false
	var w = card.get("special_when", null)
	if w != null and not check(w, ctx):
		return false
	var t = (state.players[pid].get("limits", {}) as Dictionary).get("turn", {})
	if t is Dictionary and int((t as Dictionary).get("special_play", 0)) >= 1:
		return false
	play_ctx["special"] = true
	return true


# 费用：能量 + 特殊资源（龙珠技这类）。特殊打出把能量费减半（向上取整）。
func _can_pay(pid: String, card: Dictionary, cost: int) -> bool:
	var u: Dictionary = state.players[pid]
	if int(u.get("energy", 0)) < cost:
		return false
	var cres = card.get("cost_resource", null)
	if cres is Dictionary:
		var res_map: Dictionary = u.get("resources", {})
		for key in (cres as Dictionary).keys():
			if int(res_map.get(str(key), 0)) < int((cres as Dictionary)[key]):
				return false
	return true

func _pay_cost(pid: String, card: Dictionary, cost: int) -> void:
	var u: Dictionary = state.players[pid]
	u["energy"] = maxi(0, int(u.get("energy", 0)) - cost)
	var cres = card.get("cost_resource", null)
	if cres is Dictionary:
		var res_map: Dictionary = u.get("resources", {})
		for key in (cres as Dictionary).keys():
			res_map[str(key)] = int(res_map.get(str(key), 0)) - int((cres as Dictionary)[key])
		u["resources"] = res_map
		state.log({"type": "RESOURCE_PAID", "player": pid, "resource": cres})


# 延迟结算：把挂起的卡按存下的目标立刻结算（不进响应窗口）
func _flush_pending(pid: String, base_ctx: Dictionary) -> void:
	var u: Dictionary = state.players[pid]
	var list: Array = u.get("pending", [])
	if list.is_empty():
		return
	var pending := list.duplicate()
	list.clear()
	u["pending"] = list
	for p in pending:
		var pcard: Dictionary = (p as Dictionary).get("card", {})
		if pcard.is_empty():
			continue
		var pctx := base_ctx.duplicate(true)
		pctx["target_id"] = str((p as Dictionary).get("target_id", ""))
		pctx["card"] = pcard
		pctx["active_card"] = pcard
		pctx["owner_id"] = pid
		pctx["source_id"] = pid
		pctx["pending_resolve"] = true
		state.log({"type": "CARD_DELAY_RESOLVE", "player": pid, "card": str((p as Dictionary).get("card_id", ""))})
		var res := BattleResolution.new()
		res.setup(self, pid, pcard, pctx)
		res.run_immediate()

# 选择器是不是「远程攻击」：卡面 target 上写了 line:true
func _uses_line(card: Dictionary) -> bool:
	var t = card.get("target", null)
	if t is Dictionary and bool((t as Dictionary).get("line", false)):
		return true
	for op in (card.get("ops", []) as Array):
		if not (op is Dictionary):
			continue
		var sel = (op as Dictionary).get("target", null)
		if sel is Dictionary and bool((sel as Dictionary).get("line", false)):
			return true
	return false


# 派生/条件形态：条件满足时返回合并后的卡，不改内容库原件
func _derived_card(pid: String, card: Dictionary) -> Dictionary:
	var out: Dictionary = card
	var copied := false
	var d = card.get("derive", null)
	if d is Dictionary:
		var dctx := {"source_id": pid, "owner_id": pid, "card": card, "state": state, "api": self}
		if not d.has("when") or check(d["when"], dctx):
			out = card.duplicate(true)
			copied = true
			out["name"] = str(d.get("name", out.get("name", "")))
			var kws: Array = (out.get("keywords", []) as Array).duplicate()
			for k in d.get("add_keywords", []):
				if not kws.has(str(k)):
					kws.append(str(k))
			out["keywords"] = kws
			var dops: Array = (out.get("ops", []) as Array).duplicate()
			dops.append_array(d.get("add_ops", []))
			out["ops"] = dops
			var dhooks: Array = (out.get("hooks", []) as Array).duplicate()
			dhooks.append_array(d.get("hooks", []))
			out["hooks"] = dhooks
			out["derived"] = true
	if card.get("conditionals") is Array:
		var cctx := {"source_id": pid, "owner_id": pid, "card": card, "state": state, "api": self}
		var extra: Array = []
		for c in card["conditionals"]:
			if c is Dictionary and (not c.has("when") or check(c["when"], cctx)):
				extra.append_array(c.get("do", []))
		if not extra.is_empty():
			if not copied:
				out = card.duplicate(true)
			var cops: Array = (out.get("ops", []) as Array).duplicate()
			cops.append_array(extra)
			out["ops"] = cops
			out["condition_met"] = true
	return out

func _card_playable(pid: String, card: Dictionary) -> bool:
	var ctrl := control_of(pid)
	if bool(ctrl.get("no_card", false)):
		state.log({"type": "PLAY_REJECTED", "player": pid, "reason": "silence"})
		return false
	if bool(card.get("unplayable", false)) or (card.get("tags", []) as Array).has("不可打出"):
		state.log({"type": "PLAY_REJECTED", "player": pid, "card": str(card.get("id", "")), "reason": "unplayable"})
		return false
	return true

func _is_exhaust(card: Dictionary) -> bool:
	return bool(card.get("exhaust", false)) or (card.get("tags", []) as Array).has("消耗")

# 当前费用：卡面费用 + 全局/按标签的费用修正
func cost_of(pid: String, card_or_id) -> int:
	var card: Dictionary = card_or_id if card_or_id is Dictionary else content.get_card(str(card_or_id))
	var base := int(card.get("cost", 0))
	if state == null or not state.players.has(pid):
		return maxi(0, base)
	var u: Dictionary = state.players[pid]
	var flat := 0
	var pct := 1.0
	var tags: Array = card.get("tags", [])
	for mod in u.get("modifiers", []):
		var stat := str(mod.get("stat", ""))
		var applies := stat == "card_cost"
		if not applies:
			for t in tags:
				if stat == "card_cost:%s" % str(t):
					applies = true
					break
		if not applies:
			continue
		if str(mod.get("mode", "add")) == "mul":
			pct *= float(mod.get("value", 1))
		else:
			flat += int(mod.get("value", 0))
	var total := maxi(0, int(round(float(base + flat) * pct)))
	# 特殊打出：能量消耗减半，减少的值向上取整
	if bool(keyword_policy(card, {"source_id": pid, "owner_id": pid, "card": card, "state": state}, "half_cost", false)):
		total = int(ceil(float(total) / 2.0))
	return total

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

# ---------------------------------------------------------------- 响应窗口

# 在事件结算前，按优先级询问持有「响应卡」的单位。
# 没有候选者时会同步调用 cont，和普通结算没有区别。
func open_reaction(event: String, ctx: Dictionary, cont: Callable) -> void:
	if not rules.enable_reactions or not is_running() or state == null:
		cont.call()
		return
	if _reaction_depth >= rules.max_reaction_depth:
		cont.call()
		return
	var cands := _reaction_candidates(event, ctx)
	if cands.is_empty():
		cont.call()
		return
	var prev_phase := state.phase
	state.phase = "REACTION"
	_reaction_depth += 1
	_reaction_step(cands, 0, event, ctx, func() -> void:
		_reaction_depth -= 1
		if state != null and state.phase == "REACTION":
			state.phase = prev_phase
		cont.call()
	)

func _reaction_candidates(event: String, ctx: Dictionary) -> Array:
	var out: Array = []
	if state == null or content == null:
		return out
	var actor := str(ctx.get("source_id", ""))
	var per_unit: Dictionary = {}
	for i in range(state.order.size()):
		var uid := str(state.order[i])
		if not state.is_alive(uid):
			continue
		var u: Dictionary = state.players[uid]
		for cid in (u.get("hand", []) as Array):
			var card: Dictionary = content.get_card(str(cid))
			var r = card.get("reaction", null)
			if not (r is Dictionary):
				continue
			if not (r.get("on", []) as Array).has(event):
				continue
			if uid == actor and not bool(r.get("allow_self", false)):
				continue
			# 响应对象：enemy=只能响应敌方，ally=只能响应友方，any=都可以
			var scope := str(r.get("for", "any"))
			if scope == "enemy" and state.team_of(uid) == state.team_of(actor):
				continue
			if scope == "ally" and state.team_of(uid) != state.team_of(actor):
				continue
			var cost := int(r.get("cost", card.get("cost", 0)))
			if int(u.get("energy", 0)) < cost:
				continue
			var rctx := ctx.duplicate()
			rctx["owner_id"] = uid
			rctx["reactor_id"] = uid
			rctx["state"] = state
			if r.has("when") and not check(r["when"], rctx):
				continue
			if int(per_unit.get(uid, 0)) >= rules.reactions_per_unit_per_event:
				break
			per_unit[uid] = int(per_unit.get(uid, 0)) + 1
			out.append({
				"uid": uid,
				"card_id": str(cid),
				"prio": int(r.get("priority", 0)),
				"order": i,
				"cost": cost
			})
			break
	out.sort_custom(func(a, b):
		if int(a["prio"]) == int(b["prio"]):
			return int(a["order"]) < int(b["order"])
		return int(a["prio"]) > int(b["prio"])
	)
	return out

func _reaction_step(cands: Array, idx: int, event: String, ctx: Dictionary, done: Callable) -> void:
	if idx >= cands.size() or _ended or state == null:
		done.call()
		return
	var c: Dictionary = cands[idx]
	var uid := str(c["uid"])
	var cid := str(c["card_id"])
	var hand: Array = state.players.get(uid, {}).get("hand", [])
	if not state.is_alive(uid) or not hand.has(cid):
		_reaction_step(cands, idx + 1, event, ctx, done)
		return
	# 事件已被取消，后面的响应者不用再问
	if bool(ctx.get("cancelled", false)):
		done.call()
		return
	var card: Dictionary = content.get_card(cid)
	var prompt := {
		"type": "CHOOSE_OPTION",
		"kind": "REACTION",
		"event": event,
		"player_id": uid,
		"text": "%s 打出「%s」，是否响应？" % [_name_of(str(ctx.get("source_id", ""))), _card_name(ctx)],
		"options": [
			{"label": "不响应"},
			{"label": "%s（%d 能量）" % [str(card.get("name", cid)), int(c.get("cost", 0))], "card_id": cid}
		]
	}
	ask(prompt, func(choice: Dictionary) -> void:
		if int(choice.get("index", 0)) == 1:
			_resolve_reaction(c, event, ctx)
		if _ended or bool(ctx.get("cancelled", false)):
			done.call()
		else:
			_reaction_step(cands, idx + 1, event, ctx, done)
	)

func _resolve_reaction(c: Dictionary, event: String, ctx: Dictionary) -> void:
	var uid := str(c["uid"])
	var cid := str(c["card_id"])
	if state == null or not state.players.has(uid) or not state.is_alive(uid):
		return
	var u: Dictionary = state.players[uid]
	if not (u.get("hand", []) as Array).has(cid):
		return
	var card: Dictionary = content.get_card(cid)
	var r = card.get("reaction", {})
	var cost := int(c.get("cost", card.get("cost", 0)))
	if int(u.get("energy", 0)) < cost:
		return
	var rctx := ctx.duplicate()
	rctx["owner_id"] = uid
	rctx["reactor_id"] = uid
	rctx["state"] = state
	if (r is Dictionary) and r.has("when") and not check(r["when"], rctx):
		return
	u["energy"] = int(u.get("energy", 0)) - cost
	(u["hand"] as Array).erase(cid)
	(u["discard"] as Array).append(cid)
	state.log({"type": "REACTION", "player": uid, "card": cid, "to": event})
	emit_event("reaction_played", {
		"source_id": uid, "owner_id": uid, "target_id": str(ctx.get("target_id", "")),
		"card": card, "reaction_to": event, "state": state
	})
	# 响应卡的效果改由响应者发起；外层事件结束后恢复
	var prev_owner := str(ctx.get("owner_id", ""))
	var prev_source := str(ctx.get("source_id", ""))
	var prev_active = ctx.get("active_card", null)
	var prev_active_owner := str(ctx.get("active_card_owner", ""))
	ctx["caster_id"] = prev_source
	ctx["owner_id"] = uid
	ctx["source_id"] = uid
	ctx["reactor_id"] = uid
	ctx["reaction"] = true
	ctx["active_card"] = card
	ctx["active_card_owner"] = uid
	for op in card.get("ops", []):
		if op is Dictionary:
			BattleOps.exec(self, op, ctx)
	ctx["owner_id"] = prev_owner
	ctx["source_id"] = prev_source
	ctx["active_card"] = prev_active
	ctx["active_card_owner"] = prev_active_owner
	if _is_exhaust(card):
		(u.get("discard", []) as Array).erase(cid)
		(u.get("set_aside", []) as Array).append(cid)
	changed.emit()

func _name_of(pid: String) -> String:
	if state != null and state.players.has(pid):
		return str(state.players[pid].get("name", pid))
	return pid

func _card_name(ctx: Dictionary) -> String:
	var card: Dictionary = ctx.get("card", {})
	return str(card.get("name", card.get("id", "卡牌")))

# ---------------------------------------------------------------- 全局效果（天气 / 令咒）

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
	# 卡牌词条 + 卡牌自身钩子：owner 是打出这张卡的人
	var ac = ctx.get("active_card", null)
	if ac is Dictionary and not (ac as Dictionary).is_empty():
		var aowner := str(ctx.get("active_card_owner", ctx.get("source_id", "")))
		var kws: Array = (ac as Dictionary).get("keywords", [])
		for kw in kws:
			var kdef: Dictionary = content.get_keyword(str(kw))
			var khooks: Array = kdef.get("hooks", [])
			for hi in range(khooks.size()):
				var kh: Dictionary = khooks[hi]
				if str(kh.get("on", "")) == event:
					entries.append({
						"prio": int(kh.get("priority", 40)), "order": n, "kind": "keyword",
						"uid": aowner, "hook": kh, "key": "kw:%s:%d" % [str(kw), hi]
					})
					n += 1
		var chooks: Array = (ac as Dictionary).get("hooks", [])
		for hi in range(chooks.size()):
			var ch: Dictionary = chooks[hi]
			if str(ch.get("on", "")) == event:
				entries.append({
					"prio": int(ch.get("priority", 45)), "order": n, "kind": "card",
					"uid": aowner, "hook": ch,
					"key": "card:%s:%d" % [str((ac as Dictionary).get("id", "")), hi]
				})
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
				var prev_owner := str(ctx.get("owner_id", ""))
				ctx["owner_id"] = str(e["uid"])
				scr.on_event(event, ctx)
				ctx["owner_id"] = prev_owner
		else:
			_run_hook(e, ctx)

func _run_hook(entry: Dictionary, ctx: Dictionary) -> void:
	var hook: Dictionary = entry["hook"]
	var prev_owner := str(ctx.get("owner_id", ""))
	# when 条件必须站在钩子拥有者的视角判断（例如 owner_is_target / owner_is_candidate）
	ctx["owner_id"] = str(entry["uid"])
	var ok := true
	if hook.has("when") and not check(hook["when"], ctx):
		ok = false
	if ok and hook.has("limits") and not _consume_limit(str(entry["uid"]), str(entry["key"]), hook["limits"]):
		ok = false
	if ok:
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

# 记录「这张卡被打出」（主动打出与响应打出都算）。
# 先制要看「本回合打出的第一张攻击卡」，就靠 limits.turn.attack_cards 这个计数。
# begin_turn 里 limits.turn = {} 会把它清零，不需要额外重置。
func note_card_played(pid: String, card: Dictionary, target_id: String = "") -> void:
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
		# 嘲讽：对嘲讽者打出攻击卡才算「应付」
		_satisfy_taunt(pid, target_id)
	u["limits"]["turn"] = t


# 嘲讽：攻击卡指向「赋予我嘲讽的人」时，消耗一层「必须攻击」的计数
func _satisfy_taunt(pid: String, target_id: String) -> void:
	if target_id == "":
		return
	var mine: Dictionary = state.players[pid].get("statuses", {})
	if not mine.has("taunt"):
		return
	var mi: Dictionary = mine["taunt"]
	var giver := str(mi.get("source", ""))
	if giver == "" or (giver != target_id and giver != state.players.get(target_id, {}).get("clone_owner", "")):
		return
	mi["stacks"] = int(mi.get("stacks", 1)) - 1
	if int(mi["stacks"]) <= 0:
		mine.erase("taunt")
	state.players[pid]["statuses"] = mine
	state.log({"type": "TAUNT_SATISFIED", "player": pid, "target": target_id})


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


func check_death(pid: String, killer_id: String = "", opts: Dictionary = {}) -> void:
	if state == null or not state.players.has(pid):
		return
	var u: Dictionary = state.players[pid]
	if not bool(u.get("alive", false)) or int(u.get("hp", 0)) > 0:
		return
	# 演出卡窗口：这个窗口内不会被击败
	if bool((u.get("flags", {}) as Dictionary).get("unbeatable", false)):
		u["hp"] = 0
		state.log({"type": "UNBEATABLE", "player": pid})
		return
	# 词条可以先一步决定「这次死亡要不要真的判」：
	#   无视毅力 → execute=true，直接死，不给自救机会
	#   毅力     → 带 survive 标记的状态还有层数时，吃掉一层，血留在 0 但不被击败
	# 内核不认识这两个词条名，只认 execute 开关与状态定义里的 survive 字段。
	var dctx := {
		"source_id": killer_id, "owner_id": pid, "target_id": pid,
		"execute": bool(opts.get("execute", false)),
		"card": current_card(), "active_card": current_card(),
		"state": state
	}
	emit_event("before_death", dctx)
	if not bool(dctx.get("execute", false)):
		var shield_sid := _survive_charge(pid)
		if shield_sid != "":
			_consume_one_stack(pid, shield_sid)
			u["hp"] = 0
			state.log({"type": "RESOLVE_KEEP", "player": pid, "status": shield_sid})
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

# 带 survive 标记的状态（毅力）还剩几次救命：返回状态 id；没有则返回空串。
func _survive_charge(pid: String) -> String:
	if not state.players.has(pid):
		return ""
	var all: Dictionary = state.players[pid].get("statuses", {})
	for sid in all.keys():
		var def: Dictionary = content.get_status(str(sid))
		if bool(def.get("survive", false)) and int((all[sid] as Dictionary).get("stacks", 0)) > 0:
			return str(sid)
	return ""


func _consume_one_stack(pid: String, sid: String) -> void:
	var all: Dictionary = state.players[pid].get("statuses", {})
	if not all.has(sid):
		return
	var inst: Dictionary = all[sid]
	inst["stacks"] = int(inst.get("stacks", 0)) - 1
	if int(inst["stacks"]) <= 0:
		all.erase(sid)
	state.players[pid]["statuses"] = all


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

# 追打：卡牌结算后，手牌里满足「-追打【…】」的卡要立即打出。
# 触发条件是本次结算产生的事实（受击状态 / 位移），由结算事务收集后传进来。
# 一次结算只开一次窗口；先手（结算发起者）拥有优先权，放弃后让给对手。
var _follow_up_depth := 0

func open_follow_up(triggers: Array, actor_id: String, others: Array = []) -> bool:
	if state == null or triggers.is_empty() or _follow_up_depth > 0 or _ended:
		return false
	var order: Array = [actor_id]
	for o in others:
		if str(o) != actor_id and not order.has(str(o)):
			order.append(str(o))
	var prioritized: Array = []
	for uid in order:
		if _status_flag(str(uid), "follow_up_priority"):
			prioritized.append(str(uid))
	for uid in order:
		if not prioritized.has(str(uid)):
			prioritized.append(str(uid))
	_follow_up_depth = 1
	_ask_follow_up_at(prioritized, 0, triggers.duplicate(), actor_id)
	return true


func _ask_follow_up_at(order: Array, index: int, triggers: Array, actor_id: String) -> void:
	if state == null or _ended or index >= order.size():
		_follow_up_depth = 0
		return
	var uid := str(order[index])
	if not state.is_alive(uid):
		_ask_follow_up_at(order, index + 1, triggers, actor_id)
		return
	var card_id := _follow_up_candidate(uid, triggers)
	if card_id == "":
		_ask_follow_up_at(order, index + 1, triggers, actor_id)
		return
	var prompt := {
		"type": "CHOOSE_OPTION",
		"kind": "FOLLOW_UP",
		"player_id": uid,
		"text": "可以追打，是否立即打出「%s」？" % str(content.get_card(card_id).get("name", card_id)),
		"triggers": triggers,
		"options": [
			{"label": "不追打"},
			{"label": "追打", "card_id": card_id}
		]
	}
	ask(prompt, func(choice: Dictionary) -> void:
		if int(choice.get("index", 0)) == 1:
			state.log({"type": "FOLLOW_UP", "player": uid, "card": card_id})
			var played := play_card(uid, card_id, _follow_up_target(uid, triggers), {"follow_up": true, "force": true})
			if played:
				return
		_ask_follow_up_at(order, index + 1, triggers, actor_id)
	)


func _follow_up_candidate(uid: String, triggers: Array) -> String:
	if not state.players.has(uid):
		return ""
	var u: Dictionary = state.players[uid]
	for cid in (u.get("hand", []) as Array):
		var c: Dictionary = content.get_card(str(cid))
		if c.is_empty():
			continue
		var need: Array = c.get("follow_up", [])
		if need.is_empty():
			continue
		for t in need:
			if triggers.has(str(t)):
				return str(cid)
	return ""


func _follow_up_target(uid: String, triggers: Array) -> String:
	for t in triggers:
		if state.players.has(str(t)) and str(t) != uid and state.is_alive(str(t)):
			return str(t)
	return ""


func end_follow_up() -> void:
	_follow_up_depth = 0


func check_win() -> void:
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
		"CHARGE":
			return charge(str(action.get("player", "")))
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
	_card_stack.clear()
	_reaction_depth = 0
	_follow_up_depth = 0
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
