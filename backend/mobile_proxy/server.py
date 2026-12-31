"""Local HTTP server for the dashboard and JSON API."""

from __future__ import annotations

import hmac
import ipaddress
import json
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

from .config import APP_NAME, APP_VERSION, WEB_DIR, AppConfig
from .i18n import get_message
from .service import BusyError, MobileProxyService, NotConnectedError, ServiceError

STATIC_TYPES = {
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".json": "application/json; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
}

SECURITY_HEADERS = {
    "Content-Security-Policy": (
        "default-src 'self'; "
        "script-src 'self'; "
        "style-src 'self'; "
        "font-src 'self'; "
        "img-src 'self' data:; "
        "connect-src 'self'; "
        "form-action 'self'; "
        "base-uri 'none'; "
        "frame-ancestors 'none'; "
        "object-src 'none'"
    ),
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
}

MAX_BODY_BYTES = 64 * 1024

# GET /api/rotate blocks until the rotation finishes so the caller can rely on
# a single round-trip. The wait is bounded so a hung device never pins a
# dashboard thread past the idle timeout, and the socket timeout is longer than
# the wait so the handler gets to answer instead of the client dropping first.
ROTATE_WAIT_TIMEOUT = 90.0
ROTATE_SOCKET_TIMEOUT = 120.0

# Client-side disconnects are normal traffic, not server faults. socketserver's
# default handle_error prints a full traceback for any exception, which turns a
# browser closing a keep-alive socket into a scary-looking crash dump.
CLIENT_DISCONNECT_ERRORS: tuple[type[BaseException], ...] = (
    ConnectionResetError,  # WinError 10054 - peer reset the socket
    BrokenPipeError,  # peer vanished while the server was writing
    ConnectionAbortedError,  # WinError 10053 - local software aborted the connection
    TimeoutError,  # socket.timeout - peer too slow, or idle socket expired
)


def _is_client_disconnect(exc: BaseException) -> bool:
    """True when the exception means the peer went away, not that the server broke."""
    return isinstance(exc, CLIENT_DISCONNECT_ERRORS)


def _is_loopback(handler: Any) -> bool:
    """True when the request came from this machine.

    Uses ``ipaddress`` rather than a string comparison so a server bound to a
    dual-stack address still recognises an IPv4 client arriving as
    ``::ffff:127.0.0.1``.
    """
    try:
        address = ipaddress.ip_address(handler.client_address[0])
    except (AttributeError, IndexError, TypeError, ValueError):
        return False
    mapped = getattr(address, "ipv4_mapped", None)
    if mapped is not None:
        address = mapped
    return address.is_loopback


class _BadRequest(Exception):
    def __init__(self, message: str, status: int = 400) -> None:
        super().__init__(message)
        self.status = status


class _ThreadingServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def handle_error(self, request: Any, client_address: Any) -> None:
        """Drop client disconnects; keep the traceback for real server faults."""
        exc = sys.exc_info()[1]
        if exc is not None and _is_client_disconnect(exc):
            return
        super().handle_error(request, client_address)


class _DashboardHandler(BaseHTTPRequestHandler):
    # Close idle keep-alive connections so they do not pin a Python thread
    # forever. The dashboard polls every 2.5 s (10 s when the tab is hidden),
    # so 60 s never fires during normal use.
    timeout = 60

    server_version = f"MobileProxy/{APP_VERSION}"
    sys_version = ""
    protocol_version = "HTTP/1.1"
    service: MobileProxyService
    config: AppConfig
    web_dir: Path

    # -- HTTP verbs -----------------------------------------------------
    def do_GET(self) -> None:  # noqa: N802
        try:
            parsed = urlparse(self.path)
            path = unquote(parsed.path)
            if path in ("/", "/device", "/history", "/logs", "/settings"):
                self._serve_index()
            elif path == "/favicon.svg":
                self._serve_file(self.web_dir / "favicon.svg", "image/svg+xml")
            elif path.startswith("/assets/"):
                self._serve_asset(path)
            elif path == "/api/status":
                self._json(200, self.service.status())
            elif path == "/api/logs":
                query = parse_qs(parsed.query)
                after = _query_int(query, "after", 0)
                limit = min(max(_query_int(query, "limit", 300), 1), 500)
                self._json(
                    200, self.service.events.snapshot(after=after, limit=limit)
                )
            elif path == "/api/history":
                self._json(200, self.service.history_payload())
            elif path == "/api/settings":
                self._json(200, self.service.settings_payload())
            elif path == "/api/devices":
                self._json(200, self.service.devices_payload())
            elif path == "/api/rotate":
                self._handle_rotate_get(parse_qs(parsed.query))
            elif path == "/api/token":
                if not _is_loopback(self):
                    self._json_error(
                        403, "forbidden", get_message("api.loopback_only", self._lang())
                    )
                else:
                    token = self.service.api_token
                    base = self.config.dashboard_url
                    self._json(
                        200,
                        {
                            "ok": True,
                            "token": token,
                            "rotate_url": f"{base}/api/rotate",
                            "rotate_url_with_token": (
                                f"{base}/api/rotate?token={token}"
                            ),
                        },
                    )
            elif path == "/api/health":
                self._json(
                    200,
                    {
                        "ok": True,
                        "app": APP_NAME,
                        "version": APP_VERSION,
                        "demo": self.service.demo,
                    },
                )
            elif path.startswith("/api/"):
                self._json_error(
                    404, "not_found", get_message("api.not_found", self._lang())
                )
            else:
                self._not_found()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError):
            # The socket is unusable (or already timed out): close it instead of
            # letting handle() read the next request line from a poisoned stream.
            self.close_connection = True
            return
        except _BadRequest as exc:
            self._json_error(exc.status, "invalid_request", str(exc))
        except (BusyError, NotConnectedError) as exc:
            self._api_error(exc.http_status, exc.code, str(exc))
        except ServiceError as exc:
            self._api_error(exc.http_status, exc.code, str(exc))
        except ValueError as exc:
            self._json_error(422, "validation_error", str(exc))
        except Exception as exc:  # pragma: no cover - defensive
            self._handle_unexpected(exc)

    def do_POST(self) -> None:  # noqa: N802
        try:
            path = unquote(urlparse(self.path).path)
            body = self._read_json_body()
            if path == "/api/rotate":
                # Rotation is a GET so a browser address bar and curl both work
                # on the same URL. Answer 405 instead of silently rotating. The
                # body was already consumed by _read_json_body above, so there
                # is nothing left to drain before answering.
                self._method_not_allowed("GET")
            elif path == "/api/token/regenerate":
                if not _is_loopback(self):
                    self._json_error(
                        403, "forbidden", get_message("api.loopback_only", self._lang())
                    )
                else:
                    self._json(200, {"ok": True, **self.service.regenerate_api_token()})
            elif path == "/api/check":
                status = self.service.refresh_network()
                self._json(200, {"ok": True, "status": status})
            elif path == "/api/settings":
                payload = self.service.update_settings(body)
                self._json(200, {"ok": True, **payload})
            elif path == "/api/history/clear":
                payload = self.service.clear_history()
                self._json(200, {"ok": True, **payload})
            elif path == "/api/logs/clear":
                payload = self.service.clear_logs()
                self._json(200, {"ok": True, **payload})
            elif path == "/api/usage/reset":
                payload = self.service.reset_today_usage()
                self._json(200, {"ok": True, **payload})
            elif path == "/api/device/reconnect":
                payload = self.service.reconnect_device()
                self._json(202, {"ok": True, **payload})
            elif path == "/api/device/select":
                payload = self.service.select_device(body.get("serial"))
                self._json(200, {"ok": True, **payload})
            elif path == "/api/device/battery/charge":
                enabled = body.get("enabled", True)
                payload = self.service.set_device_charging(bool(enabled))
                self._json(200, payload)
            elif path == "/api/proxy/restart":
                payload = self.service.restart_proxy()
                self._json(202, {"ok": True, **payload})
            elif path.startswith("/api/"):
                self._json_error(
                    404, "not_found", get_message("api.not_found", self._lang())
                )
            else:
                self._not_found()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError):
            # The socket is unusable (or already timed out): close it instead of
            # letting handle() read the next request line from a poisoned stream.
            self.close_connection = True
            return
        except _BadRequest as exc:
            self._json_error(exc.status, "invalid_request", str(exc))
        except (BusyError, NotConnectedError) as exc:
            self._json_error(exc.http_status, exc.code, str(exc))
        except ServiceError as exc:
            self._json_error(exc.http_status, exc.code, str(exc))
        except ValueError as exc:
            self._json_error(422, "validation_error", str(exc))
        except Exception as exc:  # pragma: no cover - defensive
            self._handle_unexpected(exc)

    def do_PATCH(self) -> None:  # noqa: N802
        """PATCH is an alias of POST for partial settings updates."""
        try:
            path = unquote(urlparse(self.path).path)
            if path == "/api/settings":
                self.do_POST()
            elif path.startswith("/api/"):
                self._discard_request_body()
                self._json_error(
                    404, "not_found", get_message("api.not_found", self._lang())
                )
            else:
                self._discard_request_body()
                self._not_found()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError):
            # The socket is unusable (or already timed out): close it instead of
            # letting handle() read the next request line from a poisoned stream.
            self.close_connection = True
            return
        except Exception as exc:  # pragma: no cover - defensive
            self._handle_unexpected(exc)

    # -- Static files ---------------------------------------------------
    def _serve_index(self) -> None:
        self._serve_file(
            self.web_dir / "index.html",
            "text/html; charset=utf-8",
            cache="no-store",
        )

    def _serve_asset(self, path: str) -> None:
        relative = path[len("/assets/") :]
        base = (self.web_dir / "assets").resolve()
        try:
            target = (base / relative).resolve()
        except (OSError, ValueError):
            self._not_found()
            return
        if not target.is_relative_to(base) or not target.is_file():
            self._not_found()
            return
        content_type = STATIC_TYPES.get(target.suffix.lower())
        if not content_type:
            self._not_found()
            return
        cache = "public, max-age=86400" if target.suffix == ".woff2" else "no-cache"
        self._serve_file(target, content_type, cache=cache)

    def _serve_file(self, target: Path, content_type: str, *, cache: str = "no-store") -> None:
        try:
            payload = target.read_bytes()
        except OSError:
            self._json_error(500, "asset_missing", "Không tìm thấy tài nguyên giao diện.")
            return
        self._send(200, content_type, payload, cache=cache)

    # -- Request/response helpers --------------------------------------
    def _lang(self) -> str:
        """Active UI language for catalog lookups from a handler thread."""
        return getattr(self.service, "language", "en")

    # -- API authentication ---------------------------------------------
    def _request_token(self) -> str | None:
        """Return the API token offered with this request, or None.

        Three sources in a fixed precedence order: ``Authorization: Bearer`` so
        any standard HTTP client works unmodified, ``X-Api-Token`` because it is
        the easiest header to add from curl or fetch, and finally the ``token``
        query parameter, which is the only option for a plain browser
        navigation. A higher-priority source that is present but unusable falls
        through to the next one instead of failing the request.
        """
        authorization = self.headers.get("Authorization", "")
        parts = authorization.split(None, 1)
        if len(parts) == 2 and parts[0].lower() == "bearer":
            token = parts[1].strip()
            if token:
                return token
        header_token = self.headers.get("X-Api-Token", "").strip()
        if header_token:
            return header_token
        values = parse_qs(urlparse(self.path).query).get("token")
        if values:
            token = values[0].strip()
            if token:
                return token
        return None

    def _token_state(self) -> str:
        """Classify the token on this request as missing, invalid or ok.

        Compares as bytes so a non-ASCII token from a hostile client is simply a
        mismatch rather than a ``TypeError`` from ``hmac.compare_digest``.
        """
        provided = self._request_token()
        if not provided:
            return "missing"
        expected = self.service.api_token
        if not expected:
            return "invalid"
        matched = hmac.compare_digest(
            provided.encode("utf-8"), expected.encode("utf-8")
        )
        return "ok" if matched else "invalid"

    def _read_json_body(self) -> dict[str, Any]:
        raw_length = self.headers.get("Content-Length", "0")
        try:
            length = int(raw_length)
        except ValueError as exc:
            raise _BadRequest("Content-Length không hợp lệ.") from exc
        if length < 0 or length > MAX_BODY_BYTES:
            raise _BadRequest("Nội dung yêu cầu quá lớn.", status=413)
        raw = self.rfile.read(length) if length else b""
        if not raw.strip():
            return {}
        try:
            body = json.loads(raw)
        except ValueError as exc:
            raise _BadRequest("JSON không hợp lệ.") from exc
        if not isinstance(body, dict):
            raise _BadRequest("Nội dung yêu cầu phải là một đối tượng JSON.")
        return body

    def _discard_request_body(self) -> None:
        """Drain an unread body so HTTP/1.1 keep-alive connections stay in sync.

        Used on paths that reject the request without parsing its payload. If the
        body cannot be drained safely, close the connection instead of leaving
        unread bytes that the next request would interpret as a request line.
        """
        if self.headers.get("Transfer-Encoding"):
            self.close_connection = True
            return
        raw_length = self.headers.get("Content-Length", "0")
        try:
            length = int(raw_length)
        except ValueError:
            self.close_connection = True
            return
        if length <= 0:
            return
        if length > MAX_BODY_BYTES:
            self.close_connection = True
            return
        self.rfile.read(length)

    def _json(
        self,
        status: int,
        payload: dict[str, Any],
        *,
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        body = json.dumps(
            payload, ensure_ascii=False, allow_nan=False, separators=(",", ":")
        ).encode("utf-8")
        self._send(
            status,
            "application/json; charset=utf-8",
            body,
            cache="no-store",
            extra_headers=extra_headers,
        )

    def _json_error(
        self,
        status: int,
        code: str,
        message: str,
        *,
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        self._json(
            status,
            {"ok": False, "error": {"code": code, "message": message}},
            extra_headers=extra_headers,
        )

    def _plain(
        self, status: int, text: str, *, extra_headers: dict[str, str] | None = None
    ) -> None:
        """Answer with a one-line text body.

        Used by the GET API so ``curl`` and a browser address bar both show a
        token directly instead of a JSON envelope that has to be parsed by eye.
        """
        body = f"{text}\n".encode("utf-8")
        self._send(
            status,
            "text/plain; charset=utf-8",
            body,
            cache="no-store",
            extra_headers=extra_headers,
        )

    def _send(
        self,
        status: int,
        content_type: str,
        body: bytes,
        *,
        cache: str,
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        for name, value in SECURITY_HEADERS.items():
            self.send_header(name, value)
        if extra_headers:
            for name, value in extra_headers.items():
                self.send_header(name, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    # -- Route helpers --------------------------------------------------
    def _is_rotate_request(self) -> bool:
        """True when the request path is the rotate API route."""
        return unquote(urlparse(self.path).path) == "/api/rotate"

    def _rotate_wants_json(self) -> bool:
        """True when the rotate URL asked for ``format=json``."""
        if not self._is_rotate_request():
            return False
        query = parse_qs(urlparse(self.path).query)
        return (query.get("format", [""])[0] or "").lower() == "json"

    def _api_error(self, status: int, code: str, message: str) -> None:
        """Report a service error in the shape the caller asked for.

        The rotate route answers plain text unless ``format=json``, so an error
        raised inside it must not suddenly become a JSON envelope - a shell
        script reading the IP would otherwise have to parse two formats. Its
        socket timeout was also raised for the long rotation wait, so the
        connection is closed rather than parked with a stale timeout.
        """
        if self._is_rotate_request():
            self.close_connection = True
            if not self._rotate_wants_json():
                self._plain(status, f"error: {message}")
                return
        self._json_error(status, code, message)

    def _method_not_allowed(self, allow: str) -> None:
        """Answer 405 and advertise the method this route actually accepts."""
        self._json(
            405,
            {
                "ok": False,
                "error": {
                    "code": "method_not_allowed",
                    "message": get_message("api.method_not_allowed", self._lang()),
                },
            },
            extra_headers={"Allow": allow},
        )

    def _handle_rotate_get(self, query: dict[str, list[str]]) -> None:
        """Token-gated rotation. Text by default, JSON on demand, 202 when not waiting."""
        # One source of truth for the format: the request path, through the same
        # helper the error shaper uses. ``query`` only carries the flags below.
        want_json = self._rotate_wants_json()

        state = self._token_state()
        if state == "missing":
            self.close_connection = True
            if want_json:
                self._json_error(
                    401,
                    "token_required",
                    get_message("api.token_required", self._lang()),
                    extra_headers={"WWW-Authenticate": "Bearer"},
                )
            else:
                self._plain(
                    401,
                    "error: token required",
                    extra_headers={"WWW-Authenticate": "Bearer"},
                )
            return
        if state == "invalid":
            self.close_connection = True
            if want_json:
                self._json_error(
                    401,
                    "invalid_token",
                    get_message("api.invalid_token", self._lang()),
                    extra_headers={"WWW-Authenticate": "Bearer"},
                )
            else:
                self._plain(
                    401,
                    "error: invalid token",
                    extra_headers={"WWW-Authenticate": "Bearer"},
                )
            return

        wait = query.get("wait", ["1"])[0] != "0"

        # This route blocks up to ROTATE_WAIT_TIMEOUT, so the socket has to
        # outlive the handler-wide idle timeout or the client drops first and
        # never sees the answer.
        self.connection.settimeout(ROTATE_SOCKET_TIMEOUT)

        rotation = self.service.rotate(trigger="api")

        if not wait:
            self.close_connection = True
            self._json(202, {"ok": True, "rotation": rotation})
            return

        if not self.service.wait_for_rotation(ROTATE_WAIT_TIMEOUT):
            self.close_connection = True
            if want_json:
                self._json_error(
                    504,
                    "rotate_timeout",
                    get_message("api.rotate_timeout", self._lang()),
                )
            else:
                self._plain(504, "error: rotation timed out")
            return

        final = dict(self.service.rotation)

        if final.get("status") == "failed":
            self.close_connection = True
            # ``message`` already carries the reason, so it goes in as the detail
            # verbatim. The fallback must not repeat the prefix or the line reads
            # "rotation failed: IP rotation failed." twice over.
            detail = final.get("message") or get_message("common.unknown", self._lang())
            if want_json:
                self._json_error(502, "upstream_error", f"rotation failed: {detail}")
            else:
                self._plain(502, f"error: rotation failed: {detail}")
            return

        ip = final.get("new_ip") or self.service.network.get("ip") or ""
        changed = bool(final.get("changed"))
        headers = {"X-Ip-Changed": "true" if changed else "false"}
        self.close_connection = True
        if want_json:
            self._json(
                200,
                {"ok": True, "ip": ip, "changed": changed, "rotation": final},
                extra_headers=headers,
            )
        else:
            self._plain(200, ip, extra_headers=headers)

    def _not_found(self) -> None:
        body = (
            '<!doctype html><html lang="vi"><meta charset="utf-8">'
            "<title>404</title><body><h1>404</h1>"
            '<p>Không tìm thấy trang.</p>'
            '<p><a href="/">Mở dashboard</a></p></body></html>'
        ).encode("utf-8")
        self._send(404, "text/html; charset=utf-8", body, cache="no-store")

    def _handle_unexpected(self, exc: Exception) -> None:
        try:
            self.service.events.add(
                "error", f"Lỗi máy chủ dashboard: {exc}", source="api"
            )
        except Exception:
            pass
        try:
            self._json_error(500, "internal_error", "Lỗi nội bộ của dashboard.")
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError):
            self.close_connection = True
            pass

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        return


def _query_int(query: dict[str, list[str]], name: str, default: int) -> int:
    try:
        return int(query.get(name, [str(default)])[0])
    except (TypeError, ValueError):
        return default


class DashboardServer:
    def __init__(
        self,
        service: MobileProxyService,
        config: AppConfig,
        *,
        web_dir: Path = WEB_DIR,
    ) -> None:
        self.service = service
        self.config = config
        self.web_dir = web_dir
        handler = type(
            "BoundDashboardHandler",
            (_DashboardHandler,),
            {
                "service": service,
                "config": config,
                "web_dir": web_dir,
            },
        )
        self.httpd = _ThreadingServer(
            (config.control_host, config.control_port), handler
        )
        self._thread: threading.Thread | None = None

    @property
    def port(self) -> int:
        return int(self.httpd.server_address[1])

    @property
    def url(self) -> str:
        host = (
            "127.0.0.1"
            if self.config.control_host in ("0.0.0.0", "::")
            else self.config.control_host
        )
        return f"http://{host}:{self.port}"

    def start(self) -> None:
        if self._thread is not None:
            return
        if self.config.control_host not in ("127.0.0.1", "localhost", "::1"):
            self.service.events.add(
                "warning",
                "Dashboard đang mở ngoài loopback và không có xác thực. "
                "Chỉ dùng trong mạng tin cậy.",
                source="api",
            )
        self._thread = threading.Thread(
            target=self.httpd.serve_forever,
            kwargs={"poll_interval": 0.2},
            name="dashboard-http",
            daemon=True,
        )
        self._thread.start()
        self.service.events.add(
            "success", f"Dashboard: {self.url}", source="api"
        )

    def stop(self) -> None:
        if self._thread is None:
            self.httpd.server_close()
            return
        self.httpd.shutdown()
        self.httpd.server_close()
        self._thread.join(timeout=3)
        self._thread = None
