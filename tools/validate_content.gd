extends SceneTree
#
# 内容校验：加角色 / 改卡之后先跑这个。
# 用法：
#   Godot_v4.x --headless --path G:/游戏制作/ACG_Client -s res://tools/validate_content.gd
#
# 返回码 0 = 无错误；1 = 有错误（可接到提交钩子 / 打包脚本里）。

func _initialize() -> void:
	var db := BattleContentDB.new()
	var report: Dictionary = db.load_all()
	print("=== 内容校验 ===")
	print("卡牌 %d · 角色 %d · 特质 %d · 状态 %d · 关键词 %d" % [
		db.cards.size(), db.characters.size(), db.traits.size(), db.statuses.size(), db.keywords.size()
	])
	print("天气 %d 种：%s" % [db.weather_names.size(), ", ".join(db.weather_names)])
	var errors: Array = report.get("errors", [])
	var warnings: Array = report.get("warnings", [])
	for w in warnings:
		print("[警告] ", w)
	for e in errors:
		print("[错误] ", e)
	if errors.is_empty():
		print("结果：通过（%d 条警告）" % warnings.size())
		quit(0)
	else:
		print("结果：失败（%d 个错误，%d 条警告）" % [errors.size(), warnings.size()])
		quit(1)
