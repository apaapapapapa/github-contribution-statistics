import assert from 'node:assert/strict';
import test from 'node:test';

import { GitHubApiClient, GitHubApiError } from '../site/assets/github-api.js';

function jsonResponse(body, { status = 200, headers = {} } = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

test('paginates list endpoints and keeps the latest rate limit', async () => {
  const responses = [
    jsonResponse([{ number: 1 }], {
      headers: {
        link: '<https://api.github.com/page/2>; rel="next"',
        'x-ratelimit-limit': '60',
        'x-ratelimit-remaining': '58',
      },
    }),
    jsonResponse([{ number: 2 }], {
      headers: {
        'x-ratelimit-limit': '60',
        'x-ratelimit-remaining': '57',
      },
    }),
  ];
  const client = new GitHubApiClient({ fetchImpl: async () => responses.shift() });
  const values = await client.getAll('/items');
  assert.deepEqual(values, [{ number: 1 }, { number: 2 }]);
  assert.equal(client.requestCount, 2);
  assert.equal(client.rateLimit.remaining, 57);
});

test('retries contributor statistics when GitHub returns 202', async () => {
  const responses = [
    new Response(null, { status: 202 }),
    jsonResponse([{ total: 2, weeks: [] }]),
  ];
  const client = new GitHubApiClient({ fetchImpl: async () => responses.shift() });
  const values = await client.getContributorStats('octo', 'demo', { retryDelays: [0] });
  assert.equal(values[0].total, 2);
  assert.equal(client.requestCount, 2);
});

test('wraps network failures in a readable API error', async () => {
  const client = new GitHubApiClient({
    fetchImpl: async () => {
      throw new TypeError('fetch failed');
    },
  });
  await assert.rejects(client.getRepository('octo', 'demo'), (error) => {
    assert.ok(error instanceof GitHubApiError);
    assert.match(error.message, /ネットワーク/);
    return true;
  });
});
