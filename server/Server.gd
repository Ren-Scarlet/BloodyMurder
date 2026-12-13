extends Node

func _ready() -> void:
	print("ACG 专用服务器启动中...")
	NetworkManager.start_host(7911, 8)
