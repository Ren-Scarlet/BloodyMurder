extends RefCounted
class_name BattleResolution

const BattleMovementScript = preload("res://core/battle/BattleMovement.gd")
#
# 一次出牌的结算事务：把「打出一张卡」展开成「对多个对手依次一对一结算」。
# 规格见 docs/结算流程.md。这里只做流程编排，所有原子效果仍走 BattleOps。
#
# 阶段（对应文档 1~8）：
#   EFFECT   1/4  前置效果：抽牌、回能、加盾、状态、派生。整张卡只执行一次。
#   COLLECT  2    按座位顺位收集响应（只记录，不立即结算）。
#   REACTOR  4    响应卡的非伤害效果（加盾、取消、回能）。
#   UNIT     5~8  逐目标：MOVE（仅首单元）→ 重判距离 → DAMAGE → HIT → AFTER。
#
# 关键约束：
# - 敌人伤害与命中效果每个结算单元重复一次；前置效果只一次。
# - 每个单元开始前用当前位置重判射程，位移导致够不到就整段跳过。
# - 相杀双方伤害都落地后再统一判定死亡（defer_death），避免「先手必赢」。

const PHASE_EFFECT := "EFFECT"
const PHASE_MOVE := "MOVE"
const PHASE_DAMAGE := "DAMAGE"
const PHASE_AFTER := "AFTER"

var kernel = null
var state = null
var content = null
var actor_id := ""
var card: Dictionary = {}
var ctx: Dictionary = {}
var event := "card_played"
var items: Array = []          # [{target_id, reactor}]
var reactors: Array = []       # [{uid, card_id, card, cost, reaction}]
var cancelled := false
var _actor_rush_movement_done := false
var cancel_reason := ""
var _no_response := false
var _window_unbeatable := false
var _window_no_instant_effects := false

var _prev_phase := "ACTION"
var _finished := false
var _triggers: Array = []       # 兼容旧触发标记
var _trigger_records: Array = [] # 按实际目标保存的卡牌/效果/受击状态事实
var _locked: Array = []         # 被拦截锁住移动的单位（结算结束解除）


func setup(p_kernel, p_actor: String, p_card: Dictionary, p_ctx: Dictionary) -> void:
	kernel = p_kernel
	state = p_kernel.state
	content = p_kernel.content
	actor_id = p_actor
	card = p_card
	ctx = p_ctx


# ---------------------------------------------------------------- 主流程

func run() -> void:
	if state == null or kernel == null:
		return
	_prev_phase = state.phase
	state.phase = "RESOLVE"
	kernel.enter_resolution()
	kernel.push_resolving_card(card)
	_begin_card_window(actor_id, card)
	kernel.emit_event("card_played", ctx)
	if kernel.is_exclusive_card(actor_id, card):
		kernel.emit_event("exclusive_card_played", ctx)

	if bool(ctx.get("cancelled", false)):
		cancelled = true
		cancel_reason = str(ctx.get("cancel_reason", ""))
		_finish()
		return

	# 词条策略：即时效果/激活（instant）不进响应窗口，立即结算；
	# 不可响应/追加打出/演出卡（no_response）让响应窗口收集不到任何响应者。
	_no_response = bool(kernel.keyword_policy(card, _fork_ctx(actor_id), "no_response", false))
	if bool(kernel.keyword_policy(card, _fork_ctx(actor_id), "instant", false)):
		state.log({"type": "INSTANT_CARD", "player": actor_id, "card": str(card.get("id", ""))})
		_after_collect()
		return

	# 1. 响应窗口：按顺位收集。卡的主要效果要等响应结束才结算，
	#    所以「见切」取消时，抽牌/前进都还没发生。
	_collect(0)


func _should_stop() -> bool:
	return cancelled or not kernel.is_running() or state == null


# 延迟卡等「不算一次正常打出」的结算：不进响应窗口，直接对存下来的目标结算。
func run_immediate() -> void:
	if state == null or kernel == null:
		return
	_prev_phase = state.phase
	kernel.enter_resolution()
	kernel.push_resolving_card(card)
	_begin_card_window(actor_id, card)
	var it := {"target_id": str(ctx.get("target_id", "")), "reactor": {}}
	_exec_phase(card, _fork_ctx(actor_id), PHASE_EFFECT)
	if not _should_stop():
		_do_move(it)
	if not _should_stop():
		_do_damage(it)
	if not _should_stop():
		_do_after(it)
	kernel.pop_resolving_card()
	kernel.leave_resolution()
	_end_card_window(actor_id)
	kernel.changed.emit()


func _begin_card_window(pid: String, active_card: Dictionary) -> void:
	var window_ctx := _fork_ctx(pid)
	window_ctx["card"] = active_card
	window_ctx["active_card"] = active_card
	window_ctx["active_card_owner"] = pid
	if bool(kernel.keyword_policy(active_card, window_ctx, "cannot_be_defeated", false)):
		kernel.push_undefeatable(pid)
		_window_unbeatable = true
	if bool(kernel.keyword_policy(active_card, window_ctx, "no_instant_effects", false)):
		kernel.push_no_instant_effects()
		_window_no_instant_effects = true


func _end_card_window(pid: String) -> void:
	if _window_no_instant_effects:
		kernel.pop_no_instant_effects()
		_window_no_instant_effects = false
	if _window_unbeatable:
		kernel.pop_undefeatable(pid)
		_window_unbeatable = false


func _finish() -> void:
	if _finished:
		return
	_finished = true
	_clear_locks()
	if cancelled:
		state.log({"type": "CARD_COUNTERED", "player": actor_id, "card": str(card.get("id", "")),
			"reason": cancel_reason})
		kernel.emit_event("card_cancelled", ctx)
	else:
		if kernel.is_exhaust_card(card):
			var pid := str(ctx.get("played_card_id", card.get("id", "")))
			var u: Dictionary = state.players.get(actor_id, {})
			(u.get("discard", []) as Array).erase(pid)
			(u.get("set_aside", []) as Array).append(pid)
		kernel.emit_event("card_resolved", ctx)
	if state != null and state.phase == "RESOLVE":
		state.phase = _prev_phase if _prev_phase != "RESOLVE" else "ACTION"
	kernel.pop_resolving_card()
	kernel.leave_resolution()
	_end_card_window(actor_id)
	kernel.changed.emit()
	if bool(ctx.get("flip_page_pending", false)):
		return
	kernel.settle_after(actor_id)
	var others: Array = []
	for r in reactors:
		var reactor_id := str(r["uid"])
		if not others.has(reactor_id):
			others.append(reactor_id)
	for item in items:
		var target_id := str((item as Dictionary).get("target_id", ""))
		if target_id != "" and target_id != actor_id and not others.has(target_id):
			others.append(target_id)
	if bool(ctx.get("follow_up", false)):
		kernel.continue_follow_up(_trigger_records if not cancelled else [], actor_id, others)
		return
	# 追打窗口：先手玩家优先；实际受击/位移目标与响应参战者共同构成参与者。
	if not cancelled and not _trigger_records.is_empty():
		kernel.open_follow_up(_trigger_records, actor_id, others)


func _clear_locks() -> void:
	for pid in _locked:
		var u: Dictionary = state.players.get(str(pid), {})
		if u.is_empty():
			continue
		var f: Dictionary = u.get("flags", {})
		f.erase("move_locked")
		u["flags"] = f
	_locked.clear()


# ---------------------------------------------------------------- 响应收集

func _seat_order() -> Array:
	# 从出牌者的下家开始，顺时针一圈；出牌者自己不参与
	var out: Array = []
	if state == null or state.order.is_empty():
		return out
	var n: int = state.order.size()
	var start: int = state.order.find(actor_id)
	if start < 0:
		start = 0
	for off in range(1, n + 1):
		var uid := str(state.order[(start + off) % n])
		if uid == actor_id:
			continue
		if state.is_alive(uid):
			out.append(uid)
	return out


func _collect(i: int) -> void:
	if _should_stop():
		_after_collect()
		return
	var order := _seat_order()
	if i >= order.size():
		_after_collect()
		return
	var uid := str(order[i])
	var cand := _reaction_of(uid)
	if cand.is_empty():
		_collect(i + 1)
		return
	# 词条可以在询问前直接封掉这次响应（不可响应 / 仅目标可以响应）
	var rq := _fork_ctx(actor_id)
	rq["player_id"] = uid
	rq["target_id"] = str(ctx.get("target_id", ""))
	rq["reaction_card"] = str(cand["card_id"])
	rq["reaction_blocked"] = false
	kernel.emit_event("before_reaction", rq)
	if bool(rq.get("reaction_blocked", false)):
		_collect(i + 1)
		return
	var prompt := {
		"type": "CHOOSE_OPTION",
		"kind": "REACTION",
		"event": event,
		"player_id": uid,
		"text": "%s 打出「%s」，是否响应？" % [_name_of(actor_id), str(card.get("name", card.get("id", "卡牌")))],
		"options": [
			{"label": "不响应"},
			{"label": "%s（%d 能量）" % [str((cand["card"] as Dictionary).get("name", cand["card_id"])), int(cand["cost"])],
				"card_id": str(cand["card_id"])}
		]
	}
	kernel.ask(prompt, func(choice: Dictionary) -> void:
		if int(choice.get("index", 0)) == 1:
			reactors.append(cand)
		_collect(i + 1)
	)


# 找出这个单位此刻能用来响应的第一张卡（每人每次最多一张）
func _reaction_of(uid: String, reaction_event: String = "") -> Dictionary:
	var u: Dictionary = state.players.get(uid, {})
	if u.is_empty() or not state.is_alive(uid):
		return {}
	# 不可响应 / 追加打出 / 演出卡：这张卡不让任何人响应
	if _no_response:
		return {}
	var expected_event := reaction_event if reaction_event != "" else event
	var same_team: bool = state.team_of(uid) == state.team_of(actor_id)
	# 响应合法性：这张卡上的词条规定「只能被带哪些词条的卡响应」
	# 快速：只能被 快速／神速 响应；神速：只能被 神速 响应。
	var gate := _reaction_gate()
	for cid in (u.get("hand", []) as Array):
		var c: Dictionary = content.get_card(str(cid))
		if c.is_empty():
			continue
		var r = c.get("reaction", null)
		if not (r is Dictionary):
			continue
		if not ((r as Dictionary).get("on", []) as Array).has(expected_event):
			continue
		if not gate.is_empty() and not _matches_gate(c, uid, gate):
			continue
		if uid == actor_id and not bool((r as Dictionary).get("allow_self", false)):
			continue
		var scope := str((r as Dictionary).get("for", "any"))
		if scope == "enemy" and same_team:
			continue
		if scope == "ally" and not same_team:
			continue
		# 队友可以响应，但只能打能力卡：带「攻击」「防御」标签的一律不行
		if same_team and _is_attack_or_defense(c):
			continue
		var cost := int((r as Dictionary).get("cost", c.get("cost", 0)))
		if int(u.get("energy", 0)) < cost:
			continue
		var rctx := _fork_ctx(uid)
		if (r as Dictionary).has("when") and not kernel.check((r as Dictionary)["when"], rctx):
			continue
		return {"uid": uid, "card_id": str(cid), "card": c, "cost": cost, "reaction": r}
	return {}


func _is_attack_or_defense(c: Dictionary) -> bool:
	var tags: Array = c.get("tags", [])
	return tags.has("攻击") or tags.has("防御")


# 这张卡（本次结算的实际词条）允许哪些词条的卡来响应。空数组 = 不限制。
# 多张同时带限制时取交集（快速 ∩ 神速 = 神速），这是词条本身的口径。
func _reaction_gate() -> Array:
	var gate: Array = []
	var seen := false
	for kid in _keywords_of(card, actor_id):
		var kdef: Dictionary = content.get_keyword(str(kid))
		var g = kdef.get("reaction_gate", null)
		if g == null:
			var kp = kdef.get("policy", null)
			if kp is Dictionary:
				g = (kp as Dictionary).get("reaction_gate", null)
		if not (g is Array):
			continue
		if not seen:
			gate = (g as Array).duplicate()
			seen = true
		else:
			var cur: Array = g
			gate = gate.filter(func(x): return cur.has(x))
	return gate


func _keywords_of(c: Dictionary, owner: String) -> Array:
	if kernel == null:
		return (c.get("keywords", []) as Array)
	var ectx := _fork_ctx(owner)
	ectx["card"] = c
	return kernel.effective_keywords(c, ectx)


func _matches_gate(c: Dictionary, uid: String, gate: Array) -> bool:
	var kws: Array = _keywords_of(c, uid)
	for g in gate:
		if kws.has(str(g)):
			return true
	state.log({"type": "REACTION_GATED", "player": uid, "card": str(c.get("id", "")), "gate": gate})
	return false


func _after_collect() -> void:
	if _should_stop() or cancelled:
		_finish()
		return
	# 3. 响应卡的非伤害效果：统一在配对前落地（加盾要挡得住伤害）
	for r in reactors:
		var uid := str(r["uid"])
		if not state.is_alive(uid):
			continue
		var rctx := _fork_ctx(uid)
		_pay_reaction(r, rctx)
		if _should_stop():
			_finish()
			return
	# 4. 配对
	_build_items()
	if items.is_empty():
		# 没有目标也没有响应者：只结算卡自身效果与位移，不进入伤害
		_exec_phase(card, _fork_ctx(actor_id), PHASE_EFFECT)
		if _should_stop():
			_finish()
			return
		_do_move({"target_id": "", "reactor": {}})
		_finish()
		return
	# 5. 逐单元结算
	_unit(0)


func _pay_reaction(r: Dictionary, rctx: Dictionary, reaction_event: String = "", damage_ctx: Dictionary = {}) -> void:
	var uid := str(r["uid"])
	var cid := str(r["card_id"])
	var u: Dictionary = state.players.get(uid, {})
	if u.is_empty() or not (u.get("hand", []) as Array).has(cid):
		return
	var cost := int(r["cost"])
	if int(u.get("energy", 0)) < cost:
		return
	var resolved_event := reaction_event if reaction_event != "" else event
	u["energy"] = int(u.get("energy", 0)) - cost
	(u["hand"] as Array).erase(cid)
	(u["discard"] as Array).append(cid)
	state.log({"type": "REACTION", "player": uid, "card": cid, "to": resolved_event})
	var rcard: Dictionary = r["card"]
	kernel.note_card_played(uid, rcard)
	kernel.emit_event("reaction_played", {
		"source_id": uid, "owner_id": uid, "target_id": str(rctx.get("target_id", ctx.get("target_id", ""))),
		"card": rcard, "reaction_to": resolved_event, "state": state
	})
	kernel.push_resolving_card(rcard)
	if resolved_event == "before_damage":
		# 受伤响应只执行防御/位移阶段；cancel 只取消当前目标这次伤害，
		# 不得把整张攻击卡标记为 CARD_COUNTERED。
		_exec_damage_reaction(rcard, rctx, damage_ctx)
	else:
		_exec_phase(rcard, rctx, PHASE_EFFECT)
	kernel.pop_resolving_card()
	if bool(rctx.get("cancelled", false)):
		if resolved_event == "before_damage":
			damage_ctx["cancelled"] = true
			damage_ctx["cancel_reason"] = str(rctx.get("cancel_reason", ""))
		else:
			cancelled = true
			cancel_reason = str(rctx.get("cancel_reason", ""))
			ctx["cancelled"] = true
			ctx["cancel_reason"] = cancel_reason
	if bool(rcard.get("exhaust", false)) or (rcard.get("tags", []) as Array).has("消耗"):
		(u.get("discard", []) as Array).erase(cid)
		(u.get("set_aside", []) as Array).append(cid)


func _exec_damage_reaction(rcard: Dictionary, rctx: Dictionary, damage_ctx: Dictionary) -> void:
	for phase in [PHASE_EFFECT, PHASE_MOVE]:
		for op in _ops_of_phase(rcard, phase):
			BattleOps.exec(kernel, op, rctx)
			if bool(rctx.get("cancelled", false)) or not kernel.is_running():
				break
		if bool(rctx.get("cancelled", false)) or not kernel.is_running():
			break


# ---------------------------------------------------------------- 受伤响应窗口

# 实际目标在移动后确认、伤害落地前，只有该受击目标能打出 before_damage 响应。
# 每个结算目标只开一次窗口；多段伤害共用这次防御结果。
func _collect_damage_reaction(target_id: String, callback: Callable) -> void:
	var is_attack := (card.get("tags", []) as Array).has("攻击") or str(card.get("type", "")) == "attack"
	if _should_stop() or _no_response or not is_attack or _ops_of_phase(card, PHASE_DAMAGE).is_empty() or not state.is_alive(target_id):
		callback.call({})
		return
	var cand := _reaction_of(target_id, "before_damage")
	if cand.is_empty():
		callback.call({})
		return
	var rq := _fork_ctx(actor_id)
	rq["event"] = "before_damage"
	rq["reaction_event"] = "before_damage"
	rq["player_id"] = target_id
	rq["target_id"] = target_id
	rq["reaction_card"] = str(cand["card_id"])
	rq["reaction_blocked"] = false
	kernel.emit_event("before_reaction", rq)
	if bool(rq.get("reaction_blocked", false)):
		callback.call({})
		return
	var prompt := {
		"type": "CHOOSE_OPTION",
		"kind": "DAMAGE_REACTION",
		"event": "before_damage",
		"player_id": target_id,
		"target_id": target_id,
		"text": "你即将受到「%s」的伤害，是否使用防御响应？" % str(card.get("name", card.get("id", "攻击卡"))),
		"options": [
			{"label": "不响应"},
			{"label": "%s（%d 能量）" % [str((cand["card"] as Dictionary).get("name", cand["card_id"])), int(cand["cost"])],
				"card_id": str(cand["card_id"])}
		]
	}
	kernel.ask(prompt, func(choice: Dictionary) -> void:
		var damage_ctx := {"target_id": target_id, "cancelled": false}
		if int(choice.get("index", 0)) == 1:
			var rctx := _fork_ctx(target_id)
			rctx["target_id"] = target_id
			_pay_reaction(cand, rctx, "before_damage", damage_ctx)
		callback.call(damage_ctx)
	)


# ---------------------------------------------------------------- 配对队列

func _build_items() -> void:
	var want: Dictionary = {}
	for t in _strike_targets():
		want[str(t)] = {"target_id": str(t), "reactor": {}}
	for r in reactors:
		# 攻击响应者参与相杀；带闪避词条的响应者也要进入目标结算，以便在攻击者移动后判定闪避。
		var uid := str(r["uid"])
		var evade_response := bool(kernel.keyword_policy(r.get("card", {}), _fork_ctx(uid), "evade", false))
		if not _is_attack_reaction(r) and not evade_response:
			continue
		if want.has(uid):
			want[uid]["reactor"] = r
		else:
			want[uid] = {"target_id": uid, "reactor": r}
		# 分身响应：本体若在敌方攻击范围内仍要受伤（词条原文）
		var owner := str(state.players.get(uid, {}).get("clone_owner", ""))
		if owner != "" and state.is_alive(owner) and not want.has(owner):
			want[owner] = {"target_id": owner, "reactor": {}}
	# 顺位决定结算顺序，和响应顺序保持一致；
	# 带「迅捷」的响应者插到最前面（多个迅捷之间仍按顺位）。
	var swift: Array = []
	var rest: Array = []
	for uid in _seat_order():
		if not want.has(uid):
			continue
		if _reactor_swift(want[uid]):
			swift.append(want[uid])
		else:
			rest.append(want[uid])
		want.erase(uid)
	items.append_array(swift)
	items.append_array(rest)
	for uid in want.keys():
		items.append(want[uid])


func _reactor_swift(it: Dictionary) -> bool:
	var r = it.get("reactor", {})
	if not (r is Dictionary) or (r as Dictionary).is_empty():
		return false
	var uid := str(r["uid"])
	return bool(kernel.keyword_policy(r["card"], _fork_ctx(uid), "priority_resolve", false))


func _is_attack_reaction(r: Dictionary) -> bool:
	var c: Dictionary = r["card"]
	if (c.get("tags", []) as Array).has("攻击"):
		return true
	for op in _ops_of_phase(c, PHASE_DAMAGE):
		var sel = op.get("target", "selected")
		if sel is String and str(sel) in ["caster", "source", "enemy", "all_enemies"]:
			return true
		if sel is Dictionary and str((sel as Dictionary).get("side", "self")) != "self":
			return true
	return false


# 这张卡「移动之后」能打到谁：把卡内移动力并进射程一起筛
func _strike_targets() -> Array:
	var ops := _ops_of_phase(card, PHASE_DAMAGE)
	if ops.is_empty():
		return []
	var extra := _move_budget()
	var tctx := _fork_ctx(actor_id)
	var out: Array = []
	for op in ops:
		var sel = op.get("target", "selected")
		if sel is Dictionary and extra > 0 and (sel as Dictionary).has("range"):
			var wide: Dictionary = (sel as Dictionary).duplicate()
			wide["range"] = int((sel as Dictionary).get("range", 0)) + extra
			sel = wide
		# 这里要解析「本次实际选中的目标」，不能使用 UI 候选池；
		# selected 的候选池会包含所有可选单位，导致未被选中的单位也进入结算队列。
		var selected_id := str(tctx.get("target_id", ""))
		if sel is String and str(sel) in ["selected", "target"] and selected_id == "":
			var card_selector = card.get("target", "self")
			if str(card_selector) in ["self", ""]:
				continue
			sel = card_selector
			if sel is Dictionary and extra > 0 and (sel as Dictionary).has("range"):
				var card_wide: Dictionary = (sel as Dictionary).duplicate()
				card_wide["range"] = int(card_wide.get("range", 0)) + extra
				sel = card_wide
		var resolved_targets: Array = kernel.resolve_targets(sel, tctx)
		for t in resolved_targets:
			if not out.has(str(t)):
				out.append(str(t))
	# 分身：先手打这个单位时，目标与分身一起结算
	var extra_targets: Array = []
	for tid in out:
		for c in state.clones_of(str(tid)):
			if not out.has(str(c)) and not extra_targets.has(str(c)):
				extra_targets.append(str(c))
	out.append_array(extra_targets)
	return out


func _move_budget() -> int:
	var total := 0
	for op in _ops_of_phase(card, PHASE_MOVE):
		total += maxi(1, int(op.get("distance", 1)))
	return total


# ---------------------------------------------------------------- 逐单元结算

func _unit(i: int) -> void:
	if _should_stop():
		_finish()
		return
	if i >= items.size():
		_finish()
		return
	var it: Dictionary = items[i]
	var tid := str(it["target_id"])

	# 前置效果 + 移动只在第一个单元执行：整张卡只前进、只抽一次
	if i == 0:
		_exec_phase(card, _fork_ctx(actor_id), PHASE_EFFECT)
		if _should_stop():
			_finish()
			return
		_do_move(it)
		if _should_stop():
			_finish()
			return

	# 位移后重判：够不到就跳过这个单元（不结算伤害，也不结算回击）
	if not _reachable(tid):
		state.log({"type": "STRIKE_SKIPPED", "player": actor_id, "target": tid, "reason": "range"})
		_unit(i + 1)
		return
	if _domain_blocked(tid):
		state.log({"type": "STRIKE_SKIPPED", "player": actor_id, "target": tid, "reason": "domain"})
		_unit(i + 1)
		return

	var pos_before := int(state.players.get(tid, {}).get("position", -1))
	var damage_seq_before := int(state.seq)
	state.log({"type": "STRIKE", "player": actor_id, "target": tid})
	var uctx := _fork_ctx(actor_id)
	uctx["target_id"] = tid
	kernel.emit_event("before_unit", uctx)
	_apply_intercept(tid)
	_collect_damage_reaction(tid, func(damage_ctx: Dictionary) -> void:
		_resolve_unit_damage(i, it, tid, pos_before, damage_seq_before, damage_ctx)
	)


func _resolve_unit_damage(i: int, it: Dictionary, tid: String, pos_before: int, damage_seq_before: int, damage_ctx: Dictionary) -> void:
	if _should_stop():
		_finish()
		return
	# 防御响应可能改变目标位置；移动后必须再次检查原攻击是否仍能命中。
	if not _reachable(tid):
		state.log({"type": "STRIKE_SKIPPED", "player": actor_id, "target": tid, "reason": "damage_response_range"})
		_track_triggers(tid, pos_before, false)
		_unit(i + 1)
		return
	if bool(damage_ctx.get("cancelled", false)):
		state.log({"type": "DAMAGE_CANCELLED", "player": actor_id, "target": tid,
			"reason": str(damage_ctx.get("cancel_reason", "damage_response"))})
	else:
		_do_damage(it, damage_ctx)

	# 重复一次：再对目标结算一遍伤害（不消耗能量；当前防御响应窗口不重复弹出）
	var rep := int(kernel.keyword_policy(card, _fork_ctx(actor_id), "repeat", 0))
	if rep > 0 and not cancelled and not bool(damage_ctx.get("cancelled", false)) and state.is_alive(actor_id) and state.is_alive(tid):
		var rctx2 := _fork_ctx(actor_id)
		rctx2["target_id"] = tid
		rctx2["defer_death"] = true
		rctx2["repeat"] = true
		state.log({"type": "REPEAT", "player": actor_id, "target": tid})
		_exec_phase(card, rctx2, PHASE_DAMAGE)

	# 相杀：双方伤害都落地后再一起判定死亡
	if not cancelled:
		kernel.check_death(tid, actor_id, _death_opts())
		if state.is_alive(actor_id):
			kernel.check_death(actor_id, tid)
	_track_triggers(tid, pos_before, _was_damaged_since(tid, damage_seq_before))
	_do_after(it)
	_unit(i + 1)


# 记录「本次结算产生了什么事实」，供追打判断（受击状态 / 位移 / 命中）
func _was_damaged_since(tid: String, seq_before: int) -> bool:
	for entry in state.action_log:
		if not (entry is Dictionary):
			continue
		var e: Dictionary = entry
		if int(e.get("seq", 0)) <= seq_before:
			continue
		if str(e.get("type", "")) == "DAMAGE" and str(e.get("target", "")) == tid:
			if int(e.get("amount", 0)) > 0 or int(e.get("absorbed", 0)) > 0:
				return true
	return false


# 只记录本次结算真正产生的追打条件，不能因为目标被列入队列就自动触发。
func _track_triggers(tid: String, pos_before: int, was_hit: bool) -> void:
	if tid == "" or not state.players.has(tid):
		return
	var unit: Dictionary = state.players[tid]
	var moved := int(unit.get("position", -1)) != pos_before
	var unit_triggers: Array = []
	var effects: Array = []
	if moved:
		unit_triggers.append_array(["位移", "move"])
		for op in _ops_of_phase(card, PHASE_MOVE):
			var op_name := str(op.get("op", ""))
			if op_name != "" and not effects.has(op_name):
				effects.append(op_name)
	if was_hit:
		unit_triggers.append_array(["命中", "伤害", "damage"])
		for op in _ops_of_phase(card, PHASE_DAMAGE):
			var op_name := str(op.get("op", ""))
			if op_name != "" and not effects.has(op_name):
				effects.append(op_name)
		for sid in (unit.get("statuses", {}) as Dictionary).keys():
			var status_id := str(sid)
			var def: Dictionary = content.get_status(status_id)
			if bool(def.get("hit_state", false)):
				var status_name := str(def.get("name", status_id))
				unit_triggers.append_array([status_id, status_name, "受击状态"])
	if moved or was_hit:
		unit_triggers.append(tid)
		var unique_triggers: Array = []
		for trigger in unit_triggers:
			if not unique_triggers.has(str(trigger)):
				unique_triggers.append(str(trigger))
		var unique_effects: Array = []
		for effect in effects:
			if not unique_effects.has(str(effect)):
				unique_effects.append(str(effect))
		var record := {
			"source_id": actor_id,
			"target_id": tid,
			"triggers": unique_triggers,
			"effects": unique_effects,
			"card_id": str(card.get("id", "")),
			"card_name": str(card.get("name", ""))
		}
		_trigger_records.append(record)
		for trigger in unique_triggers:
			if not _triggers.has(str(trigger)):
				_triggers.append(str(trigger))


func _repeat_times() -> int:
	return int(kernel.keyword_policy(card, _fork_ctx(actor_id), "repeat", 0))


func _domain_blocked(tid: String) -> bool:
	if state.domains.is_empty():
		return false
	var act_domains: Array = state.domains_covering(actor_id)
	var tgt_domains: Array = state.domains_covering(tid)
	if tgt_domains.is_empty():
		return false
	for d in tgt_domains:
		var owner := str((d as Dictionary).get("owner", ""))
		# 我在领域里（或我就是领域主）就能影响领域内目标
		var inside := false
		for ad in act_domains:
			if int((ad as Dictionary).get("center", -1)) == int((d as Dictionary).get("center", -1)):
				inside = true
				break
		if not inside and owner != actor_id:
			return true
	return false


func _apply_intercept(tid: String) -> void:
	if tid == "" or not state.players.has(tid):
		return
	if not bool(kernel.keyword_policy(card, _fork_ctx(actor_id), "intercept", false)):
		return
	# 霸体目标忽视拦截；抓取可越过目标的霸体拦截免疫。
	var ignores_armor := bool(kernel.keyword_policy(card, _fork_ctx(actor_id), "ignore_armor", false))
	if (kernel.status_flag(tid, "ignore_intercept") and not ignores_armor) or bool(kernel.keyword_policy(card, _fork_ctx(actor_id), "ignore_intercept", false)):
		return
	# 无法干预：不被拦截影响
	if bool(kernel.keyword_policy(card, _fork_ctx(actor_id), "no_interfere", false)):
		return
	var u: Dictionary = state.players[tid]
	var f: Dictionary = u.get("flags", {})
	f["move_locked"] = true
	u["flags"] = f
	if not _locked.has(tid):
		_locked.append(tid)
	state.log({"type": "INTERCEPT", "player": actor_id, "target": tid})


# 拖拽遇到攻击响应干预时，优先拖拽能被本卡命中的响应者。
# 候选顺序沿用本次结算顺序（迅捷优先，其余按座位顺序）；
# 若所有干预目标都不在本卡可命中范围内，则回退到原始选定目标。
func _drag_target_for_move(original_target_id: String) -> String:
	if original_target_id == "" or not state.players.has(original_target_id) or not state.is_alive(original_target_id):
		return original_target_id
	if not bool(kernel.keyword_policy(card, _fork_ctx(actor_id), "drag", false)):
		return original_target_id
	if bool(kernel.keyword_policy(card, _fork_ctx(actor_id), "no_interfere", false)):
		return original_target_id
	for item in items:
		if not (item is Dictionary):
			continue
		var candidate_id := str(item.get("target_id", ""))
		if candidate_id == "" or candidate_id == original_target_id or candidate_id == actor_id:
			continue
		var reactor = item.get("reactor", {})
		if not (reactor is Dictionary) or (reactor as Dictionary).is_empty():
			continue
		if str((reactor as Dictionary).get("uid", "")) != candidate_id:
			continue
		if not state.is_alive(candidate_id):
			continue
		if _reachable(candidate_id):
			state.log({"type": "DRAG_INTERFERENCE_TARGET", "player": actor_id, "original_target": original_target_id, "target": candidate_id})
			return candidate_id
	return original_target_id


func _do_move(it: Dictionary) -> void:
	var intents: Array = []
	var reactor: Dictionary = it.get("reactor", {})
	var reactor_id := ""
	if not reactor.is_empty():
		reactor_id = str(reactor.get("uid", ""))
		if reactor_id != "" and not state.is_alive(reactor_id):
			reactor_id = ""

	# 闪避必须在攻击者完成移动后判定是否仍处于攻击范围，因此作为特殊的后置移动处理。
	var has_evade := reactor_id != "" and bool(kernel.keyword_policy(reactor.get("card", {}), _fork_ctx(reactor_id), "evade", false))
	if has_evade:
		var attacker_ctx := _fork_ctx(actor_id)
		attacker_ctx["target_id"] = _drag_target_for_move(str(ctx.get("target_id", it.get("target_id", ""))))
		attacker_ctx["defer_movement"] = true
		attacker_ctx["movement_intents"] = intents
		attacker_ctx["movement_participants"] = [actor_id]
		for op in _ops_of_phase(card, PHASE_MOVE, actor_id):
			BattleOps.exec(kernel, op, attacker_ctx)
			if not kernel.is_running():
				return
		var attacker_results: Array = BattleMovementScript.new().resolve_simultaneous(state, intents)
		var attacker_moved := false
		for result in attacker_results:
			if bool(result.get("applied", false)) and str(result.get("pid", "")) == actor_id:
				attacker_moved = true
		_emit_movement_results(attacker_results)
		if attacker_moved:
			_resolve_evade(reactor_id)
		return

	var participants: Array = [actor_id]
	if reactor_id != "":
		participants.append(reactor_id)
	var mctx := _fork_ctx(actor_id)
	mctx["target_id"] = _drag_target_for_move(str(ctx.get("target_id", it.get("target_id", ""))))
	mctx["defer_movement"] = true
	mctx["movement_intents"] = intents
	mctx["movement_participants"] = participants
	for op in _ops_of_phase(card, PHASE_MOVE, actor_id):
		BattleOps.exec(kernel, op, mctx)
		if not kernel.is_running():
			return

	if reactor_id != "":
		var rctx := _fork_ctx(reactor_id)
		rctx["target_id"] = str(it.get("target_id", ""))
		rctx["card"] = reactor.get("card", {})
		rctx["active_card"] = reactor.get("card", {})
		rctx["active_card_owner"] = reactor_id
		rctx["is_reaction"] = true
		rctx["defer_movement"] = true
		rctx["movement_intents"] = intents
		rctx["movement_participants"] = participants
		for op in _ops_of_phase(reactor.get("card", {}), PHASE_MOVE, reactor_id):
			BattleOps.exec(kernel, op, rctx)
			if not kernel.is_running():
				return

	if intents.is_empty():
		return
	_emit_movement_results(BattleMovementScript.new().resolve_simultaneous(state, intents))


func _emit_movement_results(results: Array) -> void:
	for result in results:
		if not bool(result.get("applied", false)):
			state.log({"type": "MOVE_CONFLICT", "player": str(result.get("pid", "")), "to": int(result.get("to", -1))})
			continue
		var pid := str(result.get("pid", ""))
		var from_pos := int(result.get("from", -1))
		var to_pos := int(result.get("to", -1))
		state.log({"type": "MOVE", "player": pid, "from": from_pos, "to": to_pos, "mode": str(result.get("mode", "")), "simultaneous": true})
		kernel.emit_event("unit_moved", {
			"source_id": pid, "owner_id": pid, "target_id": pid,
			"from": from_pos, "to": to_pos,
			"path": result.get("path", []), "state": state
		})


func _resolve_evade(reactor_id: String) -> void:
	if not state.is_alive(reactor_id) or not _reachable(reactor_id):
		return
	var unit: Dictionary = state.players[reactor_id]
	var flags: Dictionary = unit.get("flags", {})
	if bool((kernel.control_of(reactor_id) as Dictionary).get("no_move", false)) or bool(flags.get("move_locked", false)):
		state.log({"type": "DODGE_BLOCKED", "player": reactor_id})
		return
	var roll: int = state.rng_range(1, 6)
	var steps := int(floor(float(roll) / 2.0))
	state.log({"type": "DODGE_ROLL", "player": reactor_id, "roll": roll, "steps": steps})
	if steps > 0:
		var attacker_pos := int(state.players[actor_id].get("position", -1))
		var reactor_pos := int(unit.get("position", -1))
		var attacker_cell: Vector2i = state.cell_of(attacker_pos)
		var reactor_cell: Vector2i = state.cell_of(reactor_pos)
		var direction := reactor_cell - attacker_cell
		var result: Dictionary = BattleMovementScript.new().move_direction(state, reactor_id, direction, steps)
		if bool(result.get("ok", false)):
			state.log({"type": "MOVE", "player": reactor_id, "from": int(result["from"]), "to": int(result["to"]), "mode": "evade"})
			kernel.emit_event("unit_moved", {
				"source_id": reactor_id, "owner_id": reactor_id, "target_id": reactor_id,
				"from": int(result["from"]), "to": int(result["to"]),
				"path": result.get("path", []), "state": state
			})
	var success := not _reachable(reactor_id)
	state.log({"type": "DODGE_RESULT", "player": reactor_id, "success": success})


func _reachable(tid: String) -> bool:
	if not state.players.has(tid) or not state.is_alive(tid):
		return false
	if tid == actor_id:
		return true
	var ops := _ops_of_phase(card, PHASE_DAMAGE)
	if ops.is_empty():
		return false
	var tctx := _fork_ctx(actor_id)
	tctx["target_id"] = tid
	for op in ops:
		var sel = op.get("target", "selected")
		if sel is String and str(sel) in ["self", "source", "caster"]:
			return true
		# selected 效果继承卡牌本身的目标规则；否则防御响应位移后仍会无视卡牌射程。
		if sel is String and str(sel) in ["selected", "target"]:
			var card_selector = card.get("target", "self")
			if card_selector is Dictionary or str(card_selector) not in ["self", ""]:
				sel = card_selector
		var reachable_targets: Array = kernel.resolve_targets(sel, tctx)
		if reachable_targets.has(tid):
			return true
	return false


# 这张卡自己是否声明「无视毅力」——判死时要把 execute 传下去
func _death_opts() -> Dictionary:
	return {"execute": bool(kernel.keyword_policy(card, _fork_ctx(actor_id), "pierce_resolve", false))}


func _do_damage(it: Dictionary, damage_ctx: Dictionary = {}) -> void:
	var tid := str(it["target_id"])
	var r = it.get("reactor", {})
	var rcard: Dictionary = {}
	var has_reactor := r is Dictionary and not (r as Dictionary).is_empty()
	if has_reactor:
		rcard = r["card"]
	var tctx := _fork_ctx(actor_id)
	tctx["target_id"] = tid
	# 无视毅力不参与相杀的延迟判死：目标在任一伤害段归零时立即判死。
	tctx["defer_death"] = not bool(kernel.keyword_policy(card, _fork_ctx(actor_id), "pierce_resolve", false))
	if has_reactor and bool(kernel.keyword_policy(rcard, _fork_ctx(str(r["uid"])), "no_hit_effects", false)):
		tctx["suppress_hit_ops"] = true

	var uid := str(r["uid"]) if has_reactor else ""
	if not bool(damage_ctx.get("cancelled", false)):
		_resolve_rush_moves(tid, rcard, has_reactor, uid)
	var main_in_range := _reachable(tid)
	if not main_in_range:
		state.log({"type": "DAMAGE_SKIPPED", "target": tid, "reason": "out_of_range_after_move"})
	var can_clash := has_reactor and main_in_range and not bool(damage_ctx.get("cancelled", false)) and _can_compare_clash(rcard, uid)
	var main_profile: Dictionary = {}
	var response_profile: Dictionary = {}
	var clash_amounts: Dictionary = {}
	if can_clash:
		var rctx_preview := _fork_ctx(uid)
		rctx_preview["target_id"] = tid
		rctx_preview["defer_death"] = true
		main_profile = _build_damage_profile(card, tctx, tid)
		response_profile = _build_damage_profile(rcard, rctx_preview, actor_id)
		can_clash = bool(main_profile.get("valid", false)) and bool(response_profile.get("valid", false))
		if can_clash:
			clash_amounts = _compare_clash_profiles(main_profile, response_profile)

	if not bool(damage_ctx.get("cancelled", false)) and main_in_range:
		if can_clash:
			var adjusted_main := _card_with_clash_profile(card, main_profile, clash_amounts["main"], tid)
			_exec_phase(adjusted_main, tctx, PHASE_DAMAGE)
		else:
			_exec_phase(card, tctx, PHASE_DAMAGE)
	if _should_stop() or not state.is_alive(actor_id):
		return
	if not has_reactor or not state.is_alive(uid):
		return
	# 弹回：不进行相杀，由攻击方承受「被打出/响应出去的那张卡」的伤害
	if bool(kernel.keyword_policy(rcard, _fork_ctx(uid), "reflect", false)) \
			and not bool(kernel.keyword_policy(card, _fork_ctx(actor_id), "no_interfere", false)):
		_reflect(rcard, uid, actor_id)
		return
	var rctx := _fork_ctx(uid)
	rctx["target_id"] = tid
	rctx["reacting"] = true
	var response_unbeatable := bool(kernel.keyword_policy(rcard, rctx, "cannot_be_defeated", false))
	var response_no_instant := bool(kernel.keyword_policy(rcard, rctx, "no_instant_effects", false))
	if response_unbeatable:
		kernel.push_undefeatable(uid)
	if response_no_instant:
		kernel.push_no_instant_effects()
	# 响应卡自身带无视毅力时，同样在其伤害段归零后立即判死。
	rctx["defer_death"] = not bool(kernel.keyword_policy(rcard, _fork_ctx(uid), "pierce_resolve", false))
	kernel.push_resolving_card(rcard)
	if can_clash:
		var adjusted_response := _card_with_clash_profile(rcard, response_profile, clash_amounts["response"], actor_id)
		_exec_phase(adjusted_response, rctx, PHASE_DAMAGE)
	else:
		_exec_phase(rcard, rctx, PHASE_DAMAGE)
	kernel.pop_resolving_card()
	if response_no_instant:
		kernel.pop_no_instant_effects()
	if response_unbeatable:
		kernel.pop_undefeatable(uid)


func _resolve_rush_moves(tid: String, response_card: Dictionary, has_reactor: bool, response_owner: String) -> void:
	var intents: Array = []
	var participants: Array = [actor_id]
	if has_reactor and response_owner != "":
		participants.append(response_owner)
	if not _actor_rush_movement_done:
		var actor_ctx := _fork_ctx(actor_id)
		actor_ctx["target_id"] = tid
		actor_ctx["defer_movement"] = true
		actor_ctx["movement_intents"] = intents
		actor_ctx["movement_participants"] = participants
		for op in _ops_of_phase(card, PHASE_DAMAGE, actor_id):
			if op is Dictionary and str(op.get("op", "")) == "move":
				BattleOps.exec(kernel, op, actor_ctx)
		if bool(kernel.keyword_policy(card, _fork_ctx(actor_id), "rush", false)):
			_actor_rush_movement_done = true
	if has_reactor and state.is_alive(response_owner):
		var response_ctx := _fork_ctx(response_owner)
		response_ctx["target_id"] = tid
		response_ctx["card"] = response_card
		response_ctx["active_card"] = response_card
		response_ctx["active_card_owner"] = response_owner
		response_ctx["is_reaction"] = true
		response_ctx["defer_movement"] = true
		response_ctx["movement_intents"] = intents
		response_ctx["movement_participants"] = participants
		for op in _ops_of_phase(response_card, PHASE_DAMAGE, response_owner):
			if op is Dictionary and str(op.get("op", "")) == "move":
				BattleOps.exec(kernel, op, response_ctx)
	if not intents.is_empty():
		var results: Array = BattleMovementScript.new().resolve_simultaneous(state, intents)
		var attacker_moved := false
		for result in results:
			if bool(result.get("applied", false)) and str(result.get("pid", "")) == actor_id:
				attacker_moved = true
		_emit_movement_results(results)
		if attacker_moved and has_reactor and bool(kernel.keyword_policy(response_card, _fork_ctx(response_owner), "evade", false)):
			_resolve_evade(response_owner)


func _can_compare_clash(response_card: Dictionary, response_owner: String) -> bool:
	var main_is_attack := (card.get("tags", []) as Array).has("攻击") or str(card.get("type", "")) == "attack"
	var response_is_attack := (response_card.get("tags", []) as Array).has("攻击") or str(response_card.get("type", "")) == "attack"
	if not main_is_attack or not response_is_attack:
		return false
	# 霸体攻击不比较伤害：双方完整承受各自卡牌伤害。
	if bool(kernel.keyword_policy(card, _fork_ctx(actor_id), "no_trade", false)):
		return false
	if bool(kernel.keyword_policy(response_card, _fork_ctx(response_owner), "no_trade", false)):
		return false
	return true


func _build_damage_profile(card_def: Dictionary, damage_ctx: Dictionary, target_id: String) -> Dictionary:
	var ops: Array = card_def.get("ops", [])
	var entries: Array = []
	var values: Array = []
	var is_multi := false
	for op_index in range(ops.size()):
		var op = ops[op_index]
		if not (op is Dictionary) or phase_of(op) != PHASE_DAMAGE:
			continue
		if str(op.get("op", "")) != "damage":
			return {"valid": false}
		if op.has("when") and not kernel.check(op["when"], damage_ctx):
			continue
		if op.has("amount_ref") and not op.has("amount"):
			return {"valid": false}
		var targets: Array = BattleOps._ids(kernel, op, damage_ctx, "selected")
		if not targets.has(target_id):
			continue
		var segment_values: Array = []
		var is_segments := op.get("segments", null) is Array and not (op["segments"] as Array).is_empty()
		if is_segments:
			for value in op["segments"]:
				segment_values.append(maxi(0, int(value)))
			if segment_values.size() > 1:
				is_multi = true
		else:
			segment_values.append(maxi(0, BattleOps._number(op, damage_ctx)))
		if segment_values.size() > 1:
			is_multi = true
		entries.append({
			"op_index": op_index,
			"start": values.size(),
			"count": segment_values.size(),
			"is_segments": is_segments
		})
		values.append_array(segment_values)
	return {"valid": not entries.is_empty(), "entries": entries, "values": values, "is_multi": is_multi}


func _compare_clash_profiles(main_profile: Dictionary, response_profile: Dictionary) -> Dictionary:
	var main_values: Array = (main_profile["values"] as Array).duplicate()
	var response_values: Array = (response_profile["values"] as Array).duplicate()
	var compare_count := mini(main_values.size(), response_values.size())
	# 只有双方都是多段时才逐段比较；否则只比较首段，后续段照常命中。
	if not (bool(main_profile.get("is_multi", false)) and bool(response_profile.get("is_multi", false))):
		compare_count = mini(1, compare_count)
	for i in range(compare_count):
		var main_amount := int(main_values[i])
		var response_amount := int(response_values[i])
		if main_amount > response_amount:
			main_values[i] = main_amount - response_amount
			response_values[i] = 0
		elif response_amount > main_amount:
			main_values[i] = 0
			response_values[i] = response_amount - main_amount
		else:
			main_values[i] = 0
			response_values[i] = 0
	return {"main": main_values, "response": response_values}


func _card_with_clash_profile(card_def: Dictionary, profile: Dictionary, adjusted_values: Array, target_id: String) -> Dictionary:
	var out: Dictionary = card_def.duplicate(true)
	var ops: Array = out.get("ops", [])
	var entry_by_index: Dictionary = {}
	for entry in profile.get("entries", []):
		entry_by_index[int((entry as Dictionary)["op_index"])] = entry
	for op_index in range(ops.size()):
		var op = ops[op_index]
		if not (op is Dictionary) or phase_of(op) != PHASE_DAMAGE:
			continue
		if not entry_by_index.has(op_index):
			op["target"] = []
			continue
		var entry: Dictionary = entry_by_index[op_index]
		op["target"] = [target_id]
		var start := int(entry["start"])
		var count := int(entry["count"])
		if bool(entry["is_segments"]):
			var adjusted_segments: Array = []
			for i in range(count):
				adjusted_segments.append(int(adjusted_values[start + i]))
			op["segments"] = adjusted_segments
		else:
			op["amount"] = int(adjusted_values[start])
			op.erase("amount_ref")
	return out


# 弹回：只保留「词条与伤害」，不触发其他效果；仅目标可以响应被弹回的卡。
func _reflect(rcard: Dictionary, from_id: String, to_id: String) -> void:
	state.log({"type": "REFLECT", "player": from_id, "target": to_id})
	var rctx := _fork_ctx(from_id)
	rctx["target_id"] = to_id
	rctx["source_id"] = from_id
	rctx["defer_death"] = true
	rctx["reflect"] = true
	var dealt := false
	for op in _ops_of_phase(rcard, PHASE_DAMAGE):
		if str(op.get("op", "")) != "damage":
			continue
		# 目标改成「打出原来那张卡的人」
		var o2: Dictionary = (op as Dictionary).duplicate(true)
		o2["target"] = to_id
		BattleOps.exec(kernel, o2, rctx)
		dealt = true
		if not kernel.is_running():
			return
	if dealt:
		kernel.check_death(to_id, from_id)


func _do_after(it: Dictionary) -> void:
	var tctx := _fork_ctx(actor_id)
	tctx["target_id"] = str(it["target_id"])
	_exec_phase(card, tctx, PHASE_AFTER)
	var r = it.get("reactor", {})
	if r is Dictionary and not (r as Dictionary).is_empty() and state.is_alive(str(r["uid"])):
		var rctx := _fork_ctx(str(r["uid"]))
		rctx["target_id"] = str(it["target_id"])
		_exec_phase(r["card"], rctx, PHASE_AFTER)


# ---------------------------------------------------------------- 工具

func _exec_phase(card_def: Dictionary, base_ctx: Dictionary, phase: String) -> void:
	base_ctx["state"] = state
	base_ctx["api"] = kernel
	var owner := str(base_ctx.get("owner_id", actor_id))
	var rush := bool(kernel.keyword_policy(card_def, _fork_ctx(owner), "rush", false))
	for op in _ops_of_phase(card_def, phase, owner):
		if phase == PHASE_DAMAGE and rush and str(op.get("op", "")) == "move":
			continue
		BattleOps.exec(kernel, op, base_ctx)
		if cancelled or not kernel.is_running():
			return
		if bool(base_ctx.get("cancelled", false)):
			cancelled = true
			cancel_reason = str(base_ctx.get("cancel_reason", ""))
			return


func _ops_of_phase(card_def: Dictionary, phase: String, owner_id: String = "") -> Array:
	var out: Array = []
	var keyword_owner := owner_id if owner_id != "" else actor_id
	var rush := bool(kernel.keyword_policy(card_def, _fork_ctx(keyword_owner), "rush", false))
	for op in card_def.get("ops", []):
		if not (op is Dictionary):
			continue
		var op_phase := phase_of(op)
		if rush and str(op.get("op", "")) == "move" and not op.has("phase"):
			op_phase = PHASE_DAMAGE
		if op_phase == phase:
			out.append(op)
	return out


# 效果归到哪个结算阶段。卡面可以写 "phase" 覆盖默认归类。
static func phase_of(op: Dictionary) -> String:
	var p := str(op.get("phase", "")).to_upper()
	if p != "":
		return p
	match str(op.get("op", "")):
		"move":
			return PHASE_MOVE
		"damage", "drain", "execute":
			return PHASE_DAMAGE
		_:
			return PHASE_EFFECT


func _fork_ctx(owner: String) -> Dictionary:
	var c := ctx.duplicate()
	c["owner_id"] = owner
	c["source_id"] = owner
	c["caster_id"] = actor_id
	c["card"] = card
	c["active_card"] = card
	c["active_card_owner"] = owner
	c["state"] = state
	c["api"] = kernel
	return c


func _name_of(pid: String) -> String:
	if state != null and state.players.has(pid):
		return str(state.players[pid].get("name", pid))
	return pid
