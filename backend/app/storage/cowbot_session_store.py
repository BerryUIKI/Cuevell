"""Protected persistence for the CowBot Desktop account session.

The opaque remote session never leaves the backend. On Windows the payload is
encrypted with DPAPI; elsewhere it is restricted to owner-only permissions and
refuses to save when that cannot be guaranteed. Callers treat any failure as
"protected storage unavailable" and may keep the session in memory only.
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
    session: SecretStr = Field(min_length=1)
    expires_at_ms: int = Field(gt=0)
    account: SessionAccount


class CowbotSessionStore:
    def __init__(self, data_dir: Path | None = None) -> None:
        self.data_dir = data_dir or get_default_data_dir()
        self.path = self.data_dir / SESSION_FILENAME

    def load(self) -> StoredCowbotSession | None:
        if not self.path.is_file():
            return None
        try:
            content = self.path.read_text(encoding="utf-8")
            data = json.loads(content)
            if isinstance(data, dict) and data.get("encrypted") is True:
                if data.get("format") != "dpapi" or not isinstance(data.get("data"), str):
                    raise ValueError("Unsupported protected session envelope")
                raw = base64.b64decode(data["data"], validate=True)
                payload = _StoredPayload.model_validate_json(
                    _unprotect_dpapi(raw).decode("utf-8")
                )
            else:
                if _is_windows():
                    raise ValueError("Refusing an unprotected session on Windows")
                payload = _StoredPayload.model_validate_json(content)
            if not payload.session.get_secret_value().strip():
                raise ValueError("Stored session is empty")
            return StoredCowbotSession(
                session=payload.session,
                expires_at_ms=payload.expires_at_ms,
                account=payload.account,
            )
        except Exception as error:
            logger.warning(
                "CowBot session store is unavailable: %s", type(error).__name__
            )
            raise SessionStoreError("CowBot session storage is unavailable") from None

    def save(self, record: StoredCowbotSession) -> None:
        token = record.session.get_secret_value()
        if not token.strip():
            raise SessionStoreError("CowBot session is empty")
        raw_text = json.dumps(
            {
                "version": 1,
                "session": token,
                "expires_at_ms": record.expires_at_ms,
                "account": record.account.model_dump(mode="json"),
            }
        )
        staging: str | None = None
        try:
            self.data_dir.mkdir(parents=True, exist_ok=True)
            descriptor, staging = tempfile.mkstemp(
                prefix=".cowbot-session-", suffix=".tmp", dir=self.data_dir
            )
            with os.fdopen(descriptor, "w", encoding="utf-8") as stream:
                if _is_windows():
                    blob = _protect_dpapi(raw_text.encode("utf-8"))
                    envelope = {
                        "encrypted": True,
                        "format": "dpapi",
                        "data": base64.b64encode(blob).decode("ascii"),
                    }
                    stream.write(json.dumps(envelope))
                else:
                    stream.write(raw_text)
                stream.flush()
                os.fsync(stream.fileno())
            if not _is_windows():
                os.chmod(staging, 0o600)
                if (os.stat(staging).st_mode & 0o077) != 0:
                    raise OSError("Session file permissions could not be restricted")
            os.replace(staging, self.path)
            staging = None
        except Exception as error:
            logger.warning(
                "CowBot session could not be stored: %s", type(error).__name__
            )
            raise SessionStoreError("CowBot session storage is unavailable") from None
        finally:
            if staging is not None:
                Path(staging).unlink(missing_ok=True)

    def clear(self) -> None:
        try:
            self.path.unlink(missing_ok=True)
        except OSError as error:
            logger.warning(
                "CowBot session could not be removed: %s", type(error).__name__
            )
            raise SessionStoreError("CowBot session storage is unavailable") from None
