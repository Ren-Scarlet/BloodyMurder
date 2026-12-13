import importlib.util
import unittest
from pathlib import Path

MODULE_PATH = Path(__file__).resolve().parents[1] / "tools" / "content_pipeline.py"
spec = importlib.util.spec_from_file_location("content_pipeline", MODULE_PATH)
pipeline = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pipeline)


class ContentPipelineTests(unittest.TestCase):
    def test_safe_ids_reject_paths(self):
        self.assertTrue(pipeline.safe_id("my_character"))
        self.assertTrue(pipeline.safe_id("角色A"))
        for value in ("", "../evil", "a/b", "a\\b", ".."):
            self.assertFalse(pipeline.safe_id(value))

    def test_valid_character_package(self):
        package = {
            "version": 1, "cards": {}, "traits": {},
            "characters": [{
                "character": {"id": "unit_test_character", "name": "测试角色",
                    "max_hp": 10, "level": 1, "energy_max": 4, "move": 3,
                    "traits": ["unit_test_trait"], "exclusive_cards": ["unit_test_card"]},
                "cards": {"unit_test_card": {"id": "unit_test_card", "name": "测试卡",
                    "cost": 1, "level": 1, "type": "attack", "keywords": [],
                    "ops": [{"op": "damage", "amount": 2}]}},
                "traits": {"unit_test_trait": {"id": "unit_test_trait", "name": "测试被动",
                    "desc": "测试", "hooks": []}}
            }]
        }
        self.assertEqual([], pipeline.validate_package(package))

    def test_unknown_keyword_is_rejected(self):
        package = {"version": 1, "cards": {}, "traits": {}, "characters": [{
            "character": {"id": "unit_test", "name": "测试", "traits": [],
                "exclusive_cards": ["bad_card"]},
            "cards": {"bad_card": {"id": "bad_card", "name": "坏卡", "cost": 1,
                "level": 1, "type": "attack", "keywords": ["不存在的词条"],
                "ops": [{"op": "damage", "amount": 1}]}}, "traits": {}}]}
        errors = pipeline.validate_package(package)
        self.assertTrue(any("未定义词条" in error for error in errors))

    def test_unknown_op_is_rejected(self):
        package = {"version": 1, "cards": {"bad_card": {"id": "bad_card", "name": "坏卡",
            "cost": 0, "level": 1, "type": "ability", "keywords": [],
            "ops": [{"op": "explode_everything"}]}}, "traits": {}, "characters": []}
        errors = pipeline.validate_package(package)
        self.assertTrue(any("未知效果 op" in error for error in errors))

    def test_new_keyword_can_be_used_in_same_package(self):
        package = {
            "version": 1,
            "cards": {"keyword_card": {"id": "keyword_card", "name": "词条卡",
                "cost": 1, "level": 1, "type": "attack", "keywords": ["新词条"],
                "ops": [{"op": "damage", "amount": 1}]}},
            "traits": {},
            "keywords": {"新词条": {"name": "新词条", "desc": "测试词条",
                "impl": "data", "hooks": []}},
            "characters": []
        }
        self.assertEqual([], pipeline.validate_package(package))

    def test_sequence_steps_reject_unknown_nested_op(self):
        package = {"version": 1, "cards": {"nested_card": {"id": "nested_card", "name": "嵌套卡",
            "cost": 0, "level": 1, "type": "ability", "keywords": [],
            "ops": [{"op": "sequence", "steps": [{"op": "unknown_nested_op"}]}]}},
            "traits": {}, "characters": []}
        errors = pipeline.validate_package(package)
        self.assertTrue(any("unknown_nested_op" in error for error in errors))

    def test_missing_trait_reference_is_rejected(self):
        package = {"version": 1, "cards": {}, "traits": {}, "characters": [{
            "character": {"id": "unit_test", "name": "测试", "traits": ["missing_trait"],
                "exclusive_cards": []}, "cards": {}, "traits": {}}]}
        errors = pipeline.validate_package(package)
        self.assertTrue(any("不存在的特质" in error for error in errors))


if __name__ == "__main__":
    unittest.main()
