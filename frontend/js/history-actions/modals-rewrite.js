import { confirmDialog, invoke, parseRustError, showToast } from '../utils.js';
import { gitState } from '../state.js';
import { el } from '../dom.js';
import { refreshAllGit } from '../stashes-sync.js';
import { closeHistoryActionModal, openHistoryActionModal } from './modals-basic.js';

export function openSquashSelectedModal(commitsChrono) {
  if (!commitsChrono || commitsChrono.length < 2) return;
  const defaultSummary = commitsChrono[0].subject || '';
  const defaultDesc = commitsChrono
    .slice(1)
    .map((c) => '- ' + c.subject)
    .join('\n');

  openHistoryActionModal({
    type: 'squash-selected',
    title: '🗜️ Squash ' + commitsChrono.length + ' Commits',
    commits: commitsChrono,
    confirmLabel: 'Squash ' + commitsChrono.length + ' Commits',
    fieldsHtml:
      '<div class="form-row">' +
        '<label for="histSquashSummaryInput">Squashed Commit Summary</label>' +
        '<input id="histSquashSummaryInput" class="git-input" placeholder="Combined commit summary" autocomplete="off" />' +
      '</div>' +
      '<div class="form-row">' +
        '<label for="histSquashDescInput">Description (optional)</label>' +
        '<textarea id="histSquashDescInput" class="git-textarea" rows="4"></textarea>' +
      '</div>' +
      '<label class="git-checkbox-row">' +
        '<input id="histSquashSkipHusky" type="checkbox"' + (el.skipHuskyCheck.checked ? ' checked' : '') + ' />' +
        '<span>Skip Husky / Hooks (<code>--no-verify</code>, <code>HUSKY=0</code>)</span>' +
      '</label>',
    onMount: () => {
      const sumEl = document.getElementById('histSquashSummaryInput');
      const descEl = document.getElementById('histSquashDescInput');
      sumEl.value = defaultSummary;
      setTimeout(() => { sumEl.focus(); sumEl.select(); }, 20);
      descEl.value = defaultDesc;
    },
    onConfirm: async () => {
      const message = (document.getElementById('histSquashSummaryInput').value || '').trim();
      const description = (document.getElementById('histSquashDescInput').value || '').trim();
      const skipHusky = document.getElementById('histSquashSkipHusky').checked;
      if (!message) {
        showToast('Squashed commit summary is required');
        return;
      }
      try {
        const result = await invoke('git_squash_selected', {
          repoPath: gitState.repoRoot,
          shas: commitsChrono.map((c) => c.sha),
          message,
          description,
          skipHusky,
        });
        closeHistoryActionModal();
        gitState.selectedCommitShas = [];
        gitState.commitSelectionAnchor = -1;
        await refreshAllGit();
        const retainedAt = typeof result === 'string' && result.includes('Inspect or remove it at: ')
          ? result.split('Inspect or remove it at: ').pop()
          : null;
        showToast(retainedAt
          ? 'Squash succeeded; recovery workspace retained at: ' + retainedAt
          : 'Squashed ' + commitsChrono.length + ' commits');
      } catch (err) {
        try {
          await refreshAllGit();
        } catch (refreshErr) {
          showToast('Could not refresh repository state after squash failure: ' + parseRustError(refreshErr).message);
        }
        throw err;
      }
    },
  });
}

export function openResetToCommitModal(commit) {
  if (!commit) return;
  openHistoryActionModal({
    type: 'reset',
    title: '⏪ Reset Current Branch to Commit',
    commits: [commit],
    confirmLabel: 'Reset (Mixed)',
    fieldsHtml:
      '<div class="git-reset-options">' +
        '<label class="git-reset-option">' +
          '<input type="radio" name="histResetMode" value="soft" />' +
          '<div>' +
            '<div class="git-reset-option-title">Soft (<code>--soft</code>)</div>' +
            '<div class="git-reset-option-desc">Move HEAD to this commit and keep all later changes staged.</div>' +
          '</div>' +
        '</label>' +
        '<label class="git-reset-option">' +
          '<input type="radio" name="histResetMode" value="mixed" checked />' +
          '<div>' +
            '<div class="git-reset-option-title">Mixed (<code>--mixed</code>)</div>' +
            '<div class="git-reset-option-desc">Move HEAD to this commit and keep later changes unstaged in your working tree.</div>' +
          '</div>' +
        '</label>' +
        '<label class="git-reset-option danger">' +
          '<input type="radio" name="histResetMode" value="hard" />' +
          '<div>' +
            '<div class="git-reset-option-title danger">Hard (<code>--hard</code>)</div>' +
            '<div class="git-reset-option-desc">Move HEAD to this commit and permanently discard all tracked changes after it.</div>' +
          '</div>' +
        '</label>' +
      '</div>',
    onMount: () => {
      document.querySelectorAll('input[name="histResetMode"]').forEach((radio) => {
        radio.onchange = () => {
          const mode = radio.value;
          const labelMap = { soft: 'Reset (Soft)', mixed: 'Reset (Mixed)', hard: 'Reset (Hard)' };
          el.histActionConfirmBtn.textContent = labelMap[mode] || 'Reset';
          el.histActionConfirmBtn.className = 'ghd-btn ' + (mode === 'hard' ? 'ghd-btn-danger' : 'ghd-btn-primary');
        };
      });
    },
    onConfirm: async () => {
      const checked = document.querySelector('input[name="histResetMode"]:checked');
      const mode = checked ? checked.value : 'mixed';
      if (
        mode === 'hard' &&
        !(await confirmDialog(
          'Hard reset to ' + commit.shortSha + '? All uncommitted and subsequent tracked changes will be permanently discarded.',
          { title: 'Hard Reset' }
        ))
      ) {
        return;
      }
      await invoke('git_reset_to_commit', {
        repoPath: gitState.repoRoot,
        sha: commit.sha,
        mode,
      });
      closeHistoryActionModal();
      gitState.selectedCommitShas = [];
      gitState.commitSelectionAnchor = -1;
      await refreshAllGit();
      showToast('Reset (' + mode + ') to ' + commit.shortSha);
    },
  });
}
