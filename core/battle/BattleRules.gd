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
var fill_deck_size: int = 30          # 没有自带卡组时，循环填充到多少张
var max_rounds: int = 200             # 防死循环
var win_by_team: bool = true          # true=按队伍最后存活；false=按击杀数
var kills_to_win: int = 3             # win_by_team=false 时生效
var log_limit: int = 400

func energy_for(level: int) -> int:
	return base_energy + maxi(0, level - 1) * energy_per_level
