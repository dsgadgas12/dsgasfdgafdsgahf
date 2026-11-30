"""Helpers for building direct Telegram Main Mini App links."""
from urllib.parse import urlencode

def main_app_url(username: str, payload: str = "") -> str:
    username = username.strip().lstrip("@")
    if not username or not all(c.isascii() and (c.isalnum() or c == "_") for c in username):
        raise ValueError("Invalid bot username")
    return f"https://t.me/{username}?" + (urlencode({"startapp": payload}) if payload else "startapp")

def main_app_available(me, legacy_opt_in: bool = False) -> bool:
    configured = getattr(me, "has_main_web_app", None)
    return bool(getattr(me, "username", None) and (configured is True or (configured is None and legacy_opt_in)))
