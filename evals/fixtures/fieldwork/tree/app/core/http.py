"""Small request helpers shared by routers."""

from fastapi import Request


async def raw_body(request: Request) -> bytes:
    """The request body exactly as sent, for signature checks and file uploads."""
    return await request.body()


def client_ip(request: Request) -> str | None:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else None
