"""HTTP-level tests for the dashboard and compatibility API."""

from __future__ import annotations

import io
import json
import re
import socket
import struct
import tempfile
import threading
import time
import unittest
from contextlib import redirect_stderr
from http.client import HTTPConnection
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from backend.mobile_proxy.config import WEB_DIR, AppConfig
from backend.mobile_proxy.server import DashboardServer
from backend.mobile_proxy.service import MobileProxyService


class DashboardServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.temporary = tempfile.TemporaryDirectory()
        cls.config = AppConfig(
            proxy_port=18090,
            control_port=0,
            data_dir=Path(cls.temporary.name),
            demo=True,
        )
        cls.service = MobileProxyService(
            cls.config,
            demo=True,
            echo_logs=False,
            time_scale=0.01,
        )
        cls.service.start()
        cls.server = DashboardServer(cls.service, cls.config)
        cls.server.start()
        cls.port = cls.server.port

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.stop()
        cls.service.stop()
        cls.temporary.cleanup()

    def request(
        self,
        path: str,
        *,
        method: str = "GET",
        payload: dict | None = None,
        headers: dict[str, str] | None = None,
        port: int | None = None,
    ) -> tuple[int, dict[str, str], bytes]:
        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        merged = dict(headers or {})
        if data:
            merged.setdefault("Content-Type", "application/json")
        request = Request(
            f"http://127.0.0.1:{port or self.port}{path}",
            data=data,
            headers=merged,
            method=method,
        )
        try:
            with urlopen(request, timeout=10) as response:
                return response.status, dict(response.headers), response.read()
        except HTTPError as exc:
            try:
                return exc.code, dict(exc.headers), exc.read()
            finally:
                exc.close()

    def json_request(
        self,
        path: str,
        *,
        method: str = "GET",
        payload: dict | None = None,
        headers: dict[str, str] | None = None,
        port: int | None = None,
    ) -> tuple[int, dict]:
        status, _, body = self.request(
            path, method=method, payload=payload, headers=headers, port=port
        )
        return status, json.loads(body)

    def settle_rotation(self, timeout: float = 10.0) -> dict:
        """Wait for the shared service's in-flight rotation, if any, to finish.

        The class shares one service across tests, so a rotation started by an
        earlier test can still be running and make the next one answer 409.
        """
        deadline = time.time() + timeout
        _, current = self.json_request("/api/status")
        rotation = current["rotation"]
        while time.time() < deadline and rotation["running"]:
            time.sleep(0.05)
            _, current = self.json_request("/api/status")
            rotation = current["rotation"]
        return rotation

    def raw_socket(self) -> socket.socket:
        """Open a raw TCP connection to the dashboard."""
        return socket.create_connection(("127.0.0.1", self.port), timeout=10)

    def abortive_close(self, sock: socket.socket) -> None:
        """Close a socket with SO_LINGER=0 so the peer receives a TCP RST."""
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
        sock.close()

    def test_dashboard_index_and_assets_are_served(self) -> None:
        index_path = WEB_DIR / "index.html"
        if not index_path.exists():
            self.skipTest("frontend/dist chưa được build (chạy: cd frontend && npm run build)")

        status, headers, body = self.request("/")
        self.assertEqual(status, 200)
        self.assertIn("text/html", headers["Content-Type"])
        self.assertIn(b"4G Mobile Proxy", body)

        html = body.decode("utf-8")
        script = re.search(r'src="(/assets/[^"]+\.js)"', html)
        stylesheet = re.search(r'href="(/assets/[^"]+\.css)"', html)
        self.assertIsNotNone(script, "index.html thiếu script bundle")
        self.assertIsNotNone(stylesheet, "index.html thiếu stylesheet bundle")

        status, headers, asset = self.request(script.group(1))
        self.assertEqual(status, 200)
        self.assertIn("text/javascript", headers["Content-Type"])
        self.assertGreater(len(asset), 1000)

        for path in (stylesheet.group(1), "/favicon.svg", "/assets/fonts/OFL.txt"):
            status, _, _ = self.request(path)
            self.assertEqual(status, 200, path)

    def test_security_headers_are_present(self) -> None:
        _, headers, _ = self.request("/")
        csp = headers["Content-Security-Policy"]
        self.assertIn("default-src 'self'", csp)
        self.assertIn("script-src 'self'", csp)
        self.assertIn("font-src 'self'", csp)
        self.assertNotIn("unsafe-inline", csp)
        self.assertEqual(headers["X-Frame-Options"], "DENY")
        self.assertEqual(headers["X-Content-Type-Options"], "nosniff")

    def test_token_created_on_start_and_not_in_status(self) -> None:
        token = self.service.api_token
        self.assertRegex(token, r"^[0-9a-f]{32}$")

        _, status = self.json_request("/api/status")
        self.assertNotIn("api_token", status["settings"])

        _, settings = self.json_request("/api/settings")
        self.assertNotIn("api_token", settings["settings"])

    def test_regenerate_api_token_replaces_token(self) -> None:
        before = self.service.api_token
        payload = self.service.regenerate_api_token()
        self.assertNotEqual(payload["token"], before)
        self.assertEqual(self.service.api_token, payload["token"])

    def test_status_payload_contract(self) -> None:
        status, payload = self.json_request("/api/status")
        self.assertEqual(status, 200)
        for key in (
            "app",
            "device",
            "proxy",
            "network",
            "rotation",
            "auto_rotate",
            "settings",
            "stats",
            "history",
            "server_time",
        ):
            self.assertIn(key, payload)
        self.assertEqual(payload["device"]["status"], "ready")
        self.assertEqual(payload["app"]["data_dir"], self.temporary.name)
        self.assertEqual(payload["proxy"]["port"], 18090)

    def test_settings_update_and_validation_error(self) -> None:
        status, payload = self.json_request(
            "/api/settings",
            method="POST",
            payload={
                "auto_rotate_enabled": True,
                "auto_rotate_interval_min": 20,
                "rotate_method": "airplane",
            },
        )
        self.assertEqual(status, 200)
        self.assertTrue(payload["ok"])
        self.assertEqual(payload["settings"]["auto_rotate_interval_min"], 20)

        status, payload = self.json_request(
            "/api/settings",
            method="POST",
            payload={"auto_rotate_interval_min": 1},
        )
        self.assertEqual(status, 422)
        self.assertEqual(payload["error"]["code"], "validation_error")

    def test_settings_patch_updates_language(self) -> None:
        status, payload = self.json_request(
            "/api/settings", method="PATCH", payload={"language": "vi"}
        )
        self.assertEqual(status, 200)
        self.assertTrue(payload["ok"])
        self.assertEqual(payload["settings"]["language"], "vi")

        status, settings = self.json_request("/api/settings")
        self.assertEqual(status, 200)
        self.assertEqual(settings["settings"]["language"], "vi")

        status, logs = self.json_request("/api/logs?after=0&limit=500")
        self.assertEqual(status, 200)
        self.assertTrue(
            any("Đã đổi ngôn ngữ" in item["message"] for item in logs["items"]),
            "PATCH should record a Vietnamese language-change log",
        )

        status, payload = self.json_request(
            "/api/settings", method="PATCH", payload={"language": "fr"}
        )
        self.assertEqual(status, 422)
        self.assertEqual(payload["error"]["code"], "validation_error")
        self.assertEqual(payload["error"]["message"], "Ngôn ngữ không hợp lệ.")

        status, payload = self.json_request(
            "/api/settings", method="PATCH", payload={"language": "en"}
        )
        self.assertEqual(status, 200)
        self.assertEqual(payload["settings"]["language"], "en")

        status, payload = self.json_request(
            "/api/settings", method="PATCH", payload={"language": "invalid"}
        )
        self.assertEqual(status, 422)
        self.assertEqual(payload["error"]["code"], "validation_error")
        self.assertEqual(payload["error"]["message"], "Invalid language.")

        status, payload = self.json_request("/api/rotate", method="PATCH", payload={})
        self.assertEqual(status, 404)
        self.assertEqual(payload["error"]["code"], "not_found")

    def test_settings_patch_cannot_overwrite_api_token(self) -> None:
        """The settings route must never accept a client-supplied rotate token."""
        before = self.service.api_token
        status, payload = self.json_request(
            "/api/settings", method="PATCH", payload={"api_token": "deadbeef"}
        )
        self.assertEqual(status, 200)
        self.assertNotIn("api_token", payload["settings"])
        self.assertEqual(self.service.api_token, before)

        status, settings = self.json_request("/api/settings")
        self.assertEqual(status, 200)
        self.assertNotIn("api_token", settings["settings"])

    def test_patch_with_body_keeps_connection_in_sync(self) -> None:
        body = json.dumps({"unexpected": True})
        connection = HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            connection.request(
                "PATCH",
                "/api/rotate",
                body=body,
                headers={"Content-Type": "application/json"},
            )
            response = connection.getresponse()
            self.assertEqual(response.status, 404)
            payload = json.loads(response.read())
            self.assertEqual(payload["error"]["code"], "not_found")

            connection.request("GET", "/api/settings")
            response = connection.getresponse()
            self.assertEqual(response.status, 200)
            self.assertIn("language", json.loads(response.read())["settings"])

            connection.request(
                "PATCH",
                "/missing-page",
                body=body,
                headers={"Content-Type": "application/json"},
            )
            response = connection.getresponse()
            self.assertEqual(response.status, 404)
            response.read()

            connection.request("GET", "/api/health")
            response = connection.getresponse()
            self.assertEqual(response.status, 200)
            self.assertTrue(json.loads(response.read())["ok"])
        finally:
            connection.close()

    def test_client_reset_does_not_print_traceback(self) -> None:
        """A client that resets a keep-alive connection must not produce a traceback."""
        buffer = io.StringIO()
        sock = self.raw_socket()
        try:
            sock.sendall(b"GET /api/status HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
            sock.recv(65535)
            # Let the server finish writing and go back to waiting for the next
            # request on this keep-alive connection - that is the exact moment a
            # real browser reset arrives.
            time.sleep(0.3)
            with redirect_stderr(buffer):
                self.abortive_close(sock)
                time.sleep(0.5)
        finally:
            try:
                sock.close()
            except OSError:
                pass
        stderr = buffer.getvalue()
        self.assertNotIn("Traceback", stderr)
        self.assertNotIn("ConnectionResetError", stderr)
        self.assertNotIn("Exception occurred during processing", stderr)

    def test_unexpected_error_still_prints_traceback(self) -> None:
        """Real server-side exceptions must still surface as a traceback."""
        buffer = io.StringIO()
        with redirect_stderr(buffer):
            try:
                raise RuntimeError("synthetic server failure")
            except RuntimeError:
                self.server.httpd.handle_error(None, ("127.0.0.1", 1))

        stderr = buffer.getvalue()
        self.assertIn("synthetic server failure", stderr)
        self.assertIn("Traceback", stderr)

    def test_server_still_serves_requests_after_client_reset(self) -> None:
        """Swallowing a client reset must not break later requests."""
        sock = self.raw_socket()
        try:
            sock.sendall(b"GET /api/status HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
            sock.recv(65535)
            time.sleep(0.3)
            self.abortive_close(sock)
        finally:
            try:
                sock.close()
            except OSError:
                pass
        time.sleep(0.3)

        status, payload = self.json_request("/api/status")
        self.assertEqual(status, 200)
        self.assertIn("app", payload)

    def test_dashboard_handler_has_idle_timeout(self) -> None:
        """Idle keep-alive connections must be reaped, not held open forever."""
        from backend.mobile_proxy import server as server_module

        self.assertEqual(server_module._DashboardHandler.timeout, 60)

    def test_idle_keepalive_connection_is_reaped(self) -> None:
        """A connection that sends nothing must be closed by the server."""
        from backend.mobile_proxy import server as server_module

        original = server_module._DashboardHandler.timeout
        server_module._DashboardHandler.timeout = 1
        buffer = io.StringIO()
        try:
            sock = self.raw_socket()
            with redirect_stderr(buffer):
                sock.settimeout(10)
                data = sock.recv(65535)
                sock.close()
        finally:
            server_module._DashboardHandler.timeout = original

        self.assertEqual(data, b"")
        self.assertNotIn("Traceback", buffer.getvalue())

    def test_keepalive_still_works_after_one_connection_is_reset(self) -> None:
        """One aborted connection must not affect another live keep-alive connection."""
        survivor = HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            survivor.request("GET", "/api/health")
            response = survivor.getresponse()
            self.assertEqual(response.status, 200)
            self.assertTrue(json.loads(response.read())["ok"])

            victim = self.raw_socket()
            try:
                victim.sendall(b"GET /api/status HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
                victim.recv(65535)
                time.sleep(0.3)
                self.abortive_close(victim)
            finally:
                try:
                    victim.close()
                except OSError:
                    pass
            time.sleep(0.3)

            # The surviving connection is still usable, and still keep-alive.
            survivor.request("GET", "/api/health")
            response = survivor.getresponse()
            self.assertEqual(response.status, 200)
            self.assertTrue(json.loads(response.read())["ok"])

            survivor.request("GET", "/api/settings")
            response = survivor.getresponse()
            self.assertEqual(response.status, 200)
            self.assertIn("settings", json.loads(response.read()))
        finally:
            survivor.close()

    def test_client_disconnect_classification(self) -> None:
        """Only peer-gone errors are classified as disconnects; real faults are not."""
        from backend.mobile_proxy import server as server_module

        self.assertTrue(server_module._is_client_disconnect(ConnectionResetError()))
        self.assertTrue(server_module._is_client_disconnect(BrokenPipeError()))
        self.assertTrue(server_module._is_client_disconnect(ConnectionAbortedError()))
        self.assertTrue(server_module._is_client_disconnect(TimeoutError()))
        self.assertFalse(server_module._is_client_disconnect(RuntimeError()))
        self.assertFalse(server_module._is_client_disconnect(ValueError()))

    def test_loopback_helper_handles_mapped_ipv4(self) -> None:
        from backend.mobile_proxy.server import _is_loopback

        def handler(host: str):
            return SimpleNamespace(client_address=(host, 1234))

        self.assertTrue(_is_loopback(handler("127.0.0.1")))
        self.assertTrue(_is_loopback(handler("127.0.0.53")))
        self.assertTrue(_is_loopback(handler("::1")))
        self.assertTrue(_is_loopback(handler("::ffff:127.0.0.1")))
        self.assertFalse(_is_loopback(handler("10.0.0.5")))
        self.assertFalse(_is_loopback(handler("not-an-ip")))

    def test_request_token_precedence_and_state(self) -> None:
        from backend.mobile_proxy.server import _DashboardHandler

        def extract(headers: dict[str, str] | None = None, path: str = "/api/rotate"):
            return _DashboardHandler._request_token(
                SimpleNamespace(headers=headers or {}, path=path)
            )

        self.assertEqual(extract({"Authorization": "Bearer abc"}), "abc")
        self.assertEqual(extract({"Authorization": "bearer   abc  "}), "abc")
        self.assertEqual(
            extract({"Authorization": "BeArEr abc", "X-Api-Token": "ignored"}), "abc"
        )
        # A non-Bearer Authorization header must fall through, not crash.
        self.assertEqual(
            extract({"Authorization": "Basic zzz", "X-Api-Token": "hdr"}), "hdr"
        )
        self.assertEqual(extract({"Authorization": "Bearer"}), None)
        self.assertEqual(extract({"X-Api-Token": " hdr "}), "hdr")
        self.assertEqual(extract(path="/api/rotate?token=q"), "q")
        self.assertEqual(
            extract({"Authorization": "Basic zzz"}, "/api/rotate?token=q"), "q"
        )
        self.assertEqual(
            extract({"X-Api-Token": "hdr"}, "/api/rotate?token=q"), "hdr"
        )
        self.assertIsNone(extract())

        def state(token: str, provided: str | None) -> str:
            request = SimpleNamespace(
                service=SimpleNamespace(api_token=token),
                headers={"X-Api-Token": provided} if provided else {},
                path="/api/rotate",
            )
            request._request_token = lambda: _DashboardHandler._request_token(request)
            return _DashboardHandler._token_state(request)

        self.assertEqual(state("secret", "secret"), "ok")
        self.assertEqual(state("secret", "wrong"), "invalid")
        self.assertEqual(state("secret", None), "missing")
        # A service with no token store must never authenticate anything.
        self.assertEqual(state("", ""), "missing")
        self.assertEqual(state("", "anything"), "invalid")

    def test_stalled_request_body_does_not_print_traceback(self) -> None:
        """A client that stalls mid-body must not leave a traceback behind.

        The partial body stays in the read buffer when the read times out. If the
        handler returns without closing the connection, the server loops back and
        reads those leftover bytes on a socket that already timed out, which
        raises OSError("cannot read from timed out object") and dumps a traceback
        that looks exactly like a client reset.
        """
        from backend.mobile_proxy import server as server_module

        original = server_module._DashboardHandler.timeout
        server_module._DashboardHandler.timeout = 1
        buffer = io.StringIO()
        chunks: list[bytes] = []
        try:
            sock = self.raw_socket()
            sock.settimeout(10)
            sock.sendall(
                b"POST /api/settings HTTP/1.1\r\n"
                b"Host: 127.0.0.1\r\n"
                b"Content-Type: application/json\r\n"
                b"Content-Length: 100\r\n"
                b"\r\n"
                b'{"partial":'
            )
            with redirect_stderr(buffer):
                try:
                    while True:
                        chunk = sock.recv(65535)
                        if not chunk:
                            break
                        chunks.append(chunk)
                except OSError:
                    pass
                sock.close()
        finally:
            server_module._DashboardHandler.timeout = original

        stderr = buffer.getvalue()
        self.assertNotIn("Traceback", stderr)
        self.assertNotIn("cannot read from timed out object", stderr)
        self.assertEqual(b"".join(chunks), b"", "a stalled request must not be answered")

    def test_write_timeout_does_not_report_internal_error(self) -> None:
        """A socket write timeout must not be reported as a dashboard internal error."""
        from backend.mobile_proxy import server as server_module

        original_send = server_module._DashboardHandler._send
        original_timeout = server_module._DashboardHandler.timeout

        def raising_send(self, status, content_type, body, *, cache, extra_headers=None):
            raise TimeoutError("simulated write timeout")

        server_module._DashboardHandler._send = raising_send
        server_module._DashboardHandler.timeout = 1
        try:
            with self.assertRaises(OSError):
                self.request("/api/status")
        finally:
            server_module._DashboardHandler._send = original_send
            server_module._DashboardHandler.timeout = original_timeout

        messages = [
            item["message"]
            for item in self.service.events.snapshot(after=0, limit=500)["items"]
        ]
        self.assertFalse(
            any("Lỗi máy chủ dashboard" in message for message in messages),
            f"write timeout leaked into the dashboard event log: {messages}",
        )

    def test_rotation_endpoint_and_history(self) -> None:
        self.json_request("/api/history/clear", method="POST", payload={})
        token = self.service.api_token
        status, payload = self.json_request(f"/api/rotate?token={token}&wait=0")
        self.assertEqual(status, 202)
        self.assertTrue(payload["rotation"]["running"])

        deadline = time.time() + 10
        rotation = payload["rotation"]
        while time.time() < deadline:
            _, current = self.json_request("/api/status")
            rotation = current["rotation"]
            if not rotation["running"]:
                break
            time.sleep(0.05)

        self.assertFalse(rotation["running"])
        self.assertEqual(rotation["status"], "success")

        status, history = self.json_request("/api/history")
        self.assertEqual(status, 200)
        self.assertEqual(len(history["items"]), 1)
        self.assertEqual(history["items"][0]["status"], "success")

    def test_rotate_get_returns_new_ip_text(self) -> None:
        self.settle_rotation()
        token = self.service.api_token
        status, headers, body = self.request(f"/api/rotate?token={token}")
        self.assertEqual(status, 200)
        self.assertIn("text/plain", headers["Content-Type"])
        decoded = body.decode("utf-8")
        # Exactly one trailing newline and no other: ``curl`` output is the IP.
        self.assertTrue(decoded.endswith("\n"), decoded)
        self.assertEqual(decoded.count("\n"), 1, decoded)
        self.assertEqual(decoded, decoded.strip() + "\n")
        # The demo backend always lands on a different IP than the one it held
        # before the rotation, so the header must say so - not merely exist.
        self.assertEqual(headers["X-Ip-Changed"], "true")

    def test_rotate_get_wait_zero_returns_202(self) -> None:
        self.settle_rotation()
        token = self.service.api_token
        status, payload = self.json_request(f"/api/rotate?token={token}&wait=0")
        self.assertEqual(status, 202)
        self.assertTrue(payload["rotation"]["running"])
        self.settle_rotation()

    def test_rotate_get_json_format(self) -> None:
        self.settle_rotation()
        token = self.service.api_token
        status, headers, body = self.request(f"/api/rotate?token={token}&format=json")
        payload = json.loads(body)
        self.assertEqual(status, 200)
        self.assertTrue(payload["ok"])
        self.assertTrue(payload["ip"])
        self.assertIs(payload["changed"], True)
        self.assertEqual(headers["X-Ip-Changed"], "true")
        self.assertEqual(payload["rotation"]["status"], "success")

    def test_rotate_requires_token(self) -> None:
        status, headers, body = self.request("/api/rotate")
        self.assertEqual(status, 401)
        self.assertEqual(headers["WWW-Authenticate"], "Bearer")
        self.assertIn("token required", body.decode("utf-8"))

    def test_rotate_rejects_invalid_token(self) -> None:
        status, _, body = self.request("/api/rotate?token=deadbeef")
        self.assertEqual(status, 401)
        self.assertIn("invalid token", body.decode("utf-8"))

    def test_rotate_accepts_bearer_header(self) -> None:
        self.settle_rotation()
        token = self.service.api_token
        status, _, _ = self.request(
            "/api/rotate", headers={"Authorization": f"Bearer {token}"}
        )
        self.assertEqual(status, 200)

    def test_rotate_accepts_x_api_token_header(self) -> None:
        self.settle_rotation()
        status, _, _ = self.request(
            "/api/rotate", headers={"X-Api-Token": self.service.api_token}
        )
        self.assertEqual(status, 200)

    def test_post_rotate_is_gone(self) -> None:
        status, headers, _ = self.request("/api/rotate", method="POST", payload={})
        self.assertEqual(status, 405)
        self.assertEqual(headers["Allow"], "GET")

    def test_rotate_without_device_returns_409_text(self) -> None:
        service = MobileProxyService(
            AppConfig(
                proxy_port=0,
                control_port=0,
                data_dir=Path(self.temporary.name),
                demo=True,
            ),
            demo=True,
            echo_logs=False,
            time_scale=0.01,
        )
        server = DashboardServer(service, self.config)
        service.device["connected"] = False
        server.start()
        try:
            status, headers, body = self.request(
                f"/api/rotate?token={service.api_token}", port=server.port
            )
            self.assertEqual(status, 409)
            self.assertIn(b"error:", body)
            self.assertNotIn("X-Ip-Changed", headers)
        finally:
            server.stop()
            service.stop()

    def test_rotate_failure_returns_502_text_without_header(self) -> None:
        """A rotation the backend reports as failed must not look like a success.

        The checker is the seam the service already exposes for injection, so
        forcing a failure needs no mocking of ``_run_rotation``: every verify
        attempt raises and the second one escalates to a failed rotation.
        """
        from backend.mobile_proxy.network import NetworkError

        class FailingChecker:
            def check(self, proxy_port: int):
                raise NetworkError("verify failed")

        service = MobileProxyService(
            AppConfig(
                proxy_port=0,
                control_port=0,
                data_dir=Path(self.temporary.name),
                demo=True,
            ),
            demo=True,
            checker=FailingChecker(),
            echo_logs=False,
            time_scale=0.01,
        )
        server = DashboardServer(service, self.config)
        service.start()
        server.start()
        try:
            status, headers, body = self.request(
                f"/api/rotate?token={service.api_token}", port=server.port
            )
            self.assertEqual(status, 502)
            # Pinned exactly: a doubled prefix would read
            # "error: rotation failed: rotation failed: verify failed".
            self.assertEqual(body, b"error: rotation failed: verify failed\n")
            self.assertNotIn("X-Ip-Changed", headers)
        finally:
            server.stop()
            service.stop()

    def test_rotate_timeout_returns_504_text_without_header(self) -> None:
        """A rotation still running at the wait deadline must answer 504."""
        service = MobileProxyService(
            AppConfig(
                proxy_port=0,
                control_port=0,
                data_dir=Path(self.temporary.name),
                demo=True,
            ),
            demo=True,
            echo_logs=False,
            time_scale=0.05,
        )
        server = DashboardServer(service, self.config)
        service.start()
        server.start()
        try:
            # A real rotation takes ~0.3 s at this scale, so a 10 ms wait is
            # guaranteed to expire while the thread is still alive.
            with patch("backend.mobile_proxy.server.ROTATE_WAIT_TIMEOUT", 0.01):
                status, headers, body = self.request(
                    f"/api/rotate?token={service.api_token}", port=server.port
                )
            self.assertEqual(status, 504)
            self.assertIn("error: rotation timed out", body.decode("utf-8"))
            self.assertNotIn("X-Ip-Changed", headers)
        finally:
            server.stop()
            service.stop()

    def test_rotate_unchanged_ip_reports_false(self) -> None:
        """A rotation that lands on the same IP must say ``false``, not just exist."""
        from backend.mobile_proxy.network import NetworkInfo

        class StaticChecker:
            def check(self, proxy_port: int) -> NetworkInfo:
                return NetworkInfo(
                    ip="203.0.113.7",
                    isp="Test ISP",
                    city="Test City",
                    region="Test Region",
                    country="Testland",
                    latency_ms=10,
                    checked_at=time.time(),
                )

        service = MobileProxyService(
            AppConfig(
                proxy_port=0,
                control_port=0,
                data_dir=Path(self.temporary.name),
                demo=True,
            ),
            demo=True,
            checker=StaticChecker(),
            echo_logs=False,
            time_scale=0.01,
        )
        server = DashboardServer(service, self.config)
        service.start()
        server.start()
        try:
            # Startup already recorded 203.0.113.7 as the current IP, so the
            # rotation verifies the same address and reports no change.
            status, headers, body = self.request(
                f"/api/rotate?token={service.api_token}&format=json",
                port=server.port,
            )
            payload = json.loads(body)
            self.assertEqual(status, 200)
            self.assertEqual(headers["X-Ip-Changed"], "false")
            self.assertIs(payload["changed"], False)
            self.assertEqual(payload["ip"], "203.0.113.7")
        finally:
            server.stop()
            service.stop()

    def test_rotate_busy_returns_409_without_header(self) -> None:
        """A second rotate while one is in flight must answer 409 and no header."""
        from backend.mobile_proxy.network import NetworkInfo

        class BlockingChecker:
            """Static IP; holds the rotation's verification check until released."""

            def __init__(self) -> None:
                self.hold = threading.Event()
                self.entered = threading.Event()
                self.release = threading.Event()

            def check(self, proxy_port: int) -> NetworkInfo:
                if self.hold.is_set():
                    self.entered.set()
                    self.release.wait(timeout=10)
                return NetworkInfo(
                    ip="203.0.113.9",
                    isp="Test ISP",
                    city="Test City",
                    region="Test Region",
                    country="Testland",
                    latency_ms=10,
                    checked_at=time.time(),
                )

        checker = BlockingChecker()
        service = MobileProxyService(
            AppConfig(
                proxy_port=0,
                control_port=0,
                data_dir=Path(self.temporary.name),
                demo=True,
            ),
            demo=True,
            checker=checker,
            echo_logs=False,
            time_scale=0.01,
        )
        server = DashboardServer(service, self.config)
        service.start()
        server.start()
        first: dict = {}

        def rotate_once() -> None:
            first["status"], first["headers"], first["body"] = self.request(
                f"/api/rotate?token={service.api_token}&format=json",
                port=server.port,
            )

        checker.hold.set()
        worker = threading.Thread(target=rotate_once, daemon=True)
        try:
            worker.start()
            deadline = time.time() + 10
            while time.time() < deadline and not service.rotation["running"]:
                time.sleep(0.01)
            self.assertTrue(service.rotation["running"], "rotation never started")
            self.assertTrue(
                checker.entered.wait(timeout=10),
                "rotation never reached the verification check",
            )

            status, headers, body = self.request(
                f"/api/rotate?token={service.api_token}&format=json",
                port=server.port,
            )
            self.assertEqual(status, 409)
            self.assertNotIn("X-Ip-Changed", headers)
            self.assertEqual(json.loads(body)["error"]["code"], "busy")
        finally:
            checker.release.set()
            worker.join(timeout=10)
            service.wait_for_rotation(timeout=10)
            server.stop()
            service.stop()
        self.assertFalse(worker.is_alive())
        self.assertEqual(first.get("status"), 200)

    def test_token_endpoint_returns_token(self) -> None:
        status, payload = self.json_request("/api/token")
        self.assertEqual(status, 200)
        self.assertEqual(payload["token"], self.service.api_token)
        self.assertTrue(
            payload["rotate_url_with_token"].endswith(
                f"?token={self.service.api_token}"
            )
        )
        self.assertTrue(payload["rotate_url"].endswith("/api/rotate"))

    def test_token_endpoint_rejects_non_loopback(self) -> None:
        from backend.mobile_proxy.server import _is_loopback

        self.assertFalse(_is_loopback(SimpleNamespace(client_address=("10.0.0.5", 1))))

    def test_token_routes_reject_non_loopback(self) -> None:
        """Both token routes must answer 403 and never leak the token."""
        with patch("backend.mobile_proxy.server._is_loopback", return_value=False):
            status, payload = self.json_request("/api/token")
            self.assertEqual(status, 403)
            self.assertNotIn("token", payload)

            status, payload = self.json_request(
                "/api/token/regenerate", method="POST", payload={}
            )
            self.assertEqual(status, 403)
            self.assertNotIn("token", payload)

        # The patch is gone, so the same route answers with a token again.
        status, payload = self.json_request("/api/token")
        self.assertEqual(status, 200)
        self.assertIn("token", payload)

    def test_regenerate_endpoint_refreshes_token(self) -> None:
        old = self.service.api_token
        status, payload = self.json_request(
            "/api/token/regenerate", method="POST", payload={}
        )
        self.assertEqual(status, 200)
        self.assertNotEqual(payload["token"], old)
        self.assertEqual(self.service.api_token, payload["token"])
        status, _, _ = self.request(f"/api/rotate?token={old}")
        self.assertEqual(status, 401)

    def test_api_trigger_recorded_in_history(self) -> None:
        self.settle_rotation()
        token = self.service.api_token
        status, _ = self.json_request(f"/api/rotate?token={token}&format=json")
        self.assertEqual(status, 200)
        _, history = self.json_request("/api/history")
        self.assertEqual(history["items"][0]["trigger"], "api")

    def test_logs_endpoint(self) -> None:
        status, logs = self.json_request("/api/logs?after=0&limit=10")
        self.assertEqual(status, 200)
        self.assertIn("items", logs)
        self.assertIn("last_id", logs)
        self.assertLessEqual(len(logs["items"]), 10)

    def test_legacy_endpoints_are_removed(self) -> None:
        status, _, _ = self.request("/status")
        self.assertEqual(status, 404)
        status, _, _ = self.request("/rotate")
        self.assertEqual(status, 404)

    def test_battery_charge_control_endpoint(self) -> None:
        status, payload = self.json_request(
            "/api/device/battery/charge", method="POST", payload={"enabled": False}
        )
        self.assertEqual(status, 200)
        self.assertTrue(payload["ok"])
        self.assertTrue(payload["battery"]["charging_disabled"])

        status, payload = self.json_request(
            "/api/device/battery/charge", method="POST", payload={"enabled": True}
        )
        self.assertEqual(status, 200)
        self.assertTrue(payload["ok"])
        self.assertFalse(payload["battery"]["charging_disabled"])

    def test_usage_reset_endpoint(self) -> None:
        status, payload = self.json_request("/api/usage/reset", method="POST", payload={})
        self.assertEqual(status, 200)
        self.assertTrue(payload["ok"])
        self.assertIn("data_usage", payload)
        self.assertEqual(payload["data_usage"]["today_total_bytes"], 0)

    def test_devices_list_reports_demo_device_and_lock_state(self) -> None:
        self.service.select_device(None)
        status, payload = self.json_request("/api/devices")
        self.assertEqual(status, 200)
        self.assertEqual(payload["items"][0]["serial"], "DEMO-4G-01")
        self.assertFalse(payload["locked"])

        status, payload = self.json_request(
            "/api/device/select",
            method="POST",
            payload={"serial": "DEMO-4G-01"},
        )
        self.assertEqual(status, 200)
        self.assertTrue(payload["ok"])
        self.assertTrue(payload["locked"])
        self.assertEqual(payload["selected_serial"], "DEMO-4G-01")
        stored = json.loads(
            self.config.settings_path.read_text(encoding="utf-8")
        )
        self.assertEqual(stored["device_serial"], "DEMO-4G-01")
        self.service.select_device(None)

    def test_device_select_null_clears_lock(self) -> None:
        self.json_request(
            "/api/device/select",
            method="POST",
            payload={"serial": "DEMO-4G-01"},
        )
        status, payload = self.json_request(
            "/api/device/select", method="POST", payload={"serial": None}
        )
        self.assertEqual(status, 200)
        self.assertFalse(payload["locked"])
        self.assertEqual(payload["selected_serial"], "")

    def test_device_select_rejects_invalid_payload(self) -> None:
        for invalid in (123, "   ", "bad serial"):
            status, payload = self.json_request(
                "/api/device/select",
                method="POST",
                payload={"serial": invalid},
            )
            self.assertEqual(status, 422, payload)

    def test_device_select_conflict_while_rotation_running(self) -> None:
        self.settle_rotation()
        self.service._rotating = True
        try:
            status, payload = self.json_request(
                "/api/device/select",
                method="POST",
                payload={"serial": "DEMO-4G-01"},
            )
        finally:
            self.service._rotating = False
        self.assertEqual(status, 409, payload)

    def test_settings_patch_cannot_set_device_serial(self) -> None:
        self.service.select_device(None)
        status, _, _ = self.request(
            "/api/settings",
            method="PATCH",
            payload={"device_serial": "emulator-5554"},
        )
        self.assertEqual(status, 200)
        _, devices = self.json_request("/api/devices")
        self.assertFalse(devices["locked"])
        _, settings = self.json_request("/api/settings")
        self.assertNotIn("device_serial", settings["settings"])

    def test_unknown_api_returns_json_error(self) -> None:
        status, payload = self.json_request("/api/nope")
        self.assertEqual(status, 404)
        self.assertEqual(payload["error"]["code"], "not_found")

    def test_print_banner_bilingual(self) -> None:
        import io
        from contextlib import redirect_stdout
        from auto_mobile_proxy import print_banner

        buffer_en = io.StringIO()
        with redirect_stdout(buffer_en):
            print_banner(self.server, self.config, demo=True, lang="en")
        output_en = buffer_en.getvalue()
        self.assertIn("Data dir", output_en)
        self.assertIn("Commands: r = rotate IP", output_en)
        self.assertIn("[DEMO]", output_en)

        buffer_vi = io.StringIO()
        with redirect_stdout(buffer_vi):
            print_banner(self.server, self.config, demo=False, lang="vi")
        output_vi = buffer_vi.getvalue()
        self.assertIn("Dữ liệu", output_vi)
        self.assertIn("Lệnh: r = xoay IP", output_vi)


if __name__ == "__main__":
    unittest.main()
