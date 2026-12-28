import {
  DIFF_EXPAND_STEP,
  EXPAND_UP_ICON,
  EXPAND_DOWN_ICON,
  EXPAND_ALL_ICON,
  setUnifiedDiffRerender,
  toggleDiffWrapLines,
  toggleDiffSplitView,
} from './diff/state.js';
import { parseSplitDiffRows, parseUnifiedDiffLines } from './diff/line-parser.js';
import { parseDiffFileSection } from './diff/commit-parser.js';
import { getMediaCategory, renderMediaPreview } from './diff/media.js';
import { renderUnifiedDiff } from './diff/split-view.js';
import { renderHistoryCommitDiff } from './diff/history-diff.js';

setUnifiedDiffRerender(renderUnifiedDiff);

/* v8 ignore start */
if (typeof document !== 'undefined') {
  const changesWrapBtn = document.getElementById('gitChangesWrapBtn');
  if (changesWrapBtn) changesWrapBtn.onclick = toggleDiffWrapLines;
  const stashWrapBtn = document.getElementById('gitStashWrapBtn');
  if (stashWrapBtn) stashWrapBtn.onclick = toggleDiffWrapLines;
  const changesSplitBtn = document.getElementById('gitChangesSplitBtn');
  if (changesSplitBtn) changesSplitBtn.onclick = toggleDiffSplitView;
  const stashSplitBtn = document.getElementById('gitStashSplitBtn');
  if (stashSplitBtn) stashSplitBtn.onclick = toggleDiffSplitView;
}
/* v8 ignore stop */

export {
  renderHistoryCommitDiff,
  renderUnifiedDiff,
  getMediaCategory,
  renderMediaPreview,
  parseSplitDiffRows,
  parseUnifiedDiffLines,
  parseDiffFileSection,
  DIFF_EXPAND_STEP,
  EXPAND_UP_ICON,
  EXPAND_DOWN_ICON,
  EXPAND_ALL_ICON,
};
