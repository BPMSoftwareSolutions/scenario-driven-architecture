// One delivery's declared observation (delivery-observation.v1; rules S1-S10 of
// kernel/semantic-authority/execution/delivery-observation-sampling.semantic-authority.json).
// It is decided once, at admission: a well-formed envelope member decides, and
// an absent or malformed member leaves the process default (envelope
// validation refuses a malformed one). An unsampled delivery has no sink. An
// explicit sample: true frames the delivery's stream on the channel: one
// opening frame, its records, and one closing frame that counts them.
export const DELIVERY_OBSERVATION_MEMBER = 'observation';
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

// The admission decision. processSink carries the process default's records;
// channel is the observation channel an explicitly sampled delivery writes its
// frames and records to.
export function admitDeliveryObservation(envelope, { processObservation = false, processSink, channel } = {}) {
  const declared = object(envelope) && Object.hasOwn(envelope, DELIVERY_OBSERVATION_MEMBER)
    && wellFormedDeliveryObservation(envelope[DELIVERY_OBSERVATION_MEMBER]);
  const member = declared ? envelope[DELIVERY_OBSERVATION_MEMBER] : undefined;
  const sampled = declared ? member.sample : processObservation === true;
  const framed = declared && member.sample === true;
  const ref = framed ? member.ref : undefined;
  const sink = !sampled ? undefined : framed ? channel : processSink;
  let records = 0;
  let opened = false;
  let closed = false;
  const frame = observationType => ({ observationType, ...(ref === undefined ? {} : { ref }), observedAt: new Date().toISOString() });
  const write = value => {
    try { channel?.(value); }
    catch { /* Observation is not execution authority. */ }
  };
  return Object.freeze({
    sampled,
    framed,
    ref,
    // The delivery's one observation sink, shared by every execution root it
    // produces, nested children included; undefined when it is not sampled.
    observe: sink === undefined ? undefined : value => { sink(value); records += 1; },
    open() {
      if (!framed || opened) return;
      opened = true;
      write(frame(OPENED_FRAME));
    },
    // A delivery abandoned by a fatal exit is never closed.
    close() {
      if (!opened || closed) return;
      closed = true;
      write({ ...frame(CLOSED_FRAME), records });
    }
  });
}
