"""CowBot Desktop account session contracts. Secrets never enter responses."""

from enum import Enum

from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator


class SessionState(str, Enum):
    SIGNED_OUT = "signed_out"
    ACTIVE = "active"
    RESTRICTED = "restricted"
    EXPIRED = "expired"
    OFFLINE = "offline"


class RestrictionKind(str, Enum):
    ACCOUNT_DISABLED = "account_disabled"
    ACCOUNT_EXPIRED = "account_expired"
    QUOTA_EXHAUSTED = "quota_exhausted"
    INSUFFICIENT_BALANCE = "insufficient_balance"
    RESTRICTED = "restricted"


class SessionAccount(BaseModel):
    """Essential display fields only. ``uid`` stays opaque."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    uid: str = Field(min_length=1, max_length=256)
    username: str = Field(min_length=1, max_length=256)
    nickname: str | None = Field(default=None, max_length=256)

    @field_validator("uid", "username")
    @classmethod
    def _require_visible_text(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Account field is empty")
        return value


class SessionStatus(BaseModel):
    model_config = ConfigDict(extra="forbid")

    state: SessionState
    account: SessionAccount | None = None
    restriction: RestrictionKind | None = None
    # True only when the opaque session was saved in protected storage.
    persisted: bool = False


class RemoteRevocation(str, Enum):
    CONFIRMED = "confirmed"
    UNCONFIRMED = "unconfirmed"
    NOT_APPLICABLE = "not_applicable"


class LogoutResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    state: SessionState = SessionState.SIGNED_OUT
    remote_revocation: RemoteRevocation
    # False when the protected store could not be cleared; memory authority is
    # cleared regardless.
    local_store_cleared: bool = True


class LoginRequest(BaseModel):
    """Username and password for one remote exchange; never logged or echoed."""

    model_config = ConfigDict(extra="forbid", strict=True, hide_input_in_errors=True)

    username: str = Field(min_length=1, max_length=256)
    password: SecretStr = Field(max_length=1024)

    @field_validator("username")
    @classmethod
    def _clean_username(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Username is required")
        return cleaned

    @field_validator("password")
    @classmethod
    def _require_password(cls, value: SecretStr) -> SecretStr:
        if not value.get_secret_value():
            raise ValueError("Password is required")
        return value
