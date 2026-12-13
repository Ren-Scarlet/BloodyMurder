extends Node

var is_server := false

func _ready() -> void:
	RuleEngine.state_changed.connect(_on_state_changed)

func start_host(port: int = 7911, max_peers: int = 8) -> bool:
	var peer := ENetMultiplayerPeer.new()
	var err := peer.create_server(port, max_peers)
	if err != OK:
		push_error("创建服务器失败，错误码: %d" % err)
		return false
	multiplayer.multiplayer_peer = peer
	is_server = true
	multiplayer.peer_connected.connect(_on_peer_connected)
	print("服务器已启动，端口: %d" % port)
	return true

func join_host(ip: String, port: int = 7911) -> bool:
	var peer := ENetMultiplayerPeer.new()
	var err := peer.create_client(ip, port)
	if err != OK:
		push_error("连接服务器失败，错误码: %d" % err)
		return false
	multiplayer.multiplayer_peer = peer
	is_server = false
	return true

func _on_peer_connected(id: int) -> void:
	if is_server:
		print("玩家已连接: %d" % id)

func _on_state_changed(state_data: Dictionary) -> void:
	if is_server:
		sync_state.rpc(state_data)

@rpc("any_peer", "call_local", "reliable")
func request_action(action: Dictionary) -> void:
	if not multiplayer.is_server():
		return
	RuleEngine.apply_network_action(action)

@rpc("authority", "call_local", "reliable")
func sync_state(state_data: Dictionary) -> void:
	if not multiplayer.is_server():
		RuleEngine.apply_state(state_data)

func send_action(action: Dictionary) -> void:
	if is_server:
		RuleEngine.apply_network_action(action)
	else:
		request_action.rpc(action)
