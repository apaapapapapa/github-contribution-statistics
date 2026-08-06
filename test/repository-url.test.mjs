import assert from 'node:assert/strict';
import test from 'node:test';

import { parseGitHubRepositoryUrl } from '../site/assets/github-api.js';

test('parses a repository root URL', () => {
  assert.deepEqual(parseGitHubRepositoryUrl('https://github.com/openai/openai-node'), {
    owner: 'openai',
    repository: 'openai-node',
    fullName: 'openai/openai-node',
    url: 'https://github.com/openai/openai-node',
  });
});

test('parses a nested repository URL and removes .git', () => {
  assert.deepEqual(parseGitHubRepositoryUrl('https://github.com/openai/openai-node.git/pulls/1'), {
    owner: 'openai',
    repository: 'openai-node',
    fullName: 'openai/openai-node',
    url: 'https://github.com/openai/openai-node',
  });
});

test('accepts owner/repository shorthand', () => {
  assert.equal(parseGitHubRepositoryUrl('openai/openai-node').fullName, 'openai/openai-node');
});

test('rejects non-GitHub hosts', () => {
  assert.throws(() => parseGitHubRepositoryUrl('https://gitlab.com/openai/openai-node'), /github\.com/);
});
