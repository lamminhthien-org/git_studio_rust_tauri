export function openKeyboardShortcutsModal() {
  let modal = document.getElementById('keyboardShortcutsModal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'keyboardShortcutsModal';
    modal.className = 'modal-backdrop';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Keyboard Shortcuts');

    const isMac = /Mac|iPod|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');
    const formatShortcut = (s) => {
      const trimmed = s.trim();
      if (isMac) return trimmed;
      return trimmed
        .replace(/⌥⇧⌘/g, 'Ctrl+Alt+Shift+')
        .replace(/⇧⌘/g, 'Ctrl+Shift+')
        .replace(/⌥⌘/g, 'Ctrl+Alt+')
        .replace(/⌘/g, 'Ctrl+')
        .replace(/⌃/g, 'Ctrl+')
        .replace(/⌥/g, 'Alt+')
        .replace(/⇧/g, 'Shift+')
        .replace(/↩/g, 'Enter')
        .replace(/⌫/g, 'Backspace');
    };

    const sections = [
      {
        title: 'Tabs, Popups & Navigation',
        items: [
          ['⌘W', 'Close popup / modal or active tab'],
          ['Esc', 'Dismiss popup, menu, or dialog'],
          ['⇧⌘] / ⇧⌘[', 'Next / Previous tab'],
          ['⌃Tab / ⌃⇧Tab', 'Cycle open tabs'],
          ['⌥⇧⌘T', 'Reopen last closed tab'],
          ['⌘K', 'Quick filter repositories'],
          ['↑ / ↓ or J / K', 'Navigate files, commits, or stashes'],
          ['Space', 'Toggle include/exclude on selected file'],
        ],
      },
      {
        title: 'Changes & Commit',
        items: [
          ['⌘A', 'Select all changed files'],
          ['⌘↩', 'Commit changes'],
          ['⌘G', 'Go to commit summary'],
          ['⌘L', 'Focus changes filter'],
          ['⇧⌘S', 'Stash all changes'],
          ['⇧⌘⌫', 'Discard all changes'],
          ['⌃H', 'Show stashed changes'],
        ],
      },
      {
        title: 'View & Workspace',
        items: [
          ['⌘1', 'Show Changes'],
          ['⌘2', 'Show History'],
          ['⌘3', 'Show Stashes'],
          ['⌘4 / ⌥⌘W', 'Show Worktrees'],
          ['⌘5', 'Show Search'],
          ['⌘T', 'Toggle Repository List'],
          ['⌘B', 'Open Branches Picker'],
          ['⌘F', 'Find / Filter in active view'],
          ['F5', 'Refresh repository status'],
          ['⌘,', 'Settings'],
          ['⌘/', 'Show Keyboard Shortcuts'],
          ['⌘= / ⌘- / ⌘0', 'Zoom In / Out / Reset'],
        ],
      },
      {
        title: 'Repository',
        items: [
          ['⌘P', 'Push'],
          ['⇧⌘P', 'Pull'],
          ['⇧⌘T', 'Fetch'],
          ['⌘N', 'New Repository'],
          ['⌘O', 'Add Local Repository'],
          ['⇧⌘O', 'Clone Repository'],
          ['⌘⌫', 'Remove Repository from list'],
          ['⌃`', 'Open in Terminal'],
          ['⇧⌘F', 'Show in Finder'],
          ['⇧⌘A', 'Open in External Editor'],
          ['⇧⌘G', 'View on GitHub'],
          ['⌘I', 'Create Issue on GitHub'],
        ],
      },
      {
        title: 'Branch & Pull Requests',
        items: [
          ['⇧⌘N', 'New Branch'],
          ['⇧⌘R', 'Rename Branch'],
          ['⇧⌘D', 'Delete Branch'],
          ['⇧⌘E', 'Rebase Current Branch'],
          ['⇧⌘H', 'Squash Commits'],
          ['⌘R', 'Create Pull Request'],
          ['⌥⌘P', 'Preview Pull Requests'],
          ['⇧⌘C', 'Compare on GitHub'],
          ['⌥⌘B', 'View Branch on GitHub'],
        ],
      },
    ];

    const bodyHtml = sections.map((sec) => `
      <div style="margin-bottom:14px">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--text-muted);margin-bottom:6px">${sec.title}</div>
        <div style="display:grid;grid-template-columns:1fr;gap:4px">
          ${sec.items.map(([keys, label]) => `
            <div style="display:flex;align-items:center;justify-content:space-between;padding:4px 8px;border-radius:6px;background:var(--bg-subtle, rgba(128,128,128,0.08));font-size:12px;gap:12px">
              <span>${label}</span>
              <kbd style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;padding:2px 6px;border-radius:4px;border:1px solid var(--border);background:var(--bg);color:var(--text);white-space:nowrap">${formatShortcut(keys)}</kbd>
            </div>
          `).join('')}
        </div>
      </div>
    `).join('');

    modal.innerHTML = `
      <div class="modal-dialog" style="max-width:520px;width:92vw;max-height:80vh;display:flex;flex-direction:column;background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:10px;overflow:hidden">
        <div style="display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid var(--border)">
          <strong style="font-size:14px">Keyboard Shortcuts</strong>
          <button type="button" id="keyboardShortcutsCloseBtn" class="git-btn git-btn-sm">Close</button>
        </div>
        <div style="padding:14px 16px;overflow-y:auto">${bodyHtml}</div>
      </div>
    `;

    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.classList.remove('open');
    });
    modal.querySelector('#keyboardShortcutsCloseBtn').onclick = () => {
      modal.classList.remove('open');
    };
    document.body.appendChild(modal);
  }
  modal.classList.add('open');
}
