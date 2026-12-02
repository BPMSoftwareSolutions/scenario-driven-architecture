// The delivery transport's ground: what it reads before any declared read, and
// so before the CLI invocation contract is resolved. Like the boot's one fixed
// ground read, these values cannot be read from the authority they lead to.
// Every kernel proves them equal to the declared contract's `transport` member;
// the in-session admission of a delivery is the contract's own.
export const DELIVERY_TYPE = 'sfx-command-delivery.v1';
export const OBSERVATION_MEMBER = 'observation';
export const ENVELOPE_ID_MEMBER = 'envelopeId';
export const ENVELOPE_ID_PATTERN = '^[A-Za-z0-9._:-]{1,128}$';

// The ground as the contract's transport member names it: the entry every
// kernel offers, so each is held to the declared contract by one suite.
export function transportGround() {
  return { deliveryType: DELIVERY_TYPE, observationMember: OBSERVATION_MEMBER, envelopeIdMember: ENVELOPE_ID_MEMBER,
    envelopeIdPattern: ENVELOPE_ID_PATTERN };
}
