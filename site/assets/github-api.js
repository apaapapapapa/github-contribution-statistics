const API_ROOT = 'https://api.github.com';
const API_VERSION = '2026-03-10';
const DEFAULT_RETRY_DELAYS = [1_000, 2_000, 4_000, 8_000];

export class GitHubApiError extends Error {
  constructor(message, { status, response, rateLimit } = {}) {
    super(message);
    this.name = 'GitHubApiError';
    this.status = status;
    this.response = response;
    this.rateLimit = rateLimit;
  }
}

export function parseGitHubRepositoryUrl(input) {
  const raw = String(input ?? '').trim();
  if (!raw) {
    throw new Error('GitHubリポジトリURLを入力してください。');
  }

  const candidate = /^[\w.-]+\/[\w.-]+(?:\.git)?$/.test(raw)
    ? `https://github.com/${raw}`
    : raw;

  let url;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error('有効なGitHub URLを入力してください。');
  }

  const hostname = url.hostname.toLowerCase();
  if (hostname !== 'github.com' && hostname !== 'www.github.com') {
    throw new Error('github.com のリポジトリURLのみ解析できます。');
  }

  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length < 2) {
    throw new Error('URLからOwnerとRepositoryを判定できません。');
  }

  const owner = decodeURIComponent(segments[0] ?? '');
  const repository = decodeURIComponent(segments[1] ?? '').replace(/\.git$/i, '');
  const validPart = /^[A-Za-z0-9_.-]+$/;

  if (!validPart.test(owner) || !validPart.test(repository)) {
    throw new Error('OwnerまたはRepositoryの形式が正しくありません。');
  }

  return {
    owner,
    repository,
    fullName: `${owner}/${repository}`,
    url: `https://github.com/${owner}/${repository}`,
  };
}

function parseRateLimit(headers) {
  const parseHeaderNumber = (name) => {
    const raw = headers.get(name);
    if (raw == null || raw === '') return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  };
  const limit = parseHeaderNumber('x-ratelimit-limit');
  const remaining = parseHeaderNumber('x-ratelimit-remaining');
  const reset = parseHeaderNumber('x-ratelimit-reset');
  return {
    limit,
    remaining,
    resetAt: reset == null ? null : new Date(reset * 1_000),
  };
}

function parseNextLink(linkHeader) {
  if (!linkHeader) return null;
  for (const section of linkHeader.split(',')) {
    const match = section.match(/<([^>]+)>;\s*rel="([^"]+)"/);
    if (match?.[2] === 'next') return match[1];
  }
  return null;
}

function sleep(milliseconds, signal) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(resolve, milliseconds);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timeout);
        reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      },
      { once: true },
    );
  });
}

export class GitHubApiClient {
  constructor({ token = '', fetchImpl = globalThis.fetch } = {}) {
    if (typeof fetchImpl !== 'function') {
      throw new TypeError('fetch implementation is required.');
    }
    this.token = token.trim();
    this.fetchImpl = fetchImpl;
    this.rateLimit = { limit: null, remaining: null, resetAt: null };
    this.requestCount = 0;
  }

  headers() {
    const headers = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': API_VERSION,
    };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    return headers;
  }

  async request(urlOrPath, { signal } = {}) {
    const url = urlOrPath.startsWith('http') ? urlOrPath : `${API_ROOT}${urlOrPath}`;
    let response;
    try {
      response = await this.fetchImpl(url, {
        headers: this.headers(),
        signal,
      });
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      throw new GitHubApiError('GitHub APIへ接続できませんでした。ネットワーク接続を確認してください。', {
        response: error,
      });
    }
    this.requestCount += 1;
    this.rateLimit = parseRateLimit(response.headers);

    if (!response.ok) {
      let detail = '';
      try {
        const body = await response.json();
        detail = typeof body?.message === 'string' ? body.message : '';
      } catch {
        detail = '';
      }

      let message = detail || `GitHub API returned ${response.status}.`;
      if (response.status === 404) {
        message = '公開リポジトリが見つかりません。URLと公開設定を確認してください。';
      } else if ((response.status === 403 || response.status === 429) && this.rateLimit.remaining === 0) {
        const reset = this.rateLimit.resetAt?.toLocaleString('ja-JP') ?? 'しばらく後';
        message = `GitHub APIの利用上限に達しました。${reset}以降に再実行するか、トークンを入力してください。`;
      }

      throw new GitHubApiError(message, {
        status: response.status,
        response,
        rateLimit: this.rateLimit,
      });
    }

    return response;
  }

  async getJson(path, options) {
    const response = await this.request(path, options);
    if (response.status === 204) return null;
    return response.json();
  }

  async getAll(path, { signal, onPage } = {}) {
    const values = [];
    let nextUrl = `${API_ROOT}${path}`;
    let page = 0;

    while (nextUrl) {
      const response = await this.request(nextUrl, { signal });
      const pageValues = await response.json();
      if (!Array.isArray(pageValues)) {
        throw new GitHubApiError('GitHub APIから想定外のデータ形式が返されました。');
      }
      values.push(...pageValues);
      page += 1;
      onPage?.({ page, count: values.length });
      nextUrl = parseNextLink(response.headers.get('link'));
    }

    return values;
  }

  getRepository(owner, repository, options) {
    return this.getJson(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`, options);
  }

  getPullRequests(owner, repository, options = {}) {
    return this.getAll(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/pulls?state=all&per_page=100&sort=created&direction=asc`,
      options,
    );
  }

  getIssueComments(owner, repository, options = {}) {
    return this.getAll(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/issues/comments?per_page=100&sort=created&direction=asc`,
      options,
    );
  }

  getReviewComments(owner, repository, options = {}) {
    return this.getAll(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/pulls/comments?per_page=100&sort=created&direction=asc`,
      options,
    );
  }

  async getContributorStats(owner, repository, { signal, retryDelays = DEFAULT_RETRY_DELAYS } = {}) {
    const path = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/stats/contributors`;

    for (let attempt = 0; ; attempt += 1) {
      const response = await this.request(path, { signal });
      if (response.status === 200) {
        const values = await response.json();
        return Array.isArray(values) ? values : [];
      }
      if (response.status === 204) return [];
      if (response.status !== 202 || attempt >= retryDelays.length) return null;
      await sleep(retryDelays[attempt], signal);
    }
  }
}

function getLogin(user, fallback) {
  return typeof user?.login === 'string' && user.login ? user.login : fallback;
}

function getOrCreateContributor(map, login, avatarUrl = '') {
  const key = login.toLowerCase();
  let value = map.get(key);
  if (!value) {
    value = {
      login,
      avatarUrl,
      profileUrl: login.startsWith('(') ? '' : `https://github.com/${login}`,
      pullRequests: 0,
      conversationComments: 0,
      reviewComments: 0,
      comments: 0,
      commits: 0,
      additions: 0,
      deletions: 0,
      changedLines: 0,
    };
    map.set(key, value);
  } else if (!value.avatarUrl && avatarUrl) {
    value.avatarUrl = avatarUrl;
  }
  return value;
}

function issueNumberFromUrl(issueUrl) {
  const match = String(issueUrl ?? '').match(/\/issues\/(\d+)$/);
  return match ? Number(match[1]) : null;
}

export function aggregateRepositoryStats({ repository, pullRequests, issueComments, reviewComments, contributors }) {
  const people = new Map();
  const pullRequestNumbers = new Set(pullRequests.map((pullRequest) => Number(pullRequest.number)));

  for (const pullRequest of pullRequests) {
    const login = getLogin(pullRequest.user, '(削除済みPR作成者)');
    const person = getOrCreateContributor(people, login, pullRequest.user?.avatar_url ?? '');
    person.pullRequests += 1;
  }

  let conversationCommentCount = 0;
  for (const comment of issueComments) {
    const issueNumber = issueNumberFromUrl(comment.issue_url);
    if (!pullRequestNumbers.has(issueNumber)) continue;
    const login = getLogin(comment.user, '(削除済みコメント投稿者)');
    const person = getOrCreateContributor(people, login, comment.user?.avatar_url ?? '');
    person.conversationComments += 1;
    person.comments += 1;
    conversationCommentCount += 1;
  }

  for (const comment of reviewComments) {
    const login = getLogin(comment.user, '(削除済みレビュー投稿者)');
    const person = getOrCreateContributor(people, login, comment.user?.avatar_url ?? '');
    person.reviewComments += 1;
    person.comments += 1;
  }

  for (const contributor of contributors ?? []) {
    const login = getLogin(contributor.author, '(GitHub未連携のコミット作成者)');
    const person = getOrCreateContributor(people, login, contributor.author?.avatar_url ?? '');
    const weeks = Array.isArray(contributor.weeks) ? contributor.weeks : [];
    const additions = weeks.reduce((sum, week) => sum + Number(week.a ?? 0), 0);
    const deletions = weeks.reduce((sum, week) => sum + Number(week.d ?? 0), 0);
    person.commits += Number(contributor.total ?? 0);
    person.additions += additions;
    person.deletions += deletions;
    person.changedLines += additions + deletions;
  }

  const rows = [...people.values()];
  const totalCommits = rows.reduce((sum, row) => sum + row.commits, 0);
  const totalAdditions = rows.reduce((sum, row) => sum + row.additions, 0);
  const totalDeletions = rows.reduce((sum, row) => sum + row.deletions, 0);

  return {
    repository: {
      fullName: repository.full_name,
      htmlUrl: repository.html_url,
      description: repository.description ?? '',
      defaultBranch: repository.default_branch,
      stars: Number(repository.stargazers_count ?? 0),
      forks: Number(repository.forks_count ?? 0),
    },
    summary: {
      pullRequests: pullRequests.length,
      openPullRequests: pullRequests.filter((pullRequest) => pullRequest.state === 'open').length,
      mergedPullRequests: pullRequests.filter((pullRequest) => Boolean(pullRequest.merged_at)).length,
      closedUnmergedPullRequests: pullRequests.filter(
        (pullRequest) => pullRequest.state === 'closed' && !pullRequest.merged_at,
      ).length,
      pullRequestAuthors: new Set(
        pullRequests.map((pullRequest) => getLogin(pullRequest.user, '(削除済みPR作成者)').toLowerCase()),
      ).size,
      comments: conversationCommentCount + reviewComments.length,
      conversationComments: conversationCommentCount,
      reviewComments: reviewComments.length,
      commits: totalCommits,
      additions: totalAdditions,
      deletions: totalDeletions,
      changedLines: totalAdditions + totalDeletions,
      contributors: rows.length,
    },
    contributors: rows,
  };
}

export async function analyzeRepository({ owner, repository, token = '', signal, onProgress, fetchImpl } = {}) {
  const client = new GitHubApiClient({ token, fetchImpl });
  const progress = (stage, detail, percent) => onProgress?.({ stage, detail, percent, requestCount: client.requestCount });

  progress('リポジトリを確認中', `${owner}/${repository}`, 5);
  const repositoryInfo = await client.getRepository(owner, repository, { signal });

  progress('Pull Requestを取得中', '全ページを読み込んでいます。', 18);
  const pullRequests = await client.getPullRequests(owner, repository, {
    signal,
    onPage: ({ count }) => progress('Pull Requestを取得中', `${count.toLocaleString('ja-JP')}件取得`, 30),
  });

  progress('会話コメントを取得中', 'IssueコメントからPR分だけを抽出します。', 42);
  const issueComments = await client.getIssueComments(owner, repository, {
    signal,
    onPage: ({ count }) => progress('会話コメントを取得中', `${count.toLocaleString('ja-JP')}件走査`, 52),
  });

  progress('レビューコメントを取得中', '差分上のコメントを読み込んでいます。', 62);
  const reviewComments = await client.getReviewComments(owner, repository, {
    signal,
    onPage: ({ count }) => progress('レビューコメントを取得中', `${count.toLocaleString('ja-JP')}件取得`, 72),
  });

  progress('コミット統計を取得中', 'GitHub側で統計生成中の場合は数秒待機します。', 82);
  const contributors = await client.getContributorStats(owner, repository, { signal });

  progress('集計中', 'ユーザーごとの統計を作成しています。', 94);
  const result = aggregateRepositoryStats({
    repository: repositoryInfo,
    pullRequests,
    issueComments,
    reviewComments,
    contributors: contributors ?? [],
  });

  const warnings = [];
  if (contributors === null) {
    warnings.push('コミット統計の生成が時間内に完了しなかったため、コミット数と変更行数は0として表示しています。少し後に再解析してください。');
  }
  if (result.summary.commits > 0 && result.summary.additions === 0 && result.summary.deletions === 0) {
    warnings.push('このリポジトリは10,000コミット以上の可能性があります。GitHubの仕様により、Contributor statisticsの追加・削除行数が0になる場合があります。');
  }

  progress('完了', `${client.requestCount}回のAPIリクエストを使用しました。`, 100);
  return {
    ...result,
    warnings,
    requestCount: client.requestCount,
    rateLimit: client.rateLimit,
  };
}
