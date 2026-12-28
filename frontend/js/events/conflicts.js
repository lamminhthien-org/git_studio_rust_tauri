import { confirmDialog, debounce } from '../utils.js';
import { gitState } from '../state.js';
import { el } from '../dom.js';
import { withLoading } from '../repository.js';
import { runRevertAction } from '../history-actions.js';
import { closeConflictModal, countConflictMarkerLines, refreshConflictModal, renderConflictFilesList, renderConflictHunks, resolveConflictStrategy } from '../conflicts.js';
import { refreshGitStatus, runCherryPickAction, runMergeAction, runRebaseAction } from '../stashes-sync.js';

// Conflict modal events
el.conflictModalCloseBtn.onclick = closeConflictModal;
el.conflictCloseFooterBtn.onclick = closeConflictModal;
el.conflictModal.onclick = (e) => { if (e.target === el.conflictModal) closeConflictModal(); };
el.conflictRecheckBtn.onclick = () => withLoading(el.conflictRecheckBtn, async () => {
  await refreshGitStatus();
  await refreshConflictModal();
});
el.resolverCloseBtn.onclick = () => {
  gitState.conflictModal.editingFile = null;
  gitState.conflictModal.editingContent = '';
  el.resolverTextarea.value = '';
  el.resolverHunks.innerHTML = '';
  el.inlineResolver.classList.remove('open');
  renderConflictFilesList();
};
const debouncedRenderConflictHunks = debounce(() => {
  gitState.conflictModal.editingContent = el.resolverTextarea.value;
  renderConflictHunks(el.resolverTextarea.value);
}, 200);
el.resolverTextarea.oninput = () => {
  gitState.conflictModal.editingContent = el.resolverTextarea.value;
  debouncedRenderConflictHunks();
};
el.resolverUseOursBtn.onclick = () => {
  if (gitState.conflictModal.editingFile) withLoading(el.resolverUseOursBtn, () => resolveConflictStrategy(gitState.conflictModal.editingFile, 'ours'));
};
el.resolverUseTheirsBtn.onclick = () => {
  if (gitState.conflictModal.editingFile) withLoading(el.resolverUseTheirsBtn, () => resolveConflictStrategy(gitState.conflictModal.editingFile, 'theirs'));
};
el.resolverSaveBtn.onclick = async () => {
  if (gitState.conflictModal.editingFile) {
    const content = el.resolverTextarea.value;
    const markerCount = countConflictMarkerLines(content);
    let strategy = 'content';
    if (markerCount > 0) {
      const confirmed = await confirmDialog(
        markerCount + ' conflict marker line(s) remain. Save and mark this file resolved anyway?',
        { title: 'Conflict Markers Remain' }
      );
      if (!confirmed) return;
      strategy = 'content-allow-markers';
    }
    withLoading(el.resolverSaveBtn, () => resolveConflictStrategy(gitState.conflictModal.editingFile, strategy, content));
  }
};
el.conflictAbortBtn.onclick = () => withLoading(el.conflictAbortBtn, async () => {
  const op = gitState.conflictModal.operation;
  if (op === 'rebase') await runRebaseAction('abort');
  else if (op === 'merge') await runMergeAction('abort');
  else if (op === 'cherry-pick') await runCherryPickAction({ action: 'abort' });
  else if (op === 'revert') await runRevertAction({ action: 'abort' });
  else closeConflictModal();
});
el.conflictContinueBtn.onclick = () => withLoading(el.conflictContinueBtn, async () => {
  const op = gitState.conflictModal.operation;
  if (op === 'rebase') await runRebaseAction('continue');
  else if (op === 'merge') await runMergeAction('continue');
  else if (op === 'cherry-pick') await runCherryPickAction({ action: 'continue' });
  else if (op === 'revert') await runRevertAction({ action: 'continue' });
  else closeConflictModal();
});
