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

func directional_cells(state, pid: String, max_steps: int) -> Array:
	var out: Array = []
	if state == null or not state.is_alive(pid) or max_steps <= 0:
		return out
	var origin := int(state.players[pid].get("position", -1))
	var start: Vector2i = state.cell_of(origin)
	var directions: Array[Vector2i] = [Vector2i(0, -1), Vector2i(1, 0), Vector2i(0, 1), Vector2i(-1, 0)]
	for direction in directions:
		var current: Vector2i = start
		for _step in range(max_steps):
			current += direction
			if not state.in_bounds(current):
				break
			var pos: int = state.pos_of(current)
			if not state.is_cell_free(pos):
				break
			out.append(pos)
	return out

func move_to_choice(state, pid: String, to_pos: int, max_steps: int) -> Dictionary:
	if state == null or not state.is_alive(pid):
		return {"ok": false}
	var from_pos := int(state.players[pid].get("position", -1))
	if not state.in_bounds(state.cell_of(to_pos)):
		return {"ok": false}
	var from_cell: Vector2i = state.cell_of(from_pos)
	var to_cell: Vector2i = state.cell_of(to_pos)
	var delta: Vector2i = to_cell - from_cell
	if delta == Vector2i.ZERO or (delta.x != 0 and delta.y != 0):
		return {"ok": false}
	var steps := absi(delta.x) + absi(delta.y)
	if steps > max_steps:
		return {"ok": false}
	var direction := Vector2i(signi(delta.x), signi(delta.y))
	var result := move_direction(state, pid, direction, steps)
	if not bool(result.get("ok", false)) or int(result.get("to", -1)) != to_pos:
		if bool(result.get("ok", false)):
			state.players[pid]["position"] = from_pos
		return {"ok": false}
	return result

func preview_direction(state, pid: String, direction: Vector2i, steps: int, pass_through: Array = []) -> Dictionary:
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
		var blocked := false
		for other in state.order:
			var oid := str(other)
			if oid == pid or not state.is_alive(oid):
				continue
			if int(state.players[oid].get("position", -1)) == next_pos and not pass_through.has(oid):
				blocked = true
				break
		if blocked:
			break
		path.append(next_pos)
		current = next_cell
	if path.is_empty():
		return {"ok": false}
	return {"ok": true, "from": from_pos, "to": int(path.back()), "cost": path.size(), "path": path}


func preview_choice(state, pid: String, to_pos: int, max_steps: int, pass_through: Array = []) -> Dictionary:
	if state == null or not state.is_alive(pid) or not state.in_bounds(state.cell_of(to_pos)):
		return {"ok": false}
	var from_pos := int(state.players[pid].get("position", -1))
	var from_cell: Vector2i = state.cell_of(from_pos)
	var to_cell: Vector2i = state.cell_of(to_pos)
	var delta: Vector2i = to_cell - from_cell
	if delta == Vector2i.ZERO or (delta.x != 0 and delta.y != 0):
		return {"ok": false}
	var steps := absi(delta.x) + absi(delta.y)
	if steps > max_steps:
		return {"ok": false}
	var direction := Vector2i(signi(delta.x), signi(delta.y))
	var result := preview_direction(state, pid, direction, steps, pass_through)
	if not bool(result.get("ok", false)) or int(result.get("to", -1)) != to_pos:
		return {"ok": false}
	return result


func preview_teleport(state, pid: String, to_pos: int, allow_occupied: bool = false) -> Dictionary:
	if state == null or not state.is_alive(pid) or not state.in_bounds(state.cell_of(to_pos)):
		return {"ok": false}
	if not allow_occupied and not state.is_cell_free(to_pos):
		return {"ok": false}
	var from_pos := int(state.players[pid].get("position", -1))
	if from_pos == to_pos:
		return {"ok": false}
	return {"ok": true, "from": from_pos, "to": to_pos, "cost": 0, "path": [to_pos], "allow_occupied": allow_occupied}


func resolve_simultaneous(state, intents: Array) -> Array:
	var by_unit: Dictionary = {}
	var cancelled_units: Dictionary = {}
	for intent in intents:
		if not (intent is Dictionary) or not bool(intent.get("ok", false)):
			continue
		var pid := str(intent.get("pid", ""))
		if pid == "" or not state.is_alive(pid) or cancelled_units.has(pid):
			continue
		if int(state.players[pid].get("position", -1)) != int(intent.get("from", -2)):
			continue
		if by_unit.has(pid):
			# 同一单位在同一结算窗口收到多个独立位移命令时，避免后执行者覆盖先执行者。
			# 该单位本次位移取消，避免产生顺序优势。
			by_unit.erase(pid)
			cancelled_units[pid] = true
			continue
		by_unit[pid] = intent.duplicate(true)

	var valid: Dictionary = {}
	for pid in by_unit.keys():
		valid[str(pid)] = true

	# 多名单位争夺同一个终点时，全部取消，不按执行顺序抢格。
	var destinations: Dictionary = {}
	for pid in by_unit.keys():
		var to_pos := int(by_unit[pid].get("to", -1))
		if not destinations.has(to_pos):
			destinations[to_pos] = []
		(destinations[to_pos] as Array).append(str(pid))
	for owners in destinations.values():
		if (owners as Array).size() > 1:
			for pid in owners:
				valid.erase(str(pid))

	# 两条移动路径在同一格相撞时，双方均不能通过。
	var path_owners: Dictionary = {}
	for pid in valid.keys():
		var intent: Dictionary = by_unit[str(pid)]
		if bool(intent.get("allow_occupied", false)):
			continue
		var path: Array = intent.get("path", [])
		for step in range(path.size()):
			var pos := int(path[step])
			var step_key := "%d:%d" % [step, pos]
			if not path_owners.has(step_key):
				path_owners[step_key] = []
			(path_owners[step_key] as Array).append(str(pid))
	for owners in path_owners.values():
		if (owners as Array).size() > 1:
			for pid in owners:
				valid.erase(str(pid))

	# 允许交换位置和进入正在离开的单位原格；若对方最终不能离开，则在其格前停止。
	var changed := true
	while changed:
		changed = false
		for pid_value in valid.keys().duplicate():
			var pid := str(pid_value)
			var intent: Dictionary = by_unit[pid]
			if bool(intent.get("allow_occupied", false)):
				continue
			var path: Array = intent.get("path", [])
			var blocked_at := -1
			for i in range(path.size()):
				var pos := int(path[i])
				for other in state.order:
					var oid := str(other)
					if oid == pid or not state.is_alive(oid):
						continue
					if int(state.players[oid].get("position", -1)) == pos and not valid.has(oid):
						blocked_at = i
						break
				if blocked_at >= 0:
					break
			if blocked_at >= 0:
				var shortened: Array = path.slice(0, blocked_at)
				if shortened.is_empty():
					valid.erase(pid)
				else:
					intent["path"] = shortened
					intent["to"] = int(shortened.back())
					intent["cost"] = shortened.size()
					by_unit[pid] = intent
				changed = true

	for pid in valid.keys():
		state.players[str(pid)]["position"] = int(by_unit[str(pid)]["to"])

	var results: Array = []
	for pid in by_unit.keys():
		var result: Dictionary = by_unit[pid].duplicate(true)
		result["applied"] = valid.has(str(pid))
		results.append(result)
	return results

func preview_drag_pair(state, source_id: String, target_id: String, direction: Vector2i, steps: int) -> Array:
	var out: Array = []
	if state == null or source_id == target_id or not state.is_alive(source_id) or not state.is_alive(target_id):
		return out
	var pass_through: Array = [source_id, target_id]
	var source_result := preview_direction(state, source_id, direction, steps, pass_through)
	var target_result := preview_direction(state, target_id, direction, steps, pass_through)
	if not bool(source_result.get("ok", false)) or not bool(target_result.get("ok", false)):
		return out
	var count := mini(steps, mini(int(source_result.get("cost", 0)), int(target_result.get("cost", 0))))
	if count <= 0:
		return out
	for result in [source_result, target_result]:
		var path: Array = result["path"].slice(0, count)
		result["path"] = path
		result["to"] = int(path.back())
		result["cost"] = count
	out.append({"pid": source_id, "ok": true, "from": source_result["from"], "to": source_result["to"], "path": source_result["path"], "cost": count})
	out.append({"pid": target_id, "ok": true, "from": target_result["from"], "to": target_result["to"], "path": target_result["path"], "cost": count})
	return out

func preview_toward(state, pid: String, target_id: String, steps: int) -> Dictionary:
	if state == null or not state.is_alive(pid) or not state.is_alive(target_id) or pid == target_id or steps <= 0:
		return {"ok": false}
	var from_pos := int(state.players[pid].get("position", -1))
	var target_pos := int(state.players[target_id].get("position", -1))
	var initial_distance: int = state.distance(from_pos, target_pos)
	if initial_distance <= 0:
		return {"ok": false}
	var paths := reachable_paths(state, pid, steps)
	var best_pos := from_pos
	var best_distance := initial_distance
	var best_path: Array = []
	for pos_value in paths.keys():
		var pos := int(pos_value)
		if pos == from_pos:
			continue
		var distance: int = state.distance(pos, target_pos)
		var path: Array = paths[pos]
		if distance < best_distance or (distance == best_distance and not best_path.is_empty() and path.size() < best_path.size()):
			best_pos = pos
			best_distance = distance
			best_path = path
	if best_pos == from_pos or best_path.is_empty():
		return {"ok": false}
	return {"ok": true, "from": from_pos, "to": best_pos, "cost": best_path.size(), "path": best_path}


func preview_away(state, pid: String, target_id: String, steps: int) -> Dictionary:
	if state == null or not state.is_alive(pid) or not state.is_alive(target_id) or pid == target_id or steps <= 0:
		return {"ok": false}
	var from_pos := int(state.players[pid].get("position", -1))
	var target_pos := int(state.players[target_id].get("position", -1))
	var initial_distance: int = state.distance(from_pos, target_pos)
	var paths := reachable_paths(state, pid, steps)
	var best_pos := from_pos
	var best_distance := initial_distance
	var best_path: Array = []
	for pos_value in paths.keys():
		var pos := int(pos_value)
		if pos == from_pos:
			continue
		var distance: int = state.distance(pos, target_pos)
		var path: Array = paths[pos]
		if distance > best_distance or (distance == best_distance and not best_path.is_empty() and path.size() < best_path.size()):
			best_pos = pos
			best_distance = distance
			best_path = path
	if best_pos == from_pos or best_path.is_empty():
		return {"ok": false}
	return {"ok": true, "from": from_pos, "to": best_pos, "cost": best_path.size(), "path": best_path}


func toward_cells(state, pid: String, target_id: String, min_steps: int, max_steps: int) -> Array:
	var out: Array = []
	if state == null or not state.is_alive(pid) or not state.is_alive(target_id) or pid == target_id:
		return out
	var from_pos := int(state.players[pid].get("position", -1))
	var target_pos := int(state.players[target_id].get("position", -1))
	var initial_distance: int = state.distance(from_pos, target_pos)
	if initial_distance <= 0:
		return out
	var paths := reachable_paths(state, pid, maxi(0, max_steps))
	for pos_value in paths.keys():
		var pos := int(pos_value)
		var path: Array = paths[pos]
		if pos == from_pos or path.size() < maxi(1, min_steps) or path.size() > max_steps:
			continue
		if state.distance(pos, target_pos) < initial_distance:
			out.append(pos)
	return out


func preview_toward_choice(state, pid: String, target_id: String, to_pos: int, min_steps: int, max_steps: int) -> Dictionary:
	if state == null or not state.is_alive(pid) or not state.is_alive(target_id) or pid == target_id:
		return {"ok": false}
	var from_pos := int(state.players[pid].get("position", -1))
	var target_pos := int(state.players[target_id].get("position", -1))
	if state.distance(from_pos, target_pos) <= 0:
		return {"ok": false}
	var paths := reachable_paths(state, pid, maxi(0, max_steps))
	if not paths.has(to_pos):
		return {"ok": false}
	var path: Array = paths[to_pos]
	if path.size() < maxi(1, min_steps) or path.size() > max_steps:
		return {"ok": false}
	if state.distance(to_pos, target_pos) >= state.distance(from_pos, target_pos):
		return {"ok": false}
	return {"ok": true, "from": from_pos, "to": to_pos, "cost": path.size(), "path": path}


func move_toward_choice(state, pid: String, target_id: String, to_pos: int, min_steps: int, max_steps: int) -> Dictionary:
	var result := preview_toward_choice(state, pid, target_id, to_pos, min_steps, max_steps)
	if bool(result.get("ok", false)):
		state.players[pid]["position"] = int(result["to"])
	return result


func move_toward(state, pid: String, target_id: String, steps: int) -> Dictionary:
	var result := preview_toward(state, pid, target_id, steps)
	if bool(result.get("ok", false)):
		state.players[pid]["position"] = int(result["to"])
	return result


func move_away(state, pid: String, target_id: String, steps: int) -> Dictionary:
	var result := preview_away(state, pid, target_id, steps)
	if bool(result.get("ok", false)):
		state.players[pid]["position"] = int(result["to"])
	return result

