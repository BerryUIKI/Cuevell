"""Authenticated local boundary for the CowBot Desktop account session.

The remote session stays in the backend. These routes expose only display-safe
status, one sign-in exchange and a logout result. Validation errors are
sanitized so a submitted password or session never reaches a response body.
"""

from collections.abc import Callable, Coroutine
from typing import Any

import aiosqlite
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute

from app.core.cowbot_session import (
    CowbotInvalidCredentials,
    CowbotInvalidResponse,
    CowbotRateLimited,
    CowbotRestrictedError,
    CowbotSessionError,
    CowbotSessionService,
    CowbotUnavailable,
    cowbot_session_service,
)
from app.schemas.cowbot_billing import Statement
from app.storage.agent_receipts import DesktopStatement, Reconciliation, desktop_statement, reconcile
from app.storage.db import get_default_data_dir
from app.schemas.cowbot_session import LoginRequest, LogoutResult, SessionStatus


def _sanitized_validation_response(error: RequestValidationError) -> JSONResponse:
    """Reject malformed sign-in bodies without echoing their values.

    FastAPI's default 422 payload includes the raw request input, which would
    copy a submitted password or session into the response body. Only the
    location, error type and message are returned.
    """
    detail = [
        {
            "type": item.get("type"),
            "loc": list(item.get("loc", ())),
            "msg": item.get("msg"),
        }
        for item in error.errors()
    ]
    return JSONResponse(status_code=422, content={"detail": detail})


class _SanitizedValidationRoute(APIRoute):
    def get_route_handler(
        self,
    ) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        original = super().get_route_handler()

        async def handler(request: Request) -> Response:
            try:
                return await original(request)
            except RequestValidationError as error:
                return _sanitized_validation_response(error)

        return handler


router = APIRouter(
    prefix="/api/v1/cowbot/account",
    tags=["CowBot account"],
    route_class=_SanitizedValidationRoute,
)


def session_service() -> CowbotSessionService:
    return cowbot_session_service


@router.get("/session", response_model=SessionStatus)
async def account_session_status() -> SessionStatus:
    """Report display fields and state for the current account session.

    Never contacts CowBot when signed out and never returns the remote session,
    quota, balance or spending consent.
    """
    return await session_service().status()


@router.post("/login", response_model=SessionStatus)
async def account_login(request: LoginRequest) -> SessionStatus:
    """Exchange username and password once; keep the remote session backend-side."""
    try:
        return await session_service().login(request.username, request.password)
    except CowbotInvalidCredentials:
        raise HTTPException(
            status_code=401, detail="Invalid username or password"
        ) from None
    except CowbotRestrictedError:
        raise HTTPException(
            status_code=403, detail="CowBot account is restricted"
        ) from None
    except CowbotRateLimited:
        raise HTTPException(
            status_code=429, detail="Too many sign-in attempts. Try again later."
        ) from None
    except CowbotUnavailable:
        raise HTTPException(status_code=503, detail="CowBot is unavailable") from None
    except CowbotInvalidResponse:
        raise HTTPException(
            status_code=502, detail="Unexpected response from CowBot"
        ) from None
    except CowbotSessionError:
        raise HTTPException(
            status_code=503, detail="CowBot account service is unavailable"
        ) from None


@router.post("/logout", response_model=LogoutResult)
async def account_logout() -> LogoutResult:
    """Clear local authority first, then report whether remote revocation confirmed."""
    return await session_service().logout()


@router.get("/statement")
async def account_statement(response: Response) -> DesktopStatement:
    statement = await _read_statement(response)
    try:
        return await desktop_statement(get_default_data_dir() / "agent-budget.db", statement)
    except (OSError, aiosqlite.Error):
        raise HTTPException(503, "Local receipt journal unavailable") from None


async def _read_statement(response: Response) -> Statement:
    response.headers["Cache-Control"] = "no-store"
    try:
        return await session_service().statement()
    except CowbotInvalidCredentials:
        raise HTTPException(401, "Sign in to review usage") from None
    except CowbotSessionError:
        raise HTTPException(503, "Account statement unavailable") from None


@router.post("/reconcile")
async def reconcile_usage(response: Response) -> Reconciliation:
    """Only a fresh, backend-authenticated account statement can settle local holds."""
    statement = await _read_statement(response)
    try:
        return await reconcile(get_default_data_dir() / "agent-budget.db", statement)
    except (OSError, aiosqlite.Error):
        raise HTTPException(503, "Local receipt journal unavailable") from None
