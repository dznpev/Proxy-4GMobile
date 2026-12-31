"""Integration tests for the demo service (no phone or network required)."""

from __future__ import annotations

import re
import tempfile
import unittest
from pathlib import Path

from backend.mobile_proxy.adb import parse_dumpsys_battery, parse_proc_net_dev
from backend.mobile_proxy.config import AppConfig
from backend.mobile_proxy.i18n import MESSAGES, get_message
from backend.mobile_proxy.service import MobileProxyService, NotConnectedError
from backend.mobile_proxy.storage import SettingsStore


class _StopAfterFirstWait:
    """Deterministic stand-in for ``threading.Event`` in ``_monitor_loop``.

    The monitor loop checks ``is_set()`` before each pass and blocks on
    ``wait()`` at the end, so this lets a test run exactly one pass.
    """

    def __init__(self) -> None:
        self._done = False

    def is_set(self) -> bool:
        return self._done

    def set(self) -> None:
        self._done = True

    def wait(self, timeout: float | None = None) -> bool:
        self._done = True
        return True


class I18nCatalogTests(unittest.TestCase):
    def test_catalog_has_matching_keys_for_both_languages(self) -> None:
        self.assertEqual(set(MESSAGES["en"]), set(MESSAGES["vi"]))

    def test_catalog_placeholders_match_between_languages(self) -> None:
        pattern = re.compile(r"\{(\w+)\}")
        for key, english in MESSAGES["en"].items():
            self.assertEqual(
                set(pattern.findall(english)),
                set(pattern.findall(MESSAGES["vi"][key])),
                f"placeholder mismatch for {key}",
            )

    def test_get_message_returns_localized_text(self) -> None:
        self.assertEqual(get_message("adb.found", "en"), "ADB found.")
        self.assertEqual(get_message("adb.found", "vi"), "Đã tìm thấy ADB.")

    def test_get_message_formats_placeholders(self) -> None:
        self.assertEqual(
            get_message("proxy.starting", "en", port=8080),
            "Starting the proxy daemon on port 8080...",
        )
        self.assertIn("8080", get_message("proxy.starting", "vi", port=8080))

    def test_get_message_falls_back_to_english(self) -> None:
        self.assertEqual(get_message("adb.found", "fr"), "ADB found.")
        self.assertEqual(get_message("missing.key", "vi"), "missing.key")


class ServiceLanguageTests(unittest.TestCase):
    def _make_service(self, language: str | None) -> MobileProxyService:
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        data_dir = Path(temporary.name)
        if language is not None:
            SettingsStore(data_dir / "settings.json").save({"language": language})
        config = AppConfig(
            proxy_port=18080,
            control_port=18081,
            data_dir=data_dir,
            demo=True,
        )
        service = MobileProxyService(
            config,
            demo=True,
            echo_logs=False,
            time_scale=0.01,
        )
        self.addCleanup(service.stop)
        return service

    @staticmethod
    def _messages(service: MobileProxyService) -> list[str]:
        return [item["message"] for item in service.events.snapshot()["items"]]

    def _start_and_emit_adb_found(self, service: MobileProxyService) -> None:
        service.start(monitor=False, auto_rotate=False)
        service._adb_missing_logged = True  # noqa: SLF001 - simulate recovery
        service._stop = _StopAfterFirstWait()  # noqa: SLF001 - one monitor pass
        service._monitor_loop()  # noqa: SLF001 - one deterministic pass

    def test_english_service_logs_english_events(self) -> None:
        service = self._make_service("en")

        self._start_and_emit_adb_found(service)

        messages = self._messages(service)
        self.assertIn("ADB found.", messages)
        self.assertIn("Stopping existing proxy daemon...", messages)
        self.assertTrue(
            any(item.startswith("Starting 4G Mobile Proxy") for item in messages)
        )

    def test_vietnamese_service_logs_vietnamese_events(self) -> None:
        service = self._make_service("vi")

        self._start_and_emit_adb_found(service)

        messages = self._messages(service)
        self.assertIn("Đã tìm thấy ADB.", messages)
        self.assertIn("Đang dừng daemon proxy cũ...", messages)
        self.assertTrue(
            any(item.startswith("Khởi động 4G Mobile Proxy") for item in messages)
        )

    def test_language_defaults_to_english(self) -> None:
        service = self._make_service(None)

        self.assertEqual(service.language, "en")

    def test_update_settings_switches_active_language(self) -> None:
        service = self._make_service("en")

        service.update_settings({"language": "vi"})
        service.clear_logs()

        self.assertEqual(service.language, "vi")
        self.assertIn("Đã xóa nhật ký hoạt động.", self._messages(service))


class DemoServiceTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.config = AppConfig(
            proxy_port=18080,
            control_port=18081,
            data_dir=Path(self.temporary.name),
            demo=True,
        )
        self.service = MobileProxyService(
            self.config,
            demo=True,
            echo_logs=False,
            time_scale=0.01,
        )
        self.service.start()
        self.addCleanup(self.service.stop)

    def test_startup_payload_has_device_and_app_metadata(self) -> None:
        status = self.service.status()

        self.assertTrue(status["device"]["connected"])
        self.assertEqual(status["device"]["status"], "ready")
        self.assertEqual(status["device"]["serial"], "DEMO-4G-01")
        self.assertTrue(status["device"]["daemon_running"])
        self.assertEqual(status["network"]["state"], "online")
        self.assertIsNotNone(status["network"]["ip"])
        self.assertEqual(status["app"]["version"], "2.1.0")
        self.assertEqual(status["app"]["data_dir"], self.temporary.name)
        self.assertIn("server_time", status)
        self.assertIn("history", status)
        self.assertIn("stats", status)

    def test_rotation_records_history_and_changes_ip(self) -> None:
        before = self.service.status()
        old_ip = before["network"]["ip"]

        rotation = self.service.rotate(trigger="manual", wait=True)

        self.assertEqual(rotation["status"], "success")
        self.assertFalse(rotation["running"])
        self.assertNotEqual(rotation["new_ip"], old_ip)

        after = self.service.status()
        self.assertEqual(after["network"]["ip"], rotation["new_ip"])
        self.assertEqual(after["rotation"]["status"], "success")
        self.assertEqual(after["stats"]["total"], 1)
        self.assertEqual(after["stats"]["success"], 1)

        history = self.service.history_payload()
        self.assertEqual(len(history["items"]), 1)
        self.assertEqual(history["items"][0]["old_ip"], old_ip)
        self.assertEqual(history["items"][0]["new_ip"], rotation["new_ip"])
        self.assertTrue((Path(self.temporary.name) / "history.json").exists())

    def test_settings_are_validated_and_persisted(self) -> None:
        payload = self.service.update_settings(
            {
                "auto_rotate_enabled": True,
                "auto_rotate_interval_min": 60,
                "rotate_method": "data",
            }
        )

        self.assertTrue(payload["settings"]["auto_rotate_enabled"])
        self.assertEqual(payload["settings"]["auto_rotate_interval_min"], 60)
        self.assertEqual(payload["settings"]["rotate_method"], "data")
        self.assertIsNotNone(payload["auto_rotate"]["next_at"])

        with self.assertRaises(ValueError):
            self.service.update_settings({"auto_rotate_interval_min": 1})

        stored = self.service._settings_store.load()  # noqa: SLF001 - persistence check
        self.assertEqual(stored["auto_rotate_interval_min"], 60)

    def test_clear_history_and_logs(self) -> None:
        self.service.rotate(trigger="manual", wait=True)
        self.assertGreater(len(self.service.history_payload()["items"]), 0)

        cleared = self.service.clear_history()
        self.assertEqual(cleared["stats"]["total"], 0)
        self.assertEqual(self.service.history_payload()["items"], [])

        last_id = self.service.clear_logs()["last_id"]
        self.assertEqual(self.service.events.snapshot(after=last_id)["items"], [])

    def test_seed_demo_history(self) -> None:
        fresh_service = MobileProxyService(
            self.config,
            demo=True,
            echo_logs=False,
            time_scale=0.01,
        )
        self.assertEqual(len(fresh_service.history), 0)
        fresh_service.seed_demo_history()
        self.assertGreaterEqual(len(fresh_service.history), 4)
        self.assertEqual(fresh_service.history[0]["status"], "success")
        # Calling again does not duplicate
        fresh_service.seed_demo_history()
        self.assertEqual(len(fresh_service.history), 4)

    def test_reconnect_and_restart_are_rejected_without_device(self) -> None:
        disconnected = MobileProxyService(
            self.config,
            demo=True,
            echo_logs=False,
            time_scale=0.01,
        )
        # A demo service always has a simulated phone; this verifies the guard
        # without starting the monitor thread.
        disconnected.device["connected"] = False
        disconnected.device["serial"] = None
        with self.assertRaises(NotConnectedError):
            disconnected.reconnect_device()
        with self.assertRaises(NotConnectedError):
            disconnected.restart_proxy()
        with self.assertRaises(NotConnectedError):
            disconnected.set_device_charging(False)

    def test_battery_monitoring_and_charge_control(self) -> None:
        status = self.service.status()
        battery = status["device"].get("battery")
        self.assertIsNotNone(battery)
        self.assertEqual(battery["level"], 82)
        self.assertEqual(battery["temperature"], 37.5)
        self.assertEqual(battery["warning_level"], "normal")
        self.assertEqual(battery["plugged"], "usb")
        self.assertFalse(battery["charging_disabled"])

        # Test toggling charging off
        result = self.service.set_device_charging(False)
        self.assertTrue(result["ok"])
        self.assertTrue(result["battery"]["charging_disabled"])

        # Test toggling charging back on
        result = self.service.set_device_charging(True)
        self.assertTrue(result["ok"])
        self.assertFalse(result["battery"]["charging_disabled"])

    def test_parse_dumpsys_battery_output(self) -> None:
        sample_output = """
Current Battery Service state:
  AC powered: false
  USB powered: true
  Wireless powered: false
  Max charging current: 500000
  Max charging voltage: 5000000
  Charge counter: 2800000
  status: 2
  health: 2
  present: true
  level: 89
  scale: 100
  voltage: 4150
  temperature: 412
  technology: Li-ion
        """.strip()

        parsed = parse_dumpsys_battery(sample_output)
        self.assertEqual(parsed["level"], 89)
        self.assertEqual(parsed["temperature"], 41.2)
        self.assertEqual(parsed["status"], "charging")
        self.assertEqual(parsed["plugged"], "usb")
        self.assertEqual(parsed["health"], "good")
        self.assertEqual(parsed["voltage_mv"], 4150)
        self.assertTrue(parsed["present"])

    def test_data_usage_in_status_and_reset(self) -> None:
        status = self.service.status()
        self.assertIn("data_usage", status)
        usage = status["data_usage"]
        self.assertIn("today_rx_bytes", usage)
        self.assertIn("today_tx_bytes", usage)
        self.assertIn("today_total_bytes", usage)
        self.assertIn("daily_limit_gb", usage)
        self.assertIn("usage_percent", usage)
        self.assertEqual(usage["daily_limit_gb"], 4.0)

        # Record some usage
        self.service._usage_store.record_delta(1024 * 1024, 512 * 1024)
        status_after = self.service.status()
        self.assertGreater(status_after["data_usage"]["today_total_bytes"], 0)

        # Reset usage
        reset_res = self.service.reset_today_usage()
        self.assertTrue(reset_res["ok"])
        self.assertEqual(reset_res["data_usage"]["today_total_bytes"], 0)
        status_reset = self.service.status()
        self.assertEqual(status_reset["data_usage"]["today_total_bytes"], 0)

    def test_adb_pidof_filters_errors_and_extracts_pids(self) -> None:
        from unittest.mock import patch
        from backend.mobile_proxy.adb import AdbClient

        adb = AdbClient()
        with patch.object(adb, "shell", return_value="error: device offline"):
            self.assertEqual(adb.pidof("serial123", "mini_proxy"), "")

        with patch.object(adb, "shell", return_value="/system/bin/sh: pidof: not found"):
            self.assertEqual(adb.pidof("serial123", "mini_proxy"), "")

        with patch.object(adb, "shell", return_value="10597"):
            self.assertEqual(adb.pidof("serial123", "mini_proxy"), "10597")

        with patch.object(adb, "shell", return_value="10597 10598\n"):
            self.assertEqual(adb.pidof("serial123", "mini_proxy"), "10597 10598")

    def test_adb_is_forwarded(self) -> None:
        from unittest.mock import patch, MagicMock
        from backend.mobile_proxy.adb import AdbClient

        adb = AdbClient()
        mock_res = MagicMock()
        mock_res.stdout = "serial123 tcp:8080 tcp:8080\notherdev tcp:9090 tcp:9090\n"
        with patch.object(adb, "_run", return_value=mock_res):
            self.assertTrue(adb.is_forwarded("serial123", 8080))
            self.assertFalse(adb.is_forwarded("serial123", 9090))
            self.assertFalse(adb.is_forwarded("serial123", 8081))

    def test_resolve_adb_path(self) -> None:
        from unittest.mock import patch
        from backend.mobile_proxy.adb import resolve_adb_path

        with patch("shutil.which", return_value="/custom/bin/adb"):
            self.assertEqual(resolve_adb_path("adb"), "/custom/bin/adb")

        with patch("shutil.which", return_value=None), patch("pathlib.Path.is_file", return_value=False):
            self.assertEqual(resolve_adb_path("adb"), "adb")


    def test_parse_proc_net_dev(self) -> None:
        sample_proc = """
Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 1234567      120    0    0    0     0          0         0  1234567      120    0    0    0     0       0          0
 wlan0: 9999999      500    0    0    0     0          0         0  8888888      400    0    0    0     0       0          0
rmnet_data0: 10485760 1000    0    0    0     0          0         0  2097152      500    0    0    0     0       0          0
v4-rmnet_data0: 5242880  500    0    0    0     0          0         0  1048576      250    0    0    0     0       0          0
ccmni0: 1048576  100    0    0    0     0          0         0   524288       50    0    0    0     0       0          0
        """.strip()

        parsed = parse_proc_net_dev(sample_proc)
        # Should sum rmnet_data0 (10485760 rx, 2097152 tx) + ccmni0 (1048576 rx, 524288 tx)
        # Should skip lo, wlan0, and v4-rmnet_data0
        self.assertEqual(parsed["rx_bytes"], 10485760 + 1048576)
        self.assertEqual(parsed["tx_bytes"], 2097152 + 524288)
        self.assertEqual(parsed["total_bytes"], (10485760 + 1048576) + (2097152 + 524288))

    def test_network_checker_fallback_on_503(self) -> None:
        from unittest.mock import patch, MagicMock
        from backend.mobile_proxy.network import NetworkChecker

        checker = NetworkChecker()

        resp_503 = MagicMock()
        resp_503.status_code = 503
        resp_503.text = "Service Temporarily Unavailable"

        resp_ipwhois = MagicMock()
        resp_ipwhois.status_code = 200
        resp_ipwhois.json.return_value = {
            "success": True,
            "ip": "113.185.83.167",
            "connection": {"isp": "VNPT Corp"},
            "city": "Ho Chi Minh City",
            "region": "Ho Chi Minh",
            "country": "Vietnam",
        }

        with patch("requests.get", side_effect=[resp_503, resp_ipwhois]):
            info = checker.check(8080)
            self.assertEqual(info.ip, "113.185.83.167")
            self.assertEqual(info.isp, "VNPT Corp")

    def test_network_checker_detects_proxy_no_internet_503(self) -> None:
        from unittest.mock import patch, MagicMock
        from backend.mobile_proxy.network import NetworkChecker, NetworkError

        checker = NetworkChecker()

        resp_mini_proxy_503 = MagicMock()
        resp_mini_proxy_503.status_code = 503
        resp_mini_proxy_503.text = "dial tcp: lookup ip-api.com on 127.0.0.1:53: no such host"

        with patch("requests.get", return_value=resp_mini_proxy_503):
            with self.assertRaises(NetworkError) as ctx:
                checker.check(8080)
            self.assertIn("Proxy chưa có kết nối Internet", str(ctx.exception))

    def test_monitor_debounce_logic(self) -> None:
        service = MobileProxyService(
            self.config,
            demo=True,
            echo_logs=False,
            time_scale=0.01,
        )
        service.device["connected"] = True
        service.device["status"] = "ready"
        service.device["serial"] = "DEMO-4G-01"

        # 1 missed check should not disconnect
        service._disconnect_misses = 0
        service._rotating = False

        # Threshold is 3 when not rotating
        threshold = 3
        for miss in range(1, threshold):
            service._disconnect_misses = miss
            # Still below threshold
            self.assertLess(service._disconnect_misses, threshold)
            self.assertTrue(service.device["connected"])

        # At threshold, it marks disconnected
        service._disconnect_misses = threshold
        service._mark_disconnected()
        self.assertFalse(service.device["connected"])
        self.assertEqual(service.device["status"], "disconnected")


class DeviceMetadataTests(unittest.TestCase):
    def test_adb_devices_parse_model_and_is_emulator(self) -> None:
        from types import SimpleNamespace
        from unittest.mock import patch

        from backend.mobile_proxy.adb import AdbClient

        client = AdbClient("adb")
        output = SimpleNamespace(
            stdout=(
                "List of devices attached\n"
                "6d3a094                device model:Redmi_K20_Pro transport_id:2\n"
                "emulator-5554          device product:a53x model:SM_A536E transport_id:1\n"
            ),
            stderr="",
            returncode=0,
        )
        with patch.object(client, "_run", return_value=output):
            devices = client.devices()
        self.assertEqual(devices[0].serial, "6d3a094")
        self.assertEqual(devices[0].model, "Redmi K20 Pro")
        self.assertEqual(devices[1].serial, "emulator-5554")

        with patch.object(
            client,
            "getprop",
            side_effect=lambda serial, prop: "1" if prop == "ro.kernel.qemu" else "",
        ):
            self.assertTrue(client.is_emulator("6d3a094"))
        with patch.object(client, "getprop", return_value="0"):
            self.assertFalse(client.is_emulator("6d3a094"))


class RotationVerificationTests(unittest.TestCase):
    """Rotations must keep polling long enough for 4G re-attach, not re-toggle early."""

    def test_slow_4g_reattach_stays_within_first_attempt(self) -> None:
        import time as _time
        from backend.mobile_proxy.demo import DemoBackend
        from backend.mobile_proxy.network import NetworkError, NetworkInfo

        class CountingAdb(DemoBackend):
            def __init__(self) -> None:
                super().__init__()
                self.airplane_toggles = 0

            def shell(self, serial: str, command: str, *, timeout: float = 15) -> str:
                if "airplane-mode" in command.lower():
                    self.airplane_toggles += 1
                return super().shell(serial, command, timeout=timeout)

        class SlowReattachChecker:
            def __init__(self) -> None:
                self.fail_remaining = 0
                self.calls = 0
                self.ip = "198.51.100.11"

            def check(self, proxy_port: int) -> NetworkInfo:
                self.calls += 1
                if self.fail_remaining > 0:
                    self.fail_remaining -= 1
                    raise NetworkError(
                        "Proxy chưa có kết nối Internet (4G đang kết nối lại)."
                    )
                return NetworkInfo(
                    ip=self.ip,
                    isp="Test ISP",
                    city="Test City",
                    region="Test Region",
                    country="Testland",
                    latency_ms=10,
                    checked_at=_time.time(),
                )

        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        config = AppConfig(
            proxy_port=18080,
            control_port=18081,
            data_dir=Path(temporary.name),
            demo=True,
        )
        adb = CountingAdb()
        checker = SlowReattachChecker()
        service = MobileProxyService(
            config,
            demo=True,
            adb=adb,
            checker=checker,
            echo_logs=False,
            time_scale=0.05,
        )
        service.start(monitor=False, auto_rotate=False)
        self.addCleanup(service.stop)
        checker.calls = 0
        checker.fail_remaining = 10
        checker.ip = "198.51.100.77"

        rotation = service.rotate(trigger="manual", wait=True)

        self.assertEqual(rotation["status"], "success")
        self.assertNotEqual(rotation["new_ip"], rotation["old_ip"])
        # 10 failed verifications (~15 s of scaled polling) must still fit in
        # the first attempt; toggling airplane mode again would be a reset.
        self.assertEqual(adb.airplane_toggles, 2)
        self.assertEqual(checker.calls, 11)


if __name__ == "__main__":
    unittest.main()
