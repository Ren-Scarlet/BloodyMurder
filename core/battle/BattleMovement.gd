extends RefCounted
class_name BattleMovement

# 统一移动规则：主动走位与卡牌位移共用棋盘边界、路径阻挡和占位判定。

func reachable_paths(state, pid: String, budget: int) -> Dictionary:
	var result: Dictionary = {}
	if state == null or not state.is_alive(pid) or budget <= 0:
		return result
	var unit: Dictionary = state.players.get(pid, {})
	if unit.is_empty():
		return result
	var origin := int(unit.get("position", -1))
	if not state.in_bounds(state.cell_of(origin)):
		return result
	result[origin] = []
	var queue: Array[int] = [origin]
	var directions: Array[Vector2i] = [Vector2i(0, -1), Vector2i(1, 0), Vector2i(0, 1), Vector2i(-1, 0)]
	var head := 0
	while head < queue.size():
		var current: int = queue[head]
		head += 1
		var path: Array = result[current]
		if path.size() >= budget:
			continue
		var cell: Vector2i = state.cell_of(current)
		for direction in directions:
			var next_cell: Vector2i = cell + direction
			if not state.in_bounds(next_cell):
				continue
			var next_pos: int = state.pos_of(next_cell)
			if result.has(next_pos) or not state.is_cell_free(next_pos):
				continue
			var next_path: Array = path.duplicate()
			next_path.append(next_pos)
			result[next_pos] = next_path
			queue.append(next_pos)
	return result

func move_unit(state, pid: String, to_pos: int, budget: int) -> Dictionary:
	var paths := reachable_paths(state, pid, budget)
	if not paths.has(to_pos) or to_pos == int(state.players[pid].get("position", -1)):
		return {"ok": false}
	var path: Array = paths[to_pos]
	var from_pos := int(state.players[pid].get("position", -1))
	state.players[pid]["position"] = to_pos
	return {"ok": true, "from": from_pos, "to": to_pos, "cost": path.size(), "path": path}

func move_direction(state, pid: String, direction: Vector2i, steps: int) -> Dictionary:
	if state == null or not state.is_alive(pid) or direction == Vector2i.ZERO:
		return {"ok": false}
	if absi(direction.x) >= absi(direction.y):
		direction = Vector2i(signi(direction.x), 0)
	else:
		direction = Vector2i(0, signi(direction.y))
	if direction == Vector2i.ZERO:
		return {"ok": false}
	var from_pos := int(state.players[pid].get("position", -1))
	var current: Vector2i = state.cell_of(from_pos)
	var path: Array[int] = []
	for _i in range(maxi(0, steps)):
		var next_cell: Vector2i = current + direction
		if not state.in_bounds(next_cell):
			break
		var next_pos: int = state.pos_of(next_cell)
		if not state.is_cell_free(next_pos):
			break
		path.append(next_pos)
		current = next_cell
	if path.is_empty():
		return {"ok": false}
	var to_pos := int(path.back())
	state.players[pid]["position"] = to_pos
	return {"ok": true, "from": from_pos, "to": to_pos, "cost": path.size(), "path": path}

func teleport(state, pid: String, to_pos: int, allow_occupied: bool = false) -> Dictionary:
	if state == null or not state.is_alive(pid):
		return {"ok": false}
	if not state.in_bounds(state.cell_of(to_pos)) or (not allow_occupied and not state.is_cell_free(to_pos)):
		return {"ok": false}
	var from_pos := int(state.players[pid].get("position", -1))
	if from_pos == to_pos:
		return {"ok": false}
	state.players[pid]["position"] = to_pos
	return {"ok": true, "from": from_pos, "to": to_pos, "cost": 0, "path": [to_pos]}
