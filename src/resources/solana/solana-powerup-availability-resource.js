'use strict';

/**
 * Public shape of one entry of `GET /powerups/availability`
 * (`capability-availability` contract): `reason` only when disabled,
 * `countryUnknown` only when it is disabled because the caller's country
 * could not be worked out, `provider` only when enabled and the capability
 * routes through one.
 */

module.exports = ({ id, enabled, reason, countryUnknown, provider }) => ({
  id,
  enabled,
  ...(enabled ? {} : { reason }),
  ...(!enabled && countryUnknown ? { countryUnknown: true } : {}),
  ...(enabled && provider ? { provider } : {}),
});
