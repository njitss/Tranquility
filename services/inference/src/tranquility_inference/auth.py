from __future__ import annotations

import hmac

from fastapi import Header, HTTPException, Request, WebSocket, status


def _token_matches(provided: str | None, expected: str) -> bool:
    if not provided:
        return False
    return hmac.compare_digest(provided, expected)


def extract_bearer_token(authorization: str | None) -> str | None:
    if not authorization:
        return None
    parts = authorization.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    return parts[1].strip()


async def require_bearer_token(
    request: Request,
    authorization: str | None = Header(default=None),
) -> None:
    expected: str = request.app.state.config.auth_token
    provided = extract_bearer_token(authorization)
    if not _token_matches(provided, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing bearer token",
            headers={"WWW-Authenticate": "Bearer"},
        )


async def verify_websocket_token(websocket: WebSocket) -> bool:
    expected: str = websocket.app.state.config.auth_token
    auth_header = websocket.headers.get("authorization")
    provided = extract_bearer_token(auth_header) or websocket.query_params.get("token")
    if not _token_matches(provided, expected):
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="Unauthorized")
        return False
    return True
