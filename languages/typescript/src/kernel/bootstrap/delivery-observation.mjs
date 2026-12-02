// One delivery's declared observation (delivery-observation.v1; rules S1-S12 of
// kernel/semantic-authority/execution/delivery-observation-sampling.semantic-authority.json).
// It is decided once, at admission: a well-formed envelope member decides, and
// an absent or malformed member leaves the process default (envelope
// validation refuses a malformed one). An unsampled delivery has no sink. An
// explicit sample: true frames the delivery's stream on the channel: one
// opening frame, its records, and one closing frame that counts the records
// queued and the records the full queue refused.
import { OBSERVATION_MEMBER } from './delivery-transport.mjs';

export const DELIVERY_OBSERVATION_MEMBER = OBSERVATION_MEMBER;
export const OPENED_FRAME = 'observation-stream-opened.v1';
export const CLOSED_FRAME = 'observation-stream-closed.v1';

const STREAM_REFERENCE = /^[A-Za-z0-9._:/-]{1,256}$/;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function wellFormedDeliveryObservation(member) {
  return object(member)
    && Object.keys(member).every(key => key === 'sample' || key === 'ref')
    && typeof member.sample === 'boolean'
    && (!Object.hasOwn(member, 'ref') || typeof member.ref === 'string' && STREAM_REFERENCE.test(member.ref));
}

// The admission decision as its declared members: whether the delivery is
// sampled, whether its own member frames it, and the stream reference its
// frames carry (null when it is not framed). A member that is not well formed
// is no declaration: the process default decides.
export function deliveryObservationDecision(envelope, processObservation = false) {
  const declared = object(envelope) && Object.hasOwn(envelope, DELIVERY_OBSERVATION_MEMBER)
    && wellFormedDeliveryObservation(envelope[DELIVERY_OBSERVATION_MEMBER]);
  const member = declared ? envelope[DELIVERY_OBSERVATION_MEMBER] : undefined;
  const framed = declared && member.sample === true;
  return { sampled: declared ? member.sample : processObservation === true, framed, ref: framed ? member.ref ?? null : null };
}

// The admission decision. processSink records the process default's records;
// channel ({ record, frame }) takes an explicitly sampled delivery's records
// and frames. A record sink returns false when the full queue refused it.
export function admitDeliveryObservation(envelope, { processObservation = false, processSink, channel } = {}) {
  const decision = deliveryObservationDecision(envelope, processObservation);
  const { sampled, framed } = decision;
  const ref = decision.ref ?? undefined;
  const sink = !sampled ? undefined : framed ? channel?.record : processSink;
  let records = 0;
  let dropped = 0;
  let opened = false;
  let closed = false;
  const frame = observationType => ({ observationType, ...(ref === undefined ? {} : { ref }), observedAt: new Date().toISOString() });
  const write = value => {
    try { channel?.frame(value); }
    catch { /* Observation is not execution authority. */ }
  };
  return Object.freeze({
    sampled,
    framed,
    ref,
    // The delivery's one observation sink, shared by every execution root it
    // produces, nested children included; undefined when it is not sampled. It
    // queues the record and returns: it never waits on the channel.
    observe: sink === undefined ? undefined : value => {
      if (sink(value) === false) dropped += 1;
      else records += 1;
    },
    open() {
      if (!framed || opened) return;
      opened = true;
      write(frame(OPENED_FRAME));
    },
    // A delivery abandoned by a fatal exit is never closed.
    close() {
      if (!opened || closed) return;
      closed = true;
      write({ ...frame(CLOSED_FRAME), records, dropped });
    }
  });
}
