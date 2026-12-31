"""Unit tests for settings validation and the activity log."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from backend.mobile_proxy.events import EventLog
from backend.mobile_proxy.storage import (
    DEFAULT_SETTINGS,
    LANGUAGES,
    DataUsageStore,
    HistoryStore,
    SettingsStore,
    validate_settings,
)


class ValidateSettingsTests(unittest.TestCase):
    def test_defaults_are_applied(self) -> None:
        self.assertEqual(validate_settings({}, DEFAULT_SETTINGS), DEFAULT_SETTINGS)

    def test_valid_patch_is_merged(self) -> None:
        result = validate_settings(
            {
                "auto_rotate_enabled": True,
                "auto_rotate_interval_min": 45,
                "rotate_method": "data",
            },
            DEFAULT_SETTINGS,
        )
        self.assertTrue(result["auto_rotate_enabled"])
        self.assertEqual(result["auto_rotate_interval_min"], 45)
        self.assertEqual(result["rotate_method"], "data")

    def test_interval_boundaries(self) -> None:
        for value in (2, 1440):
            result = validate_settings(
                {"auto_rotate_interval_min": value}, DEFAULT_SETTINGS
            )
            self.assertEqual(result["auto_rotate_interval_min"], value)

        for value in (1, 1441):
            with self.assertRaises(ValueError):
                validate_settings(
                    {"auto_rotate_interval_min": value}, DEFAULT_SETTINGS
                )

    def test_invalid_values_are_rejected(self) -> None:
        with self.assertRaises(ValueError):
            validate_settings({"auto_rotate_enabled": "yes"}, DEFAULT_SETTINGS)
        with self.assertRaises(ValueError):
            validate_settings({"auto_rotate_interval_min": "soon"}, DEFAULT_SETTINGS)
        with self.assertRaises(ValueError):
            validate_settings({"rotate_method": "wifi"}, DEFAULT_SETTINGS)


class LanguageSettingsTests(unittest.TestCase):
    def test_supported_languages(self) -> None:
        self.assertEqual(LANGUAGES, ("en", "vi"))

    def test_default_language_is_english(self) -> None:
        self.assertEqual(DEFAULT_SETTINGS["language"], "en")

    def test_language_patch_is_merged(self) -> None:
        for language in LANGUAGES:
            result = validate_settings({"language": language}, DEFAULT_SETTINGS)
            self.assertEqual(result["language"], language)

    def test_older_settings_without_language_default_to_english(self) -> None:
        result = validate_settings({"rotate_method": "data"}, DEFAULT_SETTINGS)
        self.assertEqual(result["language"], "en")

    def test_invalid_language_is_rejected(self) -> None:
        for value in ("invalid", "", None, "EN", 1):
            with self.assertRaises(ValueError):
                validate_settings({"language": value}, DEFAULT_SETTINGS)


class StoreTests(unittest.TestCase):
    def test_settings_round_trip(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "settings.json"
            store = SettingsStore(path)
            saved = {
                "auto_rotate_enabled": True,
                "auto_rotate_interval_min": 15,
                "rotate_method": "data",
                "daily_data_limit_gb": 4.0,
                "language": "vi",
                "api_token": "",
                "device_serial": "",
            }
            store.save(saved)

            self.assertEqual(store.load(), saved)
            self.assertEqual(json.loads(path.read_text(encoding="utf-8")), saved)

    def test_real_api_token_survives_restart(self) -> None:
        """A real 32-hex token must reload byte-for-byte with changed settings."""
        token = "0123456789abcdef0123456789abcdef"
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "settings.json"
            saved = {
                "auto_rotate_enabled": False,
                "auto_rotate_interval_min": 90,
                "rotate_method": "airplane",
                "daily_data_limit_gb": 12.5,
                "language": "vi",
                "api_token": token,
            }
            SettingsStore(path).save(saved)
            self.assertEqual(
                json.loads(path.read_text(encoding="utf-8"))["api_token"], token
            )

            restored = SettingsStore(path).load()
            self.assertEqual(restored["api_token"], token)
            self.assertFalse(restored["auto_rotate_enabled"])
            self.assertEqual(restored["auto_rotate_interval_min"], 90)
            self.assertEqual(restored["rotate_method"], "airplane")
            self.assertEqual(restored["daily_data_limit_gb"], 12.5)
            self.assertEqual(restored["language"], "vi")

    def test_garbled_api_token_preserves_other_settings(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "settings.json"
            path.write_text(
                json.dumps(
                    {
                        "auto_rotate_enabled": True,
                        "auto_rotate_interval_min": 45,
                        "rotate_method": "data",
                        "daily_data_limit_gb": 7.5,
                        "language": "vi",
                        "api_token": "not-a-valid-token",
                    }
                ),
                encoding="utf-8",
            )
            settings = SettingsStore(path).load()
            self.assertTrue(settings["auto_rotate_enabled"])
            self.assertEqual(settings["auto_rotate_interval_min"], 45)
            self.assertEqual(settings["rotate_method"], "data")
            self.assertEqual(settings["daily_data_limit_gb"], 7.5)
            self.assertEqual(settings["language"], "vi")
            self.assertEqual(settings["api_token"], "")

    def test_public_settings_omits_token(self) -> None:
        from backend.mobile_proxy.storage import public_settings

        payload = public_settings({"language": "en", "api_token": "a" * 32})
        self.assertNotIn("api_token", payload)
        self.assertEqual(payload["language"], "en")

    def test_generate_api_token_is_32_hex(self) -> None:
        from backend.mobile_proxy.storage import generate_api_token

        token = generate_api_token()
        self.assertEqual(len(token), 32)
        self.assertRegex(token, r"^[0-9a-f]{32}$")

    def test_invalid_settings_file_falls_back_to_defaults(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "settings.json"
            path.write_text('{"auto_rotate_interval_min": 1}', encoding="utf-8")
            self.assertEqual(SettingsStore(path).load(), DEFAULT_SETTINGS)

    def test_settings_file_without_language_loads_english(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "settings.json"
            path.write_text(
                '{"auto_rotate_enabled": true, "rotate_method": "data"}',
                encoding="utf-8",
            )
            loaded = SettingsStore(path).load()
            self.assertEqual(loaded["language"], "en")
            self.assertTrue(loaded["auto_rotate_enabled"])
            self.assertEqual(loaded["rotate_method"], "data")

    def test_device_serial_round_trip_and_public_strip(self) -> None:
        from backend.mobile_proxy.storage import public_settings

        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "settings.json"
            store = SettingsStore(path)
            settings = store.load()
            settings["device_serial"] = " 6d3a094 "
            store.save(settings)

            loaded = store.load()
            self.assertEqual(loaded["device_serial"], "6d3a094")
            self.assertNotIn("device_serial", public_settings(loaded))
            patched = validate_settings(
                {"device_serial": "emulator-5554", "language": "vi"}, loaded
            )
            self.assertEqual(patched["device_serial"], "6d3a094")
            self.assertEqual(patched["language"], "vi")

    def test_corrupt_device_serial_degrades_to_empty(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "settings.json"
            path.write_text(
                json.dumps(
                    {
                        "device_serial": {"bad": True},
                        "auto_rotate_interval_min": 45,
                        "language": "vi",
                    }
                ),
                encoding="utf-8",
            )
            loaded = SettingsStore(path).load()
            self.assertEqual(loaded["device_serial"], "")
            self.assertEqual(loaded["auto_rotate_interval_min"], 45)
            self.assertEqual(loaded["language"], "vi")

    def test_history_round_trip_and_filtering(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "history.json"
            store = HistoryStore(path)
            entries = [
                {"id": "b", "ts": 2, "status": "failed"},
                {"id": "a", "ts": 1, "status": "success"},
                {"id": "bad", "ts": 3, "status": "pending"},
            ]
            store.save(entries)

            loaded = store.load()
            self.assertEqual([item["id"] for item in loaded], ["b", "a"])
            self.assertEqual([item["id"] for item in store.load()], ["b", "a"])

    def test_data_usage_store_delta_and_reset(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "usage.json"
            store = DataUsageStore(path)

            initial = store.get_today(for_date="2026-10-31")
            self.assertEqual(initial["total_bytes"], 0)

            updated = store.record_delta(1024, 512, for_date="2026-10-31")
            self.assertEqual(updated["rx_bytes"], 1024)
            self.assertEqual(updated["tx_bytes"], 512)
            self.assertEqual(updated["total_bytes"], 1536)

            updated2 = store.record_delta(2048, 1024, for_date="2026-10-31")
            self.assertEqual(updated2["rx_bytes"], 3072)
            self.assertEqual(updated2["tx_bytes"], 1536)
            self.assertEqual(updated2["total_bytes"], 4608)

            reset = store.reset_today(for_date="2026-10-31")
            self.assertEqual(reset["total_bytes"], 0)
            self.assertEqual(store.get_today(for_date="2026-10-31")["total_bytes"], 0)


class EventLogTests(unittest.TestCase):
    def test_snapshot_after_and_limit(self) -> None:
        log = EventLog(echo=False)
        for index in range(5):
            log.add("info", f"event {index}", source="test")

        snapshot = log.snapshot(after=2, limit=2)
        self.assertEqual(snapshot["last_id"], 5)
        self.assertEqual([item["message"] for item in snapshot["items"]], ["event 3", "event 4"])

    def test_clear_keeps_increasing_ids(self) -> None:
        log = EventLog(echo=False)
        log.add("info", "first")
        cleared_at = log.clear()
        entry = log.add("info", "second")

        self.assertEqual(cleared_at, 1)
        self.assertEqual(entry["id"], 2)
        self.assertEqual(log.snapshot(after=1)["items"][0]["message"], "second")


if __name__ == "__main__":
    unittest.main()
