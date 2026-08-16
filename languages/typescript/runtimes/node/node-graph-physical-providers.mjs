export function createProfileBoundPhysicalProviders(primitives) {
  return Object.freeze(Object.fromEntries(Object.entries(primitives).map(([profileId, primitive]) => [
    profileId,
    async (input, context) => ({
      outcomeValue: await context.invokePhysicalEffect(profileId, input, () => primitive(input)),
      outcomeVariant: "SUCCESS"
    })
  ])));
}
