from __future__ import annotations

import ipaddress
import os
from dataclasses import dataclass

LOOPBACK_HOSTNAMES = {"localhost", "127.0.0.1", "::1"}


def is_loopback_host(host: str) -> bool:
    """Return True if host is strictly a loopback address."""
    normalized = host.strip().lower()
    if normalized in LOOPBACK_HOSTNAMES:
        return True
    try:
        return ipaddress.ip_address(normalized).is_loopback
    except ValueError:
        return False


@dataclass(frozen=True)
class WorkerConfig:
    """Runtime configuration for the local inference worker."""

    host: str = "127.0.0.1"
    port: int = 8765
    auth_token: str = ""
    mock_mode: bool = False

    def __post_init__(self) -> None:
        if not is_loopback_host(self.host):
            raise ValueError(
                f"Refusing non-loopback host '{self.host}'; "
                "worker must bind to 127.0.0.1/localhost."
            )
        if not self.auth_token or not self.auth_token.strip():
            raise ValueError("WorkerConfig requires a non-empty auth_token.")
        if self.port < 0 or self.port > 65535:
            raise ValueError(f"Invalid port: {self.port}")

    @classmethod
    def from_env(
        cls,
        *,
        host: str | None = None,
        port: int | None = None,
        auth_token: str | None = None,
        mock_mode: bool | None = None,
    ) -> WorkerConfig:
        resolved_host = host or os.environ.get("TRANQUILITY_WORKER_HOST", "127.0.0.1")
        resolved_port = (
            port if port is not None else int(os.environ.get("TRANQUILITY_WORKER_PORT", "8765"))
        )
        resolved_token = (
            auth_token if auth_token is not None else os.environ.get("TRANQUILITY_WORKER_TOKEN", "")
        )
        resolved_mock = (
            mock_mode
            if mock_mode is not None
            else (
                os.environ.get("TRANQUILITY_MOCK_MODE", "0") == "1"
                or os.environ.get("TRANQUILITY_INFERENCE_MOCK", "0") == "1"
            )
        )
        return cls(
            host=resolved_host,
            port=resolved_port,
            auth_token=resolved_token,
            mock_mode=resolved_mock,
        )
