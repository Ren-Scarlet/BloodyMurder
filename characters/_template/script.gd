extends CharacterScript
#
# 范本角色脚本：演示「数据写不出来」的机制怎么接进内核。
#
# 这个例子的效果：自己受到的最终伤害 -1（最低 0）。
# 删掉这段也可以在 character.json 里把 script 改成空字符串，角色依然能跑。
#
# 注意：脚本里的所有数值修改都要走 ctx / api，不要直接改 RuleEngine.state，
# 否则不会触发事件、日志与死亡判定。

func on_event(event: String, ctx: Dictionary) -> void:
	match event:
		"modify_damage":
			if str(ctx.get("target_id", "")) == unit_id:
				ctx["amount"] = maxi(0, int(ctx.get("amount", 0)) - 1)
		"unit_killed":
			if str(ctx.get("killer", "")) == unit_id:
				set_flag("kills", int(get_flag("kills", 0)) + 1)
