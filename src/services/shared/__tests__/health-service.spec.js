'use strict';

jest.mock('../../../../packages/health-check', () => ({ healthCheck: jest.fn() }));
jest.mock('../../../infrastructure/data-source', () => ({ redis: { name: 'redis' } }));

const { healthCheck } = require('../../../../packages/health-check');
const { redis } = require('../../../infrastructure/data-source');
const { check } = require('../health-service');

describe('health-service.check', () => {
  it('checks Redis and returns what the health check answers', async () => {
    const answer = { statusCode: 503, info: { REDIS: 'down' } };
    healthCheck.mockResolvedValue(answer);
    const req = {};

    await expect(check(req)).resolves.toBe(answer);
    expect(healthCheck).toHaveBeenCalledWith(req, { REDIS: redis });
  });
});
