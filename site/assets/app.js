import {
  GitHubApiError,
  analyzeRepository,
  parseGitHubRepositoryUrl,
} from './github-api.js';

const elements = {
  form: document.querySelector('#analyze-form'),
  repositoryUrl: document.querySelector('#repository-url'),
  token: document.querySelector('#github-token'),
  analyzeButton: document.querySelector('#analyze-button'),
  status: document.querySelector('#status'),
  statusSpinner: document.querySelector('#status-spinner'),
  statusTitle: document.querySelector('#status-title'),
  statusDetail: document.querySelector('#status-detail'),
  progressBar: document.querySelector('#progress-bar'),
  errorPanel: document.querySelector('#error-panel'),
  errorMessage: document.querySelector('#error-message'),
  results: document.querySelector('#results'),
  repositoryCaption: document.querySelector('#repository-caption'),
  summaryGrid: document.querySelector('#summary-grid'),
  warnings: document.querySelector('#warnings'),
  rateLimit: document.querySelector('#rate-limit'),
  tableHeader: document.querySelector('#table-header'),
  contributorBody: document.querySelector('#contributor-body'),
  userFilter: document.querySelector('#user-filter'),
  emptyFilter: document.querySelector('#empty-filter'),
  downloadCsv: document.querySelector('#download-csv'),
};

const columns = [
  { key: 'login', label: 'ユーザー', type: 'text' },
  { key: 'pullRequests', label: 'PR提出', type: 'number' },
  { key: 'comments', label: 'コメント', type: 'number' },
  { key: 'conversationComments', label: '会話', type: 'number' },
  { key: 'reviewComments', label: 'レビュー', type: 'number' },
  { key: 'commits', label: 'コミット', type: 'number' },
  { key: 'changedLines', label: '変更ステップ', type: 'number' },
  { key: 'additions', label: '追加行', type: 'number' },
  { key: 'deletions', label: '削除行', type: 'number' },
];

const state = {
  result: null,
  sortKey: 'pullRequests',
  sortDirection: 'desc',
  filter: '',
};

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('ja-JP');
}

function setStatus({ stage, detail, percent }) {
  elements.status.hidden = false;
  elements.statusSpinner.hidden = percent >= 100;
  elements.statusTitle.textContent = stage;
  elements.statusDetail.textContent = detail;
  elements.progressBar.style.width = `${Math.max(0, Math.min(100, percent))}%`;
}

function showError(error) {
  elements.errorPanel.hidden = false;
  elements.errorMessage.textContent = error instanceof Error ? error.message : String(error);
}

function hideError() {
  elements.errorPanel.hidden = true;
  elements.errorMessage.textContent = '';
}

function summaryCard(label, value, note) {
  const article = document.createElement('article');
  article.className = 'summary-card';
  const labelElement = document.createElement('p');
  labelElement.className = 'summary-label';
  labelElement.textContent = label;
  const valueElement = document.createElement('strong');
  valueElement.className = 'summary-value';
  valueElement.textContent = formatNumber(value);
  const noteElement = document.createElement('p');
  noteElement.className = 'summary-note';
  noteElement.textContent = note;
  article.append(labelElement, valueElement, noteElement);
  return article;
}

function renderSummary(result) {
  const { summary } = result;
  const cards = [
    ['Pull Request', summary.pullRequests, `提出者 ${formatNumber(summary.pullRequestAuthors)}人`],
    ['コメント', summary.comments, `会話 ${formatNumber(summary.conversationComments)} / レビュー ${formatNumber(summary.reviewComments)}`],
    ['コミット', summary.commits, `GitHub Contributor statistics`],
    ['変更ステップ', summary.changedLines, `+${formatNumber(summary.additions)} / -${formatNumber(summary.deletions)}`],
    ['Open PR', summary.openPullRequests, `Merged ${formatNumber(summary.mergedPullRequests)}`],
    ['集計ユーザー', summary.contributors, `PR・コメント・コミットのいずれか`],
  ];
  elements.summaryGrid.replaceChildren(...cards.map(([label, value, note]) => summaryCard(label, value, note)));
}

function compareRows(left, right, key, direction) {
  const multiplier = direction === 'asc' ? 1 : -1;
  if (key === 'login') {
    return left.login.localeCompare(right.login, 'ja', { sensitivity: 'base' }) * multiplier;
  }
  const difference = Number(left[key] ?? 0) - Number(right[key] ?? 0);
  if (difference !== 0) return difference * multiplier;
  return left.login.localeCompare(right.login, 'ja', { sensitivity: 'base' });
}

function renderTableHeader() {
  const cells = columns.map((column) => {
    const cell = document.createElement('th');
    cell.scope = 'col';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sort-button';
    const active = state.sortKey === column.key;
    button.textContent = `${column.label}${active ? (state.sortDirection === 'asc' ? ' ↑' : ' ↓') : ''}`;
    button.setAttribute('aria-sort', active ? (state.sortDirection === 'asc' ? 'ascending' : 'descending') : 'none');
    button.addEventListener('click', () => {
      if (state.sortKey === column.key) {
        state.sortDirection = state.sortDirection === 'asc' ? 'desc' : 'asc';
      } else {
        state.sortKey = column.key;
        state.sortDirection = column.type === 'text' ? 'asc' : 'desc';
      }
      renderTable();
    });
    cell.append(button);
    return cell;
  });
  elements.tableHeader.replaceChildren(...cells);
}

function userCell(row) {
  const cell = document.createElement('td');
  const wrapper = document.createElement('div');
  wrapper.className = 'user-cell';

  if (row.avatarUrl) {
    const image = document.createElement('img');
    image.src = row.avatarUrl;
    image.alt = '';
    image.loading = 'lazy';
    wrapper.append(image);
  } else {
    const fallback = document.createElement('span');
    fallback.className = 'avatar-fallback';
    fallback.textContent = row.login.slice(0, 1).toUpperCase();
    wrapper.append(fallback);
  }

  const label = row.profileUrl ? document.createElement('a') : document.createElement('span');
  label.textContent = row.login;
  if (row.profileUrl) {
    label.href = row.profileUrl;
    label.target = '_blank';
    label.rel = 'noreferrer';
  }
  wrapper.append(label);
  cell.append(wrapper);
  return cell;
}

function renderTable() {
  renderTableHeader();
  if (!state.result) return;

  const filter = state.filter.trim().toLowerCase();
  const rows = state.result.contributors
    .filter((row) => !filter || row.login.toLowerCase().includes(filter))
    .sort((left, right) => compareRows(left, right, state.sortKey, state.sortDirection));

  const rowElements = rows.map((row) => {
    const tr = document.createElement('tr');
    tr.append(userCell(row));
    for (const column of columns.slice(1)) {
      const td = document.createElement('td');
      td.className = 'number-cell';
      td.textContent = formatNumber(row[column.key]);
      tr.append(td);
    }
    return tr;
  });
  elements.contributorBody.replaceChildren(...rowElements);
  elements.emptyFilter.hidden = rows.length > 0;
}

function renderWarnings(warnings) {
  if (!warnings.length) {
    elements.warnings.hidden = true;
    elements.warnings.replaceChildren();
    return;
  }
  const list = document.createElement('ul');
  for (const warning of warnings) {
    const item = document.createElement('li');
    item.textContent = warning;
    list.append(item);
  }
  elements.warnings.replaceChildren(list);
  elements.warnings.hidden = false;
}

function renderRateLimit(result) {
  const remaining = result.rateLimit?.remaining;
  const limit = result.rateLimit?.limit;
  if (remaining == null || limit == null) {
    elements.rateLimit.textContent = `APIリクエスト ${result.requestCount}回`;
    return;
  }
  elements.rateLimit.textContent = `API残量 ${formatNumber(remaining)} / ${formatNumber(limit)}`;
}

function renderResult(result) {
  state.result = result;
  state.filter = '';
  elements.userFilter.value = '';
  elements.repositoryCaption.replaceChildren();

  const link = document.createElement('a');
  link.href = result.repository.htmlUrl;
  link.target = '_blank';
  link.rel = 'noreferrer';
  link.textContent = result.repository.fullName;
  elements.repositoryCaption.append(link);
  if (result.repository.description) {
    elements.repositoryCaption.append(` — ${result.repository.description}`);
  }

  renderSummary(result);
  renderWarnings(result.warnings);
  renderRateLimit(result);
  renderTable();
  elements.results.hidden = false;
  elements.results.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function csvEscape(value) {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function downloadCsv() {
  if (!state.result) return;
  const header = columns.map((column) => column.label);
  const rows = state.result.contributors
    .slice()
    .sort((left, right) => compareRows(left, right, state.sortKey, state.sortDirection))
    .map((row) => columns.map((column) => row[column.key]));
  const csv = [header, ...rows].map((row) => row.map(csvEscape).join(',')).join('\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${state.result.repository.fullName.replace('/', '-')}-stats.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}

elements.form.addEventListener('submit', async (event) => {
  event.preventDefault();
  hideError();
  elements.results.hidden = true;

  let parsed;
  try {
    parsed = parseGitHubRepositoryUrl(elements.repositoryUrl.value);
  } catch (error) {
    showError(error);
    elements.repositoryUrl.focus();
    return;
  }

  const controller = new AbortController();
  elements.analyzeButton.disabled = true;
  elements.analyzeButton.textContent = '解析中…';
  elements.repositoryUrl.disabled = true;
  elements.token.disabled = true;
  setStatus({ stage: '解析を開始します', detail: parsed.fullName, percent: 1 });

  try {
    const result = await analyzeRepository({
      owner: parsed.owner,
      repository: parsed.repository,
      token: elements.token.value,
      signal: controller.signal,
      onProgress: setStatus,
    });
    renderResult(result);
  } catch (error) {
    if (error instanceof GitHubApiError || error instanceof Error) {
      showError(error);
    } else {
      showError(new Error('予期しないエラーが発生しました。'));
    }
  } finally {
    elements.analyzeButton.disabled = false;
    elements.analyzeButton.textContent = '解析する';
    elements.repositoryUrl.disabled = false;
    elements.token.disabled = false;
    window.setTimeout(() => {
      elements.status.hidden = true;
      elements.statusSpinner.hidden = false;
    }, 700);
  }
});

elements.userFilter.addEventListener('input', () => {
  state.filter = elements.userFilter.value;
  renderTable();
});

elements.downloadCsv.addEventListener('click', downloadCsv);

const queryRepository = new URLSearchParams(window.location.search).get('repo');
if (queryRepository) {
  elements.repositoryUrl.value = queryRepository;
}
