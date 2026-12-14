extends RefCounted
class_name BattleRules
#
# 战斗规则参数：把「规则数值」和「规则逻辑」分开。
# 换玩法（1v1 / 4人混战 / 双ban选）时优先改这里，而不是改内核。

var starting_hand: int = 6
var hand_limit: int = 10
var base_energy: int = 3
var energy_per_level: int = 1
var draw_per_turn: int = 1
var strict_turn: bool = true          # 是否只允许当前行动者出牌

# 能量模型：回合开始回固定值，不再回满；差额靠「集气」补。
# 回能优先级：天气数据的 energy_regen > 这里的 energy_regen。
# 上限始终是单位的 max_energy（角色面板的 energy_max）。
var energy_regen: int = 2

# 集气行动：+N 能量，本回合不能再用移动力，但仍可出牌。
var charge_gain: int = 3
var charge_capped: bool = true        # true=不能超过 max_energy
var charge_blocks_move: bool = true   # true=集气后本回合主动走位为 0
var charges_per_turn: int = 1

# 主动走位（不通过卡牌的点地板移动）。
# moves_per_turn = 0 时关闭主动走位；大于 0 时作为总开关，不再限制走位次数。
# 角色 move 字段是每回合移动点池；每次移动按曼哈顿距离扣除，可拆分多次使用。
var moves_per_turn: int = 1
var move_points_per_turn: int = 5
var fill_deck_size: int = 30          # 没有自带卡组时，循环填充到多少张
var max_rounds: int = 200             # 防死循环
var win_by_team: bool = true          # true=按队伍最后存活；false=按击杀数
var kills_to_win: int = 3             # win_by_team=false 时生效
var log_limit: int = 400

# 响应窗口：对方出牌时，手牌里的响应卡可以插入结算。
# 内容里没有任何 reaction 卡时，这个开关不会改变对局。
var enable_reactions: bool = true
var reactions_per_unit_per_event: int = 1
var max_reaction_depth: int = 1       # 1 = 响应卡不能被再次响应（不做连锁）
var reaction_needs_line_of_range: bool = false

func energy_for(level: int) -> int:
	return base_energy + maxi(0, level - 1) * energy_per_level
