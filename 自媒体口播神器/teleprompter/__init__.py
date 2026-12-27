"""Mountable teleprompter module for 自媒体口播神器."""

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from fastapi import FastAPI

MOUNT_PATH = "/teleprompter"


def create_app() -> "FastAPI":
    """Return the sub-application that the main FastAPI app mounts once."""

    from .提词器.web_app import app

    return app


__all__ = ["MOUNT_PATH", "create_app"]
