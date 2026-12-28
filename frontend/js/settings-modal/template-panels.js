import { FEATURE_FLAGS } from '../feature-flags.js';
import { DEV_FONT_THEMES, GITHUB_THEMES } from '../state.js';

export function buildAppearanceAndMiscPanelsHtml() {
  const themeCardsHtml = (Array.isArray(GITHUB_THEMES) ? GITHUB_THEMES : [])
    .map((t) => {
      const preview = t.split
        ? `<div class="settings-theme-preview system">
            <div class="stp-half" style="background:${t.lightPreview.canvas};border-right:1px solid #8b949e55">
              <span class="stp-bar" style="background:${t.lightPreview.accent}"></span>
              <span class="stp-line" style="background:${t.lightPreview.add}"></span>
              <span class="stp-line" style="background:${t.lightPreview.del}"></span>
            </div>
            <div class="stp-half" style="background:${t.darkPreview.canvas}">
              <span class="stp-bar" style="background:${t.darkPreview.accent}"></span>
              <span class="stp-line" style="background:${t.darkPreview.add}"></span>
              <span class="stp-line" style="background:${t.darkPreview.del}"></span>
            </div>
          </div>`
        : `<div class="settings-theme-preview" style="background:${t.preview.canvas}">
            <div class="stp-side" style="background:${t.preview.rail};border-right:1px solid ${t.preview.bar}">
              <span class="stp-bar" style="background:${t.preview.accent}"></span>
              <span class="stp-bar" style="background:${t.preview.bar}"></span>
            </div>
            <div class="stp-main">
              <span class="stp-bar" style="width:55%;background:${t.preview.accent}"></span>
              <span class="stp-line" style="width:85%;background:${t.preview.add}"></span>
              <span class="stp-line" style="width:70%;background:${t.preview.del}"></span>
            </div>
          </div>`;
      return `
        <button type="button" class="settings-theme-card" data-theme-choice="${t.id}" title="${t.subtitle}">
          ${preview}
          <span class="settings-theme-label">${t.name}</span>
          <span class="settings-theme-sub">${t.subtitle}</span>
        </button>`;
    })
    .join('');

  const fontOptionsHtml = (Array.isArray(DEV_FONT_THEMES) ? DEV_FONT_THEMES : [])
    .map((f) => `<option value="${f.id}">${f.name} — ${f.subtitle}</option>`)
    .join('');

  const flagsHtml = FEATURE_FLAGS.map(
    (flag) => `
    <label class="settings-checkbox-row" style="align-items:flex-start;gap:10px;padding:8px 0;">
      <input type="checkbox" data-feature-flag="${flag.id}" style="margin-top:3px;" />
      <div>
        <div style="font-weight:500;">${flag.name}</div>
        <div style="font-size:12px;color:var(--muted);">${flag.description}</div>
      </div>
    </label>`
  ).join('');

  return `
    <!-- 5. Appearance -->
    <section class="settings-panel" data-settings-panel="appearance">
      <div class="settings-group">
        <h3 class="settings-section-title">Color Theme</h3>
        <p class="settings-subtitle">Choose from GitHub Primer and popular developer color themes.</p>
        <div class="settings-theme-cards">${themeCardsHtml}</div>
      </div>

      <div class="settings-group">
        <h3 class="settings-section-title">Developer Font Theme</h3>
        <p class="settings-subtitle">Select a monospace font family for diffs, commit SHAs, and code views (falls back gracefully to system monospace).</p>
        <div class="settings-field">
          <label class="settings-label" for="setFontTheme">Code Font Family</label>
          <select id="setFontTheme" class="settings-select">${fontOptionsHtml}</select>
        </div>
        <div id="setFontThemePreview" class="settings-font-preview" aria-label="Font preview">
          <div class="sfp-line sfp-add">+ const merge = (a, b) =&gt; a !== b ? [...a, ...b] : a;</div>
          <div class="sfp-line sfp-del">- // 0O 1lI -&gt; =&gt; != === &lt;= &gt;=</div>
        </div>
      </div>

      <div class="settings-group">
        <h3 class="settings-section-title">Formatting</h3>
        <div class="settings-field">
          <label class="settings-label" for="setDateFormat">Date Format</label>
          <select id="setDateFormat" class="settings-select">
            <option value="MM/dd/yyyy">MM/dd/yyyy</option>
            <option value="dd/MM/yyyy">dd/MM/yyyy</option>
            <option value="yyyy-MM-dd">yyyy-MM-dd</option>
          </select>
        </div>
        <div class="settings-field">
          <label class="settings-label" for="setTimeFormat">Time Format</label>
          <select id="setTimeFormat" class="settings-select">
            <option value="12-hour">12-hour (1:30 PM)</option>
            <option value="24-hour">24-hour (13:30)</option>
          </select>
        </div>
        <div class="settings-field">
          <label class="settings-label" for="setNumberFormat">Number Format</label>
          <select id="setNumberFormat" class="settings-select">
            <option value="1,000.00">1,000.00</option>
            <option value="1.000,00">1.000,00</option>
          </select>
        </div>
        <label class="settings-checkbox-row">
          <input type="checkbox" id="setPreferAbsoluteDates" />
          <span>Prefer absolute dates over relative</span>
        </label>
      </div>

      <div class="settings-group">
        <h3 class="settings-section-title">Miscellaneous</h3>
        <div class="settings-field">
          <label class="settings-label" for="setDiffTabSize">Diff Tab Size</label>
          <select id="setDiffTabSize" class="settings-select">
            <option value="2">2 spaces</option>
            <option value="4">4 spaces</option>
            <option value="8">8 spaces</option>
          </select>
        </div>
        <label class="settings-checkbox-row">
          <input type="checkbox" id="setAlwaysShowWorktreeList" />
          <span>Always show worktree list</span>
        </label>
      </div>
    </section>

    <!-- 6. Notifications -->
    <section class="settings-panel" data-settings-panel="notifications">
      <h3 class="settings-section-title">Notifications</h3>
      <label class="settings-checkbox-row">
        <input type="checkbox" id="setEnableNotifications" />
        <span>Enable notifications</span>
      </label>
      <div class="settings-hint">Allows Git Studio to display native macOS notifications when background fetches, pull requests, or checks complete.</div>
    </section>

    <!-- 7. Prompts -->
    <section class="settings-panel" data-settings-panel="prompts">
      <h3 class="settings-section-title">Show a confirmation dialog before...</h3>
      <label class="settings-checkbox-row"><input type="checkbox" id="setPromptRemoveRepo" /><span>Removing a repository</span></label>
      <label class="settings-checkbox-row"><input type="checkbox" id="setPromptDiscardChanges" /><span>Discarding changes</span></label>
      <label class="settings-checkbox-row"><input type="checkbox" id="setPromptForcePush" /><span>Force pushing</span></label>
      <label class="settings-checkbox-row"><input type="checkbox" id="setPromptUndoCommit" /><span>Undoing a commit</span></label>
      <label class="settings-checkbox-row"><input type="checkbox" id="setPromptCreateFork" /><span>Creating a fork</span></label>
    </section>

    <!-- 8. Advanced -->
    <section class="settings-panel" data-settings-panel="advanced">
      <div class="settings-group">
        <h3 class="settings-section-title">Background updates</h3>
        <label class="settings-checkbox-row"><input type="checkbox" id="setShowStatusIcons" /><span>Show status icons in the repository list</span></label>
      </div>
      <div class="settings-group">
        <h3 class="settings-section-title">Usage</h3>
        <label class="settings-checkbox-row"><input type="checkbox" id="setSubmitUsageStats" /><span>Help GitHub Desktop improve by submitting usage stats</span></label>
      </div>
      <div class="settings-group">
        <h3 class="settings-section-title">Network and credentials</h3>
        <label class="settings-checkbox-row"><input type="checkbox" id="setUseGcm" /><span>Use Git Credential Manager</span></label>
      </div>
    </section>

    <!-- 9. Accessibility -->
    <section class="settings-panel" data-settings-panel="accessibility">
      <h3 class="settings-section-title">Accessibility</h3>
      <label class="settings-checkbox-row"><input type="checkbox" id="setUnderlineLinks" /><span>Underline links</span></label>
      <label class="settings-checkbox-row"><input type="checkbox" id="setShowCheckMarksInDiff" /><span>Show check marks in the diff</span></label>
    </section>

    <!-- 10. Feature Flags -->
    <section class="settings-panel" data-settings-panel="feature-flags">
      <h3 class="settings-section-title">Feature Flags</h3>
      <p class="settings-subtitle">Enable or disable experimental and workspace features.</p>
      <div id="settingsFeatureFlagsList" class="settings-group">${flagsHtml}</div>
    </section>
  `;
}
