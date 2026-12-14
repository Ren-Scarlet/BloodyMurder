extends RefCounted
class_name BattleKernel

const BattleFlowController = preload("res://core/battle/BattleFlow.gd")
const BattleActionController = preload("res://core/battle/BattleAction.gd")
const BattleTriggerController = preload("res://core/battle/BattleTrigger.gd")
const BattleFollowUpController = preload("res://core/battle/BattleFollowUp.gd")
const BattleOutcomeController = preload("res://core/battle/BattleOutcome.gd")
const BattleCardRulesController = preload("res://core/battle/BattleCardRules.gd")
const BattleCardPlayController = preload("res://core/battle/BattleCardPlay.gd")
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
	return _flow.end_turn(pid) if _flow != null else false

# ---------------------------------------------------------------- 援助
# 援助不进入手牌；只有构筑携带者本人可以使用，冷却状态按队伍实例共享保存。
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

