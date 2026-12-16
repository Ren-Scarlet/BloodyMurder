extends Node
#
# RuleEngine 现在是「战斗内核门面」：
# - UI / 网络层只认这里的 API 与信号，不直接碰 BattleKernel。
# - 真正的规则在 core/battle/ 下，换规则不用动 UI。
#
# 兼容契约（Main.gd / NetworkManager.gd 依赖）：
#   state.players / state.serialize() / current_player_id()
#   start_game / play_card / end_turn / mulligan / emit_state / apply_state
#   state_changed / prompt_requested / game_over

signal state_changed(state: Dictionary)
signal prompt_requested(prompt: Dictionary, callback: Callable)
signal game_over(winner_id: String)

var state: BattleState = null
var kernel: BattleKernel = null

# 响应/连锁窗口：数据里没有响应卡时不会改变任何对局
var enable_response_window: bool = true

func _ready() -> void:
	GameRegistry.loaded.connect(_on_registry_loaded)
	if not GameRegistry.cards.is_empty():
		_on_registry_loaded()

func _on_registry_loaded() -> void:
	_setup_kernel()

func _setup_kernel() -> void:
	if kernel != null:
		kernel.changed.disconnect(_on_kernel_changed)
		kernel.battle_ended.disconnect(_on_battle_ended)
	kernel = BattleKernel.new()
	kernel.setup(GameRegistry.db)
	kernel.rules.enable_reactions = enable_response_window
	kernel.prompt_handler = func(prompt: Dictionary, callback: Callable) -> void:
		# 服务器 / 无头环境没人接提示时自动决策，避免卡在半途
		if prompt_requested.get_connections().is_empty():
			if str(prompt.get("type", "")) == "CHOOSE_OPTION":
				callback.call({"index": 0})
			else:
				callback.call({"accepted": false})
			return
		prompt_requested.emit(prompt, callback)
	kernel.changed.connect(_on_kernel_changed)
	kernel.battle_ended.connect(_on_battle_ended)
	state = kernel.state

func _on_kernel_changed() -> void:
	if kernel == null:
		return
	state = kernel.state
	emit_state()

func _on_battle_ended(team: int) -> void:
	var winner_id := ""
	if state != null:
		for pid in state.order:
			if state.team_of(str(pid)) == team:
				winner_id = str(pid)
				break
	if winner_id == "":
		winner_id = "平局"
	game_over.emit(winner_id)

# ---------------------------------------------------------------- 开局

func start_game(player_specs: Array) -> void:
	if kernel == null:
		_setup_kernel()
	if kernel == null:
		push_error("RuleEngine: 内容库未就绪，无法开局")
		return
	var pool: Array = GameRegistry.all_card_ids()
	var ok: bool = kernel.start(player_specs, pool)
	state = kernel.state
	if not ok:
		push_error("RuleEngine: 开局失败")
		return
	emit_state()

func mulligan(player_id: String, discard_indices: Array) -> int:
	if kernel == null:
		return 0
	return kernel.mulligan(player_id, discard_indices)

func play_card(player_id: String, card_id: String, target_id: String = "", play_ctx: Dictionary = {}) -> bool:
	if kernel == null:
		return false
	return kernel.play_card(player_id, card_id, target_id, play_ctx)

# 当前实际费用（含费用修正），UI 显示与校验都用它
func cost_of(player_id: String, card_id: String) -> int:
	if kernel == null:
		return 0
	return kernel.cost_of(player_id, card_id)

func set_response_window(enabled: bool) -> void:
	enable_response_window = enabled
	if kernel != null:
		kernel.rules.enable_reactions = enabled

# 令咒在开局后才抽出，抽完由 UI 调这里挂上全局效果
func apply_omens(omens: Array) -> void:
	if kernel == null:
		return
	kernel.apply_omens(omens)

# ---------------------------------------------------------------- 出牌查询（UI 点选用）

# 这张卡此刻的实际形态（含派生升级），费用/目标都以它为准
func card_info(player_id: String, card_id: String) -> Dictionary:
	if kernel == null:
		return {}
	return kernel.preview_card(player_id, card_id)

# 是否需要玩家手动点一个目标（群体/自动最近/自身 都不需要）
func card_needs_pick(player_id: String, card_id: String) -> bool:
	if kernel == null:
		return false
	var card: Dictionary = card_info(player_id, card_id)
	if card.is_empty():
		return false
	return kernel.needs_pick(card)


# 返回 UI 应高亮的手动目标选择器，目标规则仍由 BattleKernel / BattleTarget 统一提供。
func card_pick_selector(player_id: String, card_id: String):
	if kernel == null:
		return null
	var card: Dictionary = card_info(player_id, card_id)
	if card.is_empty():
		return null
	return kernel.pick_selector(card)

# 这张卡此刻能选哪些单位（已完成阵营/射程/不可选中/嘲讽过滤）
func legal_targets(player_id: String, card_id: String) -> Array:
	if kernel == null or state == null:
		return []
	var card: Dictionary = card_info(player_id, card_id)
	if card.is_empty():
		return []
	var ctx := {
		"source_id": player_id,
		"owner_id": player_id,
		"target_id": "",
		"card": card,
		"state": state
	}
	var selector = kernel.pick_selector(card)
	if selector == null:
		return []
	return kernel.target_candidates(selector, ctx)

# 本回合还能走几格（0 = 不能走）
func move_range_of(player_id: String) -> int:
	if kernel == null:
		return 0
	return kernel.move_range_of(player_id)

# 可达格子（格索引列表），与 move_unit 判定同一处规则
func reachable_cells(player_id: String) -> Array:
	if kernel == null or state == null:
		return []
	return kernel.reachable_cells(player_id)

func card_needs_directional_move(player_id: String, card_id: String) -> bool:
	var card: Dictionary = card_info(player_id, card_id)
	if card.is_empty() or str(card.get("target", "self")) != "self":
		return false
	for op in card.get("ops", []):
		if op is Dictionary and str(op.get("op", "")) == "move" and str(op.get("mode", "dash")) == "dash":
			return true
	return false


func card_needs_move_choice(player_id: String, card_id: String) -> bool:
	var card: Dictionary = card_info(player_id, card_id)
	for op in card.get("ops", []):
		if not (op is Dictionary) or str(op.get("op", "")) != "move":
			continue
		var mode := str(op.get("mode", "dash"))
		if mode in ["forward", "toward"] and (op.has("distance_min") or op.has("distance_max") or bool(op.get("choose_distance", false))):
			return true
	return false


func card_move_cells(player_id: String, card_id: String, target_id: String = "") -> Array:
	if kernel == null:
		return []
	var card: Dictionary = card_info(player_id, card_id)
	for op in card.get("ops", []):
		if not (op is Dictionary) or str(op.get("op", "")) != "move":
			continue
		var mode := str(op.get("mode", "dash"))
		if mode == "dash":
			var max_steps := maxi(0, int(op.get("distance", 1)))
			if max_steps > 0:
				return kernel.directional_move_cells(player_id, max_steps)
		elif mode in ["forward", "toward"] and (op.has("distance_min") or op.has("distance_max") or bool(op.get("choose_distance", false))):
			var min_steps := maxi(1, int(op.get("distance_min", 1)))
			var max_steps := maxi(min_steps, int(op.get("distance_max", op.get("distance", min_steps))))
			return kernel.forward_move_cells(player_id, target_id, min_steps, max_steps)
	return []

func move_unit(player_id: String, to_pos: int) -> bool:
	if kernel == null:
		return false
	return kernel.move_unit(player_id, to_pos)

# ---------------------------------------------------------------- 集气

# 集气：+N 能量（不超上限），本回合不能再用移动力，但仍可出牌。
func charge(player_id: String) -> bool:
	if kernel == null:
		return false
	return kernel.charge(player_id)

# UI 用：按钮是否可点，和 charge 共用同一处判定
func can_charge(player_id: String) -> bool:
	if kernel == null:
		return false
	return kernel.can_charge(player_id)

# 本回合开始会回几点能量（UI 提示「天气影响回能」用）
func energy_regen_of(player_id: String) -> int:
	if kernel == null:
		return 0
	return kernel.energy_regen_for(player_id)

func can_use_aid(player_id: String) -> bool:
	return kernel != null and kernel.can_use_aid(player_id)

func use_aid(player_id: String) -> bool:
	return kernel != null and kernel.use_aid(player_id)

func end_turn(player_id: String) -> void:
	if kernel == null:
		return
	kernel.end_turn(player_id)

func record_log(entry: Dictionary) -> void:
	if kernel != null:
		kernel.record_log(entry)

func emit_state() -> void:
	if state != null:
		state_changed.emit(state.serialize())

func apply_state(data: Dictionary) -> void:
	if kernel == null:
		_setup_kernel()
	if kernel == null:
		return
	kernel.load_state(data)
	state = kernel.state
	emit_state()

func apply_network_action(action: Dictionary) -> void:
	if kernel == null:
		return
	kernel.submit(action)
