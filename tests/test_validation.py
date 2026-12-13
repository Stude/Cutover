"""Unit tests for request payload parsing and input sanitization in app/validation.py."""
import io
import math
import unittest
from unittest.mock import MagicMock

from app.config import Config
from app.main import GameRequestHandler
from app.validation import (
    _normalize_note_timestamp,
    _parse_finite_float,
    _reject_json_constant,
    _sanitize_card_id,
    _sanitize_card_notes,
    _sanitize_single_card,
    _sanitize_single_note_item,
    _validate_group_categories,
    parse_content_length,
    parse_forced_card_ids,
    parse_json_body,
    process_create_game_buckets,
    process_create_game_groups,
    read_and_parse_json,
    sanitize_custom_cards,
    sanitize_notes_dict,
    validate_create_game_basics,
    validate_submitted_custom_cards,
)


def _make_mock_handler(headers=None, body=b""):
    handler = MagicMock(spec=GameRequestHandler)
    handler.headers = headers or {}
    handler.rfile = io.BytesIO(body)
    handler.wfile = io.BytesIO()
    handler.send_error_json = MagicMock()
    return handler


class TestValidation(unittest.TestCase):
    """Tests sanitizers, JSON limits, and create-game schema validation."""

    def test_card_id_card_and_note_sanitizers(self):
        self.assertIsNone(_sanitize_card_id(True))
        self.assertIsNone(_sanitize_card_id(False))
        self.assertIsNone(_sanitize_single_card("not_a_dict"))
        self.assertIsNone(_sanitize_single_card({"id": "__proto__"}))

        card = _sanitize_single_card(
            {
                "id": "c1",
                "title": "Test",
                "description": "Desc",
                "image_url": "/card_assets/images/card_001.webp",
                "severity": "High",
            }
        )
        self.assertEqual(card["image_url"], "/card_assets/images/card_001.webp")
        self.assertEqual(card["severity"], "High")
        self.assertEqual(sanitize_custom_cards("not_list"), [])

        self.assertEqual(_normalize_note_timestamp(123.5), 123.5)
        self.assertEqual(_normalize_note_timestamp("  2026-01-01  "), "2026-01-01")
        self.assertIsInstance(_normalize_note_timestamp(True), float)
        inf_ts = _normalize_note_timestamp(float("inf"))
        self.assertIsInstance(inf_ts, float)
        self.assertTrue(math.isfinite(inf_ts))

        self.assertEqual(_sanitize_single_note_item("plain"), "plain")
        self.assertIsNone(_sanitize_single_note_item(123))
        self.assertEqual(_sanitize_card_notes("text_note"), "text_note")
        self.assertEqual(_sanitize_card_notes(999), "")
        self.assertEqual(sanitize_notes_dict("not_dict"), {})

    def test_content_length_and_json_body_parsing_guards(self):
        self.assertIsNone(parse_content_length(_make_mock_handler({})))
        self.assertIsNone(parse_content_length(_make_mock_handler({"Content-Length": "abc"})))
        self.assertIsNone(
            parse_content_length(_make_mock_handler({"Content-Length": str(Config.MAX_PAYLOAD_BYTES + 1)}))
        )

        # Invalid UTF-8
        h_utf8 = _make_mock_handler({"Content-Length": "2"}, b"\xff\xfe")
        self.assertIsNone(read_and_parse_json(h_utf8, 2))

        # Non-finite JSON constants rejected
        with self.assertRaises(ValueError):
            _reject_json_constant("NaN")
        with self.assertRaises(ValueError):
            _parse_finite_float("nan")
        nan_body = b'{"x": NaN}'
        h_nan = _make_mock_handler({"Content-Length": str(len(nan_body))}, nan_body)
        self.assertIsNone(read_and_parse_json(h_nan, len(nan_body)))

        # Non-dict JSON root rejected
        arr_body = b"[1, 2, 3]"
        h_arr = _make_mock_handler({"Content-Length": str(len(arr_body))}, arr_body)
        self.assertIsNone(read_and_parse_json(h_arr, len(arr_body)))

        # Excessive nesting depth rejected
        deep = b'{"a":' * 30 + b"1" + b"}" * 30
        h_deep = _make_mock_handler({"Content-Length": str(len(deep))}, deep)
        self.assertIsNone(read_and_parse_json(h_deep, len(deep)))

        # Slowloris read timeout, deadline timeout, and truncated EOF body
        h_to = _make_mock_handler(body=b'{"a":')
        h_to.rfile.read1 = MagicMock(side_effect=TimeoutError("slowloris"))
        h_to.rfile.read = MagicMock(side_effect=TimeoutError("slowloris"))
        self.assertIsNone(read_and_parse_json(h_to, 10))
        h_to.send_response.assert_called_with(408)

        h_dl = _make_mock_handler(body=b'{"a":1}')
        self.assertIsNone(read_and_parse_json(h_dl, 7, timeout_seconds=-1.0))
        h_dl.send_response.assert_called_with(408)

        h_eof = _make_mock_handler(body=b'{"a":')
        self.assertIsNone(read_and_parse_json(h_eof, 100))
        h_eof.send_response.assert_called_with(400)

        # Session rate limit check in parse_json_body
        limiter_mock = MagicMock()
        limiter_mock.is_allowed.return_value = False
        h_lim = _make_mock_handler(headers={"Content-Type": "application/json", "Content-Length": "2"}, body=b"{}")
        h_lim.client_address = ("127.0.0.1", 12345)
        self.assertIsNone(parse_json_body(h_lim, session_limiter=limiter_mock))
        h_lim.send_response.assert_called_with(429)

    def test_create_game_basics_buckets_groups_forced_ids_and_custom_cards(self):
        h = _make_mock_handler()
        self.assertIsNone(validate_create_game_basics(h, {"name": 123, "password": "Password123!"}))
        self.assertIsNone(
            validate_create_game_basics(h, {"name": "Ok", "password": "Password123!", "deck_size": True})
        )
        self.assertIsNone(
            validate_create_game_basics(h, {"name": "Ok", "password": "Password123!", "deck_size": "bad"})
        )

        too_many_buckets = [{"id": f"b{i}", "name": "B"} for i in range(16)]
        self.assertIsNone(process_create_game_buckets(h, too_many_buckets))
        self.assertIsNone(process_create_game_buckets(h, [{"id": "bad id!", "name": "B"}]))
        res = process_create_game_buckets(h, [{"id": "b1", "name": "B", "symbol": "★"}])
        self.assertEqual(res[0]["symbol"], "★")

        forced = parse_forced_card_ids(h, [None, True, "", "  #42 ", "custom_x"], "Dev")
        self.assertEqual(forced, [42, "custom_x"])
        self.assertIsNone(_validate_group_categories(h, {"categories": "bad"}, "Dev"))
        self.assertIsNone(_validate_group_categories(h, {"categories": ["x" * 101]}, "Dev"))

        self.assertIsNone(process_create_game_groups(h, "not_list"))
        self.assertIsNone(process_create_game_groups(h, []))
        self.assertIsNone(process_create_game_groups(h, [{"name": f"G{i}"} for i in range(21)]))
        self.assertIsNone(process_create_game_groups(h, ["not_dict"]))
        self.assertIsNone(process_create_game_groups(h, [{"name": "G", "players": "not_list"}]))
        self.assertIsNone(process_create_game_groups(h, [{"name": "G", "players": []}]))
        too_many_players = [{"name": "G1", "categories": ["Sec"], "players": [f"P{i}" for i in range(101)]}]
        self.assertIsNone(process_create_game_groups(h, too_many_players))

        self.assertFalse(validate_submitted_custom_cards(h, "not_a_list"))
        self.assertFalse(validate_submitted_custom_cards(h, ["bad_item"]))
        self.assertFalse(validate_submitted_custom_cards(h, [{"id": i} for i in range(501)]))


if __name__ == "__main__":
    unittest.main()
