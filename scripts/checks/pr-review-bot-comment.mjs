// Builds the comment of the PR review bot (.github/workflows/pr-review-bot.yml) from the results of
// its steps, and decides whether to create it, update the earlier one or skip. The workflow's
// github-script step only reads the step results, lists the comments and calls the GitHub API.

/** Marks the bot's own comment, so a later run updates it instead of adding another one. */
export const BOT_MARKER = '🤖 PR Review Bot';

const SIGNING_HELP = `<details>
<summary>How to sign commits</summary>

\`\`\`bash
# SSH signing (recommended)
git config --global gpg.format ssh
git config --global user.signingkey ~/.ssh/id_ed25519.pub
git config --global commit.gpgsign true

# Re-sign last commit
git commit --amend -S --no-edit
git push --force-with-lease
\`\`\`
</details>`;

/**
 * The commits of the pull request (every page) that GitHub does not show as verified: their number
 * and one markdown line each.
 */
export function listUnverified(commits) {
  const unverified = commits.filter((commit) => !commit.commit.verification?.verified);
  const list = unverified
    .map(
      (commit) =>
        `- \`${commit.sha.substring(0, 7)}\` ${commit.commit.message.split('\n')[0]} (${commit.commit.author?.name || 'unknown'})`,
    )
    .join('\n');
  return { count: unverified.length, list };
}

function count(value) {
  return Number.parseInt(value, 10) || 0;
}

/**
 * The sections of the comment, one per issue, in a fixed order. The inputs are the step results as
 * text: unverified ('true' or not), unverifiedCount, unverifiedList, eslintWarnings, eslintErrors,
 * tscErrors, auditStatus ('ok' or not), auditSection (markdown of npm-audit-report.mjs), todoCount
 * and todoList.
 */
export function buildSections(inputs) {
  const sections = [];
  if (inputs.unverified === 'true') {
    sections.push(
      `## ⚠️ Unverified Commits (${inputs.unverifiedCount})\n\n` +
        `The following commits are not signed/verified:\n\n${inputs.unverifiedList.trim()}\n\n${SIGNING_HELP}`,
    );
  }

  const eslintWarnings = count(inputs.eslintWarnings);
  const eslintErrors = count(inputs.eslintErrors);
  if (eslintWarnings > 0 || eslintErrors > 0) {
    sections.push(`## ${eslintErrors > 0 ? '❌' : '⚠️'} ESLint: ${eslintErrors} errors, ${eslintWarnings} warnings`);
  }

  const tscErrors = count(inputs.tscErrors);
  if (tscErrors > 0) sections.push(`## ❌ TypeScript: ${tscErrors} errors`);

  if (inputs.auditStatus !== 'ok') {
    sections.push('## ⚠️ Security: `npm audit` produced no usable output — vulnerability status unknown');
  } else if (inputs.auditSection.trim() !== '') {
    sections.push(inputs.auditSection.trim());
  }

  const todoCount = count(inputs.todoCount);
  if (todoCount > 0) {
    sections.push(`## ℹ️ New TODOs/FIXMEs (${todoCount})\n\n\`\`\`diff\n${inputs.todoList.trim()}\n\`\`\``);
  }
  return sections;
}

/** The body of the comment: the sections, or a note that the current head has no issue. */
export function composeBody(sections) {
  const clean = sections.length === 0;
  const content = clean ? '## ✅ No issues found on the current head' : sections.join('\n\n---\n\n');
  const footer = clean
    ? 'This is an automated review.'
    : 'This is an automated review. Please address the issues above.';
  return `# ${BOT_MARKER}\n\n${content}\n\n---\n<sub>${footer}</sub>`;
}

/** The bot's earlier comment among all comments of the pull request (every page), or null. */
export function findBotComment(comments) {
  return comments.find((comment) => comment.user?.type === 'Bot' && comment.body?.includes(BOT_MARKER)) ?? null;
}

/**
 * What to do: {action: 'skip'} when there is no issue and no earlier comment; otherwise create the
 * comment, or update the earlier one, so an issue fixed since does not keep showing.
 */
export function planComment(sections, comments) {
  const earlier = findBotComment(comments);
  if (sections.length === 0 && earlier === null) return { action: 'skip' };
  const body = composeBody(sections);
  return earlier === null ? { action: 'create', body } : { action: 'update', commentId: earlier.id, body };
}
