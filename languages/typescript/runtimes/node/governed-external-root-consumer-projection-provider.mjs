// The consumer projector was deleted with the tooling tree; the projection
// lifecycle is retired (docs/tools-and-capabilities-disposition-2026-09-20.md).
// Nothing projects capability embodiments to disk, so the port refuses
// explicitly instead of importing a projector that no longer exists.
function requestRejection(code, context) {
  const error = new Error(code);
  error.code = code;
  error.context = context;
  return error;
}

export async function invokeGovernedExternalRootConsumerProjection(_configuration, request, _context, _bindingUrl) {
  if (request === null || typeof request !== "object" || Array.isArray(request)) {
    throw requestRejection("CONSUMER_PROJECTION_REQUEST_REQUIRED");
  }
  throw requestRejection("CONSUMER_PROJECTION_LIFECYCLE_NOT_OFFERED");
}
