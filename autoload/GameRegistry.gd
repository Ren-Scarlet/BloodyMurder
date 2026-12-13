extends Node
#
# 内容注册表（autoload）：对 UI 暴露只读查询，真正的加载与校验在 BattleContentDB。
#
# 兼容旧字段：cards / abilities / characters 仍然可用；
# 新增 traits / statuses / keywords 给新框架用。

signal loaded()

const RES_CHARACTERS := "res://characters"
const USER_CHARACTERS := "user://characters"
const DATA_DIR := "res://data"

var db: BattleContentDB = null
var cards: Dictionary = {}
var abilities: Dictionary = {}
var characters: Dictionary = {}
var traits: Dictionary = {}
var statuses: Dictionary = {}
var keywords: Dictionary = {}

var _loaded := false

func _ready() -> void:
	ensure_loaded()

func ensure_loaded() -> void:
	if db == null:
		db = BattleContentDB.new()
	var report: Dictionary = db.load_all()
	cards = db.cards
	characters = db.characters
	traits = db.traits
	statuses = db.statuses
	keywords = db.keywords
	# 旧 API 的 abilities 现在就是 traits（旧 abilities.json 会被自动转换）
	abilities = db.traits
	_loaded = true
	for e in report.get("errors", []):
		push_error("[内容] " + str(e))
	for w in report.get("warnings", []):
		push_warning("[内容] " + str(w))
	loaded.emit()

func load_all() -> void:
	ensure_loaded()

func is_ready() -> bool:
	return _loaded

func get_card(id: String) -> Dictionary:
	return db.get_card(id) if db != null else {}

func get_ability(id: String) -> Dictionary:
	return db.get_trait(id) if db != null else {}

func get_trait(id: String) -> Dictionary:
	return db.get_trait(id) if db != null else {}

func get_character(id: String) -> Dictionary:
	return db.get_character(id) if db != null else {}

func get_status(id: String) -> Dictionary:
	return db.get_status(id) if db != null else {}

func get_keyword(id: String) -> Dictionary:
	return db.get_keyword(id) if db != null else {}

func all_card_ids() -> Array:
	return db.all_card_ids() if db != null else []

func validate_report() -> Dictionary:
	if db == null:
		return {"errors": ["内容库尚未初始化"], "warnings": []}
	return {"errors": db.errors.duplicate(), "warnings": db.warnings.duplicate()}
