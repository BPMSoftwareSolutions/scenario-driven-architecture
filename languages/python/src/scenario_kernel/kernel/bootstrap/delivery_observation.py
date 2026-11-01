"""One delivery's declared observation (delivery-observation.v1).

Rules S1-S10 of
kernel/semantic-authority/execution/delivery-observation-sampling.semantic-authority.json.
It is decided once, at admission: a well-formed envelope member decides, and an
absent or malformed member leaves the process default (envelope validation
refuses a malformed one). An unsampled delivery has no sink. An explicit
``sample: true`` frames the delivery's stream on the channel: one opening
frame, its records, and one closing frame that counts them.
"""

from __future__ import annotations

import re
import threading
from typing import Any, Callable, Mapping

from .observation import observation_timestamp

DELIVERY_OBSERVATION_MEMBER = "observation"
OPENED_FRAME = "observation-stream-opened.v1"
CLOSED_FRAME = "observation-stream-closed.v1"

_STREAM_REFERENCE = re.compile(r"[A-Za-z0-9._:/-]{1,256}")

Sink = Callable[[Mapping[str, Any]], None]


def well_formed_delivery_observation(member: object) -> bool:
    return (
        isinstance(member, Mapping)
        and all(key in ("sample", "ref") for key in member)
        and isinstance(member.get("sample"), bool)
        and (
            "ref" not in member
            or isinstance(member["ref"], str) and _STREAM_REFERENCE.fullmatch(member["ref"]) is not None
        )
    )


class DeliveryObservation:
    """The admission decision and the delivery's framed, counted sink."""

    def __init__(
        self, *, sampled: bool, framed: bool, ref: str | None, sink: Sink | None, channel: Sink | None
    ) -> None:
        self.sampled = sampled
        self.framed = framed
        self.ref = ref
        self._channel = channel
        self._records = 0
        self._lock = threading.Lock()
        self._opened = False
        self._closed = False
        # The delivery's one observation sink, shared by every execution root it
        # produces, nested children included; None when it is not sampled.
        self.observe: Sink | None = None
        if sink is not None:
            def observe(value: Mapping[str, Any]) -> None:
                sink(value)
                with self._lock:
                    self._records += 1

            self.observe = observe

    @classmethod
    def admit(
        cls,
        envelope: Mapping[str, Any],
        *,
        process_observation: bool = False,
        process_sink: Sink | None = None,
        channel: Sink | None = None,
    ) -> "DeliveryObservation":
        """``process_sink`` carries the process default's records; ``channel`` is
        the observation channel an explicitly sampled delivery writes its frames
        and records to."""

        declared = (
            isinstance(envelope, Mapping)
            and DELIVERY_OBSERVATION_MEMBER in envelope
            and well_formed_delivery_observation(envelope[DELIVERY_OBSERVATION_MEMBER])
        )
        member = envelope[DELIVERY_OBSERVATION_MEMBER] if declared else {}
        sampled = member["sample"] if declared else process_observation is True
        framed = declared and member["sample"] is True
        ref = member.get("ref") if framed else None
        sink = None if not sampled else channel if framed else process_sink
        return cls(sampled=sampled, framed=framed, ref=ref, sink=sink, channel=channel)

    def open(self) -> None:
        """Writes the opening frame of an explicitly sampled delivery."""

        if not self.framed or self._opened:
            return
        self._opened = True
        self._write(self._frame(OPENED_FRAME))

    def close(self) -> None:
        """Writes the closing frame with the count of records written since the
        opening one. A delivery abandoned by a fatal exit is never closed."""

        if not self._opened or self._closed:
            return
        self._closed = True
        with self._lock:
            records = self._records
        self._write({**self._frame(CLOSED_FRAME), "records": records})

    def _frame(self, observation_type: str) -> dict[str, Any]:
        frame: dict[str, Any] = {"observationType": observation_type}
        if self.ref is not None:
            frame["ref"] = self.ref
        frame["observedAt"] = observation_timestamp()
        return frame

    def _write(self, frame: Mapping[str, Any]) -> None:
        if self._channel is None:
            return
        try:
            self._channel(frame)
        except Exception:  # noqa: BLE001 - observation is not execution authority
            pass
