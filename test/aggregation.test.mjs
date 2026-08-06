import assert from 'node:assert/strict';
import test from 'node:test';

import { aggregateRepositoryStats } from '../site/assets/github-api.js';

test('aggregates pull requests, PR comments, review comments, and contributor stats by user', () => {
  const result = aggregateRepositoryStats({
    repository: {
      full_name: 'octo/demo',
      html_url: 'https://github.com/octo/demo',
      default_branch: 'main',
      stargazers_count: 3,
      forks_count: 1,
      description: 'Demo',
    },
    pullRequests: [
      { number: 1, state: 'closed', merged_at: '2026-01-01', user: { login: 'alice', avatar_url: 'a' } },
      { number: 2, state: 'open', merged_at: null, user: { login: 'bob', avatar_url: 'b' } },
    ],
    issueComments: [
      { issue_url: 'https://api.github.com/repos/octo/demo/issues/1', user: { login: 'bob' } },
      { issue_url: 'https://api.github.com/repos/octo/demo/issues/99', user: { login: 'alice' } },
    ],
    reviewComments: [{ user: { login: 'alice' } }],
    contributors: [
      { author: { login: 'alice' }, total: 3, weeks: [{ a: 20, d: 5, c: 3 }] },
      { author: { login: 'bob' }, total: 2, weeks: [{ a: 8, d: 2, c: 2 }] },
    ],
  });

  assert.equal(result.summary.pullRequests, 2);
  assert.equal(result.summary.pullRequestAuthors, 2);
  assert.equal(result.summary.comments, 2);
  assert.equal(result.summary.commits, 5);
  assert.equal(result.summary.changedLines, 35);
  assert.equal(result.contributors.find((row) => row.login === 'alice').pullRequests, 1);
  assert.equal(result.contributors.find((row) => row.login === 'alice').comments, 1);
  assert.equal(result.contributors.find((row) => row.login === 'bob').conversationComments, 1);
});
