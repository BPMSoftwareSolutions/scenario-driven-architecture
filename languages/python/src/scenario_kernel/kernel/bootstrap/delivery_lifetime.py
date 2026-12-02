"""One delivery's lifetime (declared-read port rule D18).

A provider registers a release by calling the lifetime with it, keyed on the
lifetime's identity if it keeps state of its own, and the kernel runs every
release once when the delivery ends, in reverse order of registration and
whatever the delivery's disposition. A release that fails does not change the
outcome. A release registered after the end runs at once. What a provider sees
is a callable taking a callable, so a host module needs no kernel type.
"""

from __future__ import annotations

import threading
from collections.abc import Callable

# The member of a provider's context that carries the delivery's lifetime.
DELIVERY_LIFETIME_MEMBER = "deliveryLifetime"

Release = Callable[[], object]


class DeliveryLifetime:
    def __init__(self) -> None:
        self._releases: list[Release] = []
        self._ended = False
        self._lock = threading.Lock()

    def __call__(self, release: Release | None) -> None:
        if release is None:
            return
        with self._lock:
            if not self._ended:
                self._releases.append(release)
                return
        _run(release)

    def end(self) -> None:
        """Ends the delivery: every registered release, last first. A second end does nothing."""

        with self._lock:
            if self._ended:
                return
            self._ended = True
            pending, self._releases = self._releases, []
        for release in reversed(pending):
            _run(release)


def _run(release: Release) -> None:
    try:
        release()
    except Exception:  # noqa: BLE001 - a release cannot change the delivery's disposition
        pass


def delivery_lifetime_receipt(
    registered: list[str] | None,
    endings: int,
    registered_after_end: list[str] | None,
    release: Callable[[str], object],
) -> None:
    """One delivery's lifetime at the JSON boundary (D18): a provider registers
    one release per name, calling ``release(name)``; the kernel ends the
    delivery ``endings`` times; a provider then registers the late names. The
    releases' calls are what the delivery did."""

    lifetime = DeliveryLifetime()
    for name in registered or []:
        lifetime(lambda name=name: release(name))
    for _ in range(endings):
        lifetime.end()
    for name in registered_after_end or []:
        lifetime(lambda name=name: release(name))
    return None
