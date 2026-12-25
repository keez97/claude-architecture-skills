"""Shared Redis connection, used by the Celery tasks for locks and sent markers."""

import redis

from app.core.config import settings

redis_client = redis.Redis.from_url(
    settings.redis_url,
    decode_responses=True,
    socket_timeout=5,
    socket_connect_timeout=5,
    health_check_interval=30,
)


def ping() -> bool:
    try:
        return bool(redis_client.ping())
    except redis.RedisError:
        return False
