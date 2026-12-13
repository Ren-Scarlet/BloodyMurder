# 项目长期记忆（ACG_Client）

## 战斗框架约定
- UI/网络只通过 `RuleEngine` 门面访问战斗；规则实现在 `core/battle/`，内核不引用 autoload，可无头测试。
- 所有随机必须走 `BattleState.rng()/rng_range()/rng_pick()`，种子进存档，保证回放/断线重连。
- 所有伤害必须走 `BattleOps.deal_damage()`；不要直接改 hp/shield，否则绕过事件、日志、死亡判定。
- 新角色 = `characters/<id>/` 下的 character.json + cards.json + traits.json（可选）+ script.gd（可选）；优先数据，脚本兜底。
- 旧卡 `effects` / 旧 `abilities.json` 会在 BattleContentDB 加载时自动转新格式，不必手改内核。
- 内容改动后跑：`Godot_v4.7.2-stable_win64.exe --headless --path G:/游戏制作/ACG_Client -s res://tests/BattleSmoke.gd` 和 `-s res://tools/validate_content.gd`。
- 出生点：内核 `_assign_positions` 围绕中线铺开，保证开局在基础射程内；UI 不再随机覆盖。
- 内容库会给 characters_index.json 中缺数据目录的角色自动补通用面板（10 HP / 4 能量 / 3 移动），保证先可玩再补机制。
- 版本控制已初始化（`bc4b27d` 首个快照）。`.gitignore` 排除 `.godot/`、`__pycache__`、工具临时目录；`*.import` 与 `*.uid` 要提交。
- 改完一批内容/代码就 `git commit -am "..."`，几千张卡没有历史就回不去了。

## 交互约定（点选 / 走位）
- UI 选目标**必须**调 `RuleEngine.legal_targets()`（底层 `BattleTarget.candidates()`），不许在 UI 重算射程/阵营，否则会出现「高亮了打不中」。
- 是否需要玩家点选由 `RuleEngine.card_needs_pick()` 决定：只有 `select:"single"` 且非自身/友方才需要。
- 主动走位规则：`BattleRules.moves_per_turn`（0 = 关闭），角色 `move` 字段 = 每回合格数（缺省 3）。走位不花能量，消耗 `limits.turn.move`，`begin_turn` 自动清零。
- `root`(no_move) 不能走；`stun` 整回合跳过。走位成功发 `unit_moved`（from/to 为格索引）。
- UI 状态机：`PICK_NONE / PICK_TARGET / PICK_MOVE`。`_on_state_changed` 必须无条件清 pick，否则旧高亮会指向过期位置。
- UI 测试：`tests/UiPickSmoke.gd`。`-s` 脚本里 autoload 名编译不可见，要用 `root.get_node_or_null("RuleEngine")`；`add_child` 后要 `await process_frame` 两次。
- 测 UI 出牌/走位前先 `set_response_window(false)` 并清对手手牌，否则对手响应卡会把 phase 卡在 `REACTION`。

## 机制约定（第二轮补齐）
- 状态/修正时长在「拥有者回合开始」递减一次；`duration_turns < 0` 表示永久，不要用 999。
- 控制类状态只写 `control` 字段：`skip`（跳回合）/`no_card`（禁牌）/`no_move`（禁移）；嘲讽写 `taunt: true`。
- 出牌走 `BattleResolution`（见 docs/结算流程.md）：顺位收集响应 → 逐单元一对一结算；前置效果只一次，伤害/命中每单元重复，位移后重判射程。只有攻击类响应者参战；队友只能能力卡；相杀 `defer_death` 同时判死。
- 响应卡：`reaction`（on/for/cost/when/allow_self），`cancel` 在效果阶段前生效，`damage target:"caster"` 反击；纯响应卡加 `unplayable: true`。`priority` 已不参与排序。
- 费用显示与校验统一用 `RuleEngine.cost_of()` / `BattleKernel.cost_of()`，不要读卡面 cost。
- 加新 op 要同时更新 `BattleContentDB.KNOWN_OPS` 和 `tests/BattleSmoke.gd`；能组合现有 op 就不要加。
- 天气/令咒规则写在各自 JSON 的 `hooks` 里（格式同特质），内核在 battle_start / round_start / apply_omens 执行。

## 做卡流程（表格 = 唯一数据源）
- 用户只打字：`data/cards.csv` 的「效果」列写中文卡面，`tools/cards/一键同步.bat` 一步生成 JSON + 校验 + 测试。
- 解析器 `tools/cards/nl.py`（中文 → ops），渲染器 `ops_to_text/hook_to_text`（ops → 中文，供导出）。改识别规则后必须跑 `python tools/cards/test_nl.py`。
- 铁律：**宁可报错不猜错**。读不懂就整行报错且不写文件，绝不静默丢效果。
- 语义坑：`如果X，a，b` 每个 op 各带 when（会重判）；`如果X：（a，b)` 生成一个 `sequence`（只判一次）。带 when 的多步 sequence 不能拍平成多个 op。
- 方向坑：`受到N点伤害` 是自伤（target=self）；`减伤N` = damage_taken 减 N。
- 规范化：省略 `"of":"self"`、`stacks:1`、以及多数 op 的 `target:"self"`，保证表格往返收敛。
- 单句试解析：`python tools/cards/cards_tool.py 解释 "句子"`；整表回读：`... check`。
