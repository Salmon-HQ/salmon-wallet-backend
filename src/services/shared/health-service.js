'use strict';

const { healthCheck } = require('../../../packages/health-check');
const { redis } = require('../../infrastructure/data-source');

/**
 * Checks the dependencies the API needs to answer (Redis).
 *
 * @param {import('express').Request} req - Passed through to `healthCheck`.
 * @returns {Promise<{statusCode: number, info: Object}>} 200 when healthy.
 */
const check = (req) => healthCheck(req, { REDIS: redis });

module.exports = { check };
