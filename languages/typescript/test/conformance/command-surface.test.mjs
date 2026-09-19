import test from 'node:test';
import assert from 'node:assert/strict';
import { validateDatabaseCommand } from '../../src/kernel/bootstrap/command-carrier.mjs';

// The declared command surface on the Node carrier. A declared command never
// collapses to DATABASE_COMMAND_REJECTED because a carrier did not honor a
// declared option form (`formats: true`, the observation's circuit view) or
// because an option the operation does not offer was passed (that is
// OPTION_NOT_APPLICABLE, the same code the terminal and the entry report).

const operations = {
  operations: {
    observe: {
      object: 'capability', subject: true, input: 'required', inputType: true,
      display: true, observationAltitudes: true, formats: true
    },
    reveal: {
      object: 'capability', subject: true, input: 'optional', scenario: true,
      views: ['circuit', 'meaning'], formats: ['text', 'markdown'],
      readers: { meaning: 'read-capability-meaning', circuit: 'read-retained-publication' }
    },
    list: { object: 'capability', subject: false, input: 'rejected', reader: 'list-capabilities' }
  },
  defaultView: 'meaning',
  defaultFormat: 'text'
};

const envelope = (operation, request) => ({ deliveryType: 'sfx-command-delivery.v1', operation, request });
const refusal = (operation, request) => {
  try {
    validateDatabaseCommand(envelope(operation, request), operations);
    return null;
  } catch (error) {
    return error.message;
  }
};

test('declared boolean formats admits the named observation format', () => {
  const request = validateDatabaseCommand(envelope('observe', {
    object: 'capability', verb: 'observe', subject: 'say-hello-world',
    input: {}, format: 'circuit', observationAltitudes: ['scenario']
  }), operations);
  assert.equal(request.format, 'circuit');
});

test('declared view and format refusals carry their specific codes', () => {
  assert.equal(refusal('reveal', {
    object: 'capability', verb: 'reveal', subject: 'say-hello-world', as: 'meaning', format: 'pdf'
  }), 'CAPABILITY_FORMAT_NOT_OFFERED');
  assert.equal(refusal('reveal', {
    object: 'capability', verb: 'reveal', subject: 'say-hello-world', as: 'nonsense'
  }), 'CAPABILITY_VIEW_NOT_OFFERED');
});

test('a declared option not offered is not applicable, never a collapsed rejection', () => {
  assert.equal(refusal('list', {
    object: 'capability', verb: 'list', format: 'markdown'
  }), 'OPTION_NOT_APPLICABLE');
  assert.equal(refusal('list', {
    object: 'capability', verb: 'list', display: true
  }), 'OPTION_NOT_APPLICABLE');
});
