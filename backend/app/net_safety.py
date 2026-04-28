"""Shared SSRF guards for endpoints that fetch user-supplied URLs.

Originally lived as private helpers in :mod:`app.routers.compose` for the
``stock_video_url`` validator. Lifted out here so new fetch-the-internet
endpoints (Viral Mode's article fetcher, and anything we add later) can
reuse the same defense without copy-pasting.

The goal is defense-in-depth against the trivial SSRF cases:

    * ``http://localhost/admin``
    * ``http://169.254.169.254/latest/meta-data/`` (cloud metadata)
    * ``http://10.0.0.1/internal-service``
    * any hostname whose DNS resolves to a private/loopback/link-local IP

It is NOT a full DNS-rebinding defense — between ``getaddrinfo`` and the
actual TCP connect a malicious host could return a public IP on the first
lookup and a private IP on the second. Callers that want true hop-by-hop
safety should also disable redirect-following and revalidate on each hop,
the way :func:`app.routers.compose._download_stock_video` does.
"""

from __future__ import annotations

import ipaddress
import socket
from urllib.parse import urlparse

# Cloud metadata IPs that SSRF attackers reliably target. Keeping this
# explicit (rather than relying on ``is_link_local`` which would cover
# 169.254.169.254 anyway) means a future kernel / Python change to the
# private-IP classification can't silently un-block these.
_BLOCKED_METADATA_IPS: frozenset[str] = frozenset(
    {
        # AWS / OpenStack / Fly / Hetzner / DO / Scaleway all share this.
        "169.254.169.254",
        # Alibaba Cloud metadata.
        "100.100.100.200",
    }
)


class UnsafeUrlError(RuntimeError):
    """Raised when a user-supplied URL fails the public-host check.

    Subclasses :class:`RuntimeError` so existing compose.py code that
    already ``except RuntimeError`` continues to work after the refactor.
    """


def assert_public_host(host: str) -> None:
    """Resolve ``host`` and refuse to continue if *any* returned address
    is private, loopback, link-local, multicast, reserved, or a known
    cloud-metadata IP.

    Raises :class:`UnsafeUrlError` on any disqualifying address.
    """
    try:
        infos = socket.getaddrinfo(host, None)
    except OSError as exc:
        raise UnsafeUrlError(f"could not resolve host {host!r}: {exc}") from exc
    if not infos:
        raise UnsafeUrlError(f"no addresses resolved for host {host!r}")
    for info in infos:
        ip_str = info[4][0]
        if ip_str in _BLOCKED_METADATA_IPS:
            raise UnsafeUrlError(
                f"refusing URL: {host} resolves to metadata IP {ip_str}"
            )
        try:
            ip = ipaddress.ip_address(ip_str)
        except ValueError as exc:
            raise UnsafeUrlError(
                f"refusing URL: could not parse address {ip_str!r}"
            ) from exc
        if (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_unspecified
        ):
            raise UnsafeUrlError(
                f"refusing URL: {host} resolves to non-public address {ip_str}"
            )


def validate_public_url(url: str) -> None:
    """Enforce scheme + public-host checks on a user-supplied URL.

    Accepts only ``http`` / ``https`` and delegates address checks to
    :func:`assert_public_host`.
    """
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise UnsafeUrlError(f"refusing URL: unsupported scheme {parsed.scheme!r}")
    host = parsed.hostname
    if not host:
        raise UnsafeUrlError("refusing URL: missing host")
    assert_public_host(host)
