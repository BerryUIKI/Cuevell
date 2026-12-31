"""Protected persistence for the CowBot Desktop account session.

The opaque remote session never leaves the backend. On Windows the payload is
encrypted with DPAPI. On other platforms no plaintext session is ever written:
the store reports protected storage as unavailable and the caller keeps the
session in memory only.

Logout always records a durable revocation marker before touching the session
file, so a failed deletion cannot restore a logged-out session after restart.
"""

import base64
import json
import logging
import os
import tempfile
from dataclasses import dataclass
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field, SecretStr

from app.runtime.credentials import _is_windows, _protect_dpapi, _unprotect_dpapi
from app.schemas.cowbot_session import SessionAccount
from app.storage.db import get_default_data_dir

logger = logging.getLogger(__name__)

SESSION_FILENAME = "cowbot-session.json"
REVOCATION_FILENAME = "cowbot-session.revoked"


class SessionStoreError(RuntimeError):
    """Protected storage is unavailable; the caller may fall back to memory."""


@dataclass(frozen=True)
class StoredCowbotSession:
    session: SecretStr
    expires_at_ms: int
    account: SessionAccount


class _StoredPayload(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, hide_input_in_errors=True)

    version: int = Field(ge=1, le=1)
    state: str = Field(default="active", max_length=32)
    session: SecretStr | None = None
    expires_at_ms: int | None = None
    account: SessionAccount | None = None


class CowbotSessionStore:
    def __init__(self, data_dir: Path | None = None) -> None:
        self.data_dir = data_dir or get_default_data_dir()
        self.path = self.data_dir / SESSION_FILENAME
        self.revocation_path = self.data_dir / REVOCATION_FILENAME

    def _decode_envelope(self, content: str) -> _StoredPayload:
        if not _is_windows():
            raise ValueError("Protected session storage is unavailable on this platform")
        data = json.loads(content)
        if (
            not isinstance(data, dict)
            or data.get("encrypted") is not True
            or data.get("format") != "dpapi"
            or not isinstance(data.get("data"), str)
        ):
            raise ValueError("Refusing an unprotected session envelope")
        raw = base64.b64decode(data["data"], validate=True)
        payload = _StoredPayload.model_validate_json(
            _unprotect_dpapi(raw).decode("utf-8")
        )
        if payload.version != 1:
            raise ValueError("Unsupported stored session version")
        return payload

    def _write_atomic(self, path: Path, text: str) -> None:
        staging: str | None = None
        try:
            self.data_dir.mkdir(parents=True, exist_ok=True)
            descriptor, staging = tempfile.mkstemp(
                prefix=".cowbot-session-", suffix=".tmp", dir=self.data_dir
            )
            with os.fdopen(descriptor, "w", encoding="utf-8") as stream:
                stream.write(text)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(staging, path)
            staging = None
        finally:
            if staging is not None:
                Path(staging).unlink(missing_ok=True)

    def _encode_session(self, raw_text: str) -> str:
        if not _is_windows():
            raise SessionStoreError("Protected OS credential storage is unavailable")
        blob = _protect_dpapi(raw_text.encode("utf-8"))
        return json.dumps(
            {
                "encrypted": True,
                "format": "dpapi",
                "data": base64.b64encode(blob).decode("ascii"),
            }
        )

    def _revocation_marker(self) -> bool:
        try:
            self._write_atomic(
                self.revocation_path,
                json.dumps({"version": 1, "revoked": True}),
            )
            return True
        except Exception as error:
            logger.warning(
                "CowBot session revocation marker could not be written: %s",
                type(error).__name__,
            )
            return False

    def load(self) -> StoredCowbotSession | None:
        if self.revocation_path.exists():
            # A prior logout could not remove the session file. Never restore it.
            try:
                self.path.unlink(missing_ok=True)
            except OSError as error:
                logger.warning(
                    "CowBot session file could not be removed after logout: %s",
                    type(error).__name__,
                )
            else:
                # The stored token is gone; the marker has served its purpose.
                try:
                    self.revocation_path.unlink(missing_ok=True)
                except OSError:
                    pass
            return None
        if not self.path.is_file():
            return None
        content = self.path.read_text(encoding="utf-8")
        if not _is_windows():
            raise SessionStoreError("Protected OS credential storage is unavailable")
        try:
            payload = self._decode_envelope(content)
            if payload.state == "revoked":
                try:
                    self.path.unlink(missing_ok=True)
                except OSError:
                    pass
                return None
            if payload.state != "active":
                raise ValueError("Unknown stored session state")
            if (
                payload.session is None
                or payload.expires_at_ms is None
                or payload.account is None
                or not payload.session.get_secret_value().strip()
            ):
                raise ValueError("Stored session is incomplete")
            return StoredCowbotSession(
                session=payload.session,
                expires_at_ms=payload.expires_at_ms,
                account=payload.account,
            )
        except SessionStoreError:
            raise
        except Exception as error:
            logger.warning(
                "CowBot session store is unavailable: %s", type(error).__name__
            )
            raise SessionStoreError("CowBot session storage is unavailable") from None

    def save(self, record: StoredCowbotSession) -> None:
        token = record.session.get_secret_value()
        if not token.strip():
            raise SessionStoreError("CowBot session is empty")
        if not _is_windows():
            raise SessionStoreError("Protected OS credential storage is unavailable")
        raw_text = json.dumps(
            {
                "version": 1,
                "state": "active",
                "session": token,
                "expires_at_ms": record.expires_at_ms,
                "account": record.account.model_dump(mode="json"),
            }
        )
        try:
            envelope = self._encode_session(raw_text)
            self._write_atomic(self.path, envelope)
            # Only clear a previous logout marker after the new session exists.
            self.revocation_path.unlink(missing_ok=True)
        except SessionStoreError:
            raise
        except Exception as error:
            logger.warning(
                "CowBot session could not be stored: %s", type(error).__name__
            )
            raise SessionStoreError("CowBot session storage is unavailable") from None

    def clear(self) -> None:
        """Record revocation durably; a failed unlink must not restore on restart."""
        marker_written = self._revocation_marker()
        try:
            self.path.unlink(missing_ok=True)
        except OSError as error:
            logger.warning(
                "CowBot session file could not be removed: %s", type(error).__name__
            )
        else:
            if marker_written:
                try:
                    self.revocation_path.unlink(missing_ok=True)
                except OSError:
                    pass
            return
        if marker_written:
            return
        # Last defense: replace the active payload with a revoked tombstone.
        try:
            if _is_windows():
                tombstone = self._encode_session(
                    json.dumps({"version": 1, "state": "revoked"})
                )
                self._write_atomic(self.path, tombstone)
                return
        except Exception as error:
            logger.warning(
                "CowBot session tombstone could not be written: %s",
                type(error).__name__,
            )
        raise SessionStoreError("CowBot session storage is unavailable")
