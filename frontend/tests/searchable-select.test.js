import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockEl = {};

vi.mock('../js/dom.js', () => ({
  el: mockEl,
}));

function makeSelect(id, optionsHtml = '', title = '') {
  const sel = document.createElement('select');
  sel.id = id;
  sel.title = title;
  sel.innerHTML = optionsHtml;
  document.body.appendChild(sel);
  return sel;
}

describe('searchable-select.js', () => {
  beforeEach(() => {
    vi.resetModules();
    document.body.innerHTML = '';
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('enhances selects, syncs labels, handles contextmenu, and toggles popup', async () => {
    const sel = makeSelect(
      'branchSelect',
      '<optgroup label="Local"><option value="main">main</option><option value="dev">dev</option></optgroup><option value="tag1">tag1</option>',
      'Branch'
    );
    const emptySel = makeSelect('newBranchBase', '', 'Empty');
    const untitledSel = makeSelect('rebaseTargetSelect', '', '');
    mockEl.branchSelect = sel;
    mockEl.newBranchBase = emptySel;
    mockEl.rebaseTargetSelect = untitledSel;
    mockEl.historyBranchSelect = null;

    const { closeSearchableSelectPopup, toggleSearchableSelect } = await import('../js/searchable-select.js');

    // close when none open -> false
    expect(closeSearchableSelectPopup()).toBe(false);

    // toggleSearchableSelect with null -> false
    expect(toggleSearchableSelect(null)).toBe(false);

    // toggleSearchableSelect on non-enhanced select -> focuses it
    const plainSel = makeSelect('plain', '<option value="a">a</option>');
    const focusSpy = vi.spyOn(plainSel, 'focus');
    expect(toggleSearchableSelect(plainSel)).toBe(true);
    expect(focusSpy).toHaveBeenCalled();

    // Enhanced button label synced
    const btn = sel.nextElementSibling;
    expect(btn.classList.contains('ss-btn')).toBe(true);
    expect(btn.querySelector('.ss-btn-label').textContent).toBe('main');

    const emptyBtn = emptySel.nextElementSibling;
    expect(emptyBtn.querySelector('.ss-btn-label').textContent).toBe('Select branch…');
    expect(emptyBtn.title).toBe('Empty');

    // Context menu forwarding
    const onCtx = vi.fn();
    btn.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    sel.oncontextmenu = onCtx;
    btn.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    expect(onCtx).toHaveBeenCalledTimes(1);

    // Change event syncs label
    sel.value = 'dev';
    sel.dispatchEvent(new Event('change'));
    expect(btn.querySelector('.ss-btn-label').textContent).toBe('dev');

    // MutationObserver syncs label when options change
    const opt = document.createElement('option');
    opt.value = 'feat';
    opt.textContent = 'feat';
    sel.appendChild(opt);
    sel.value = 'feat';
    await Promise.resolve();
    expect(btn.querySelector('.ss-btn-label').textContent).toBe('feat');

    // Toggle opens popup, toggle again closes it
    expect(toggleSearchableSelect(sel)).toBe(true);
    expect(document.querySelector('.ss-popup')).not.toBeNull();
    expect(toggleSearchableSelect(sel)).toBe(true);
    expect(document.querySelector('.ss-popup')).toBeNull();
  });

  it('handles filtering, keyboard navigation, clicking rows, outside click, and above positioning', async () => {
    vi.useFakeTimers();
    const sel = makeSelect(
      'branchSelect',
      '<optgroup label="Local"><option value="main">main</option><option value="dev">dev</option></optgroup><option value="other">other</option>'
    );
    mockEl.branchSelect = sel;
    mockEl.newBranchBase = null;
    mockEl.rebaseTargetSelect = null;
    mockEl.historyBranchSelect = null;

    const { closeSearchableSelectPopup } = await import('../js/searchable-select.js');
    const btn = sel.nextElementSibling;

    // Force useAbove = true (below < 200 && above > below)
    Object.defineProperty(window, 'innerHeight', { value: 600, configurable: true });
    Object.defineProperty(window, 'innerWidth', { value: 800, configurable: true });
    vi.spyOn(btn, 'getBoundingClientRect').mockReturnValue({
      left: 100, top: 500, bottom: 530, width: 120,
    });

    btn.click();
    const popup = document.querySelector('.ss-popup');
    expect(popup.style.bottom).toBeTruthy();

    const input = popup.querySelector('.ss-filter');
    const list = popup.querySelector('.ss-list');

    // ArrowDown, ArrowUp
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));

    // Debounced filter with no matches
    input.value = 'zzz';
    input.dispatchEvent(new Event('input'));
    input.value = 'zzzz'; // triggers clearTimeout branch
    input.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(100);
    expect(list.querySelector('.ss-empty').textContent).toBe('No matching branches');

    // ArrowDown/Up/Enter when empty
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    // Filter to 'dev' and press Enter
    input.value = 'dev';
    input.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(100);
    const changeSpy = vi.fn();
    sel.addEventListener('change', changeSpy);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(sel.value).toBe('dev');
    expect(changeSpy).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.ss-popup')).toBeNull();

    // Open again, click non-row, click row with out-of-range idx, then click already-selected row (no change event)
    btn.click();
    const list2 = document.querySelector('.ss-list');
    list2.dispatchEvent(new MouseEvent('click', { bubbles: true })); // non-row
    const fakeRow = document.createElement('div');
    fakeRow.className = 'ss-row';
    fakeRow.dataset.idx = '999';
    list2.appendChild(fakeRow);
    fakeRow.click();
    const selectedRow = list2.querySelector('.ss-row.selected');
    selectedRow.click();
    expect(changeSpy).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.ss-popup')).toBeNull();

    // Open again, test unrelated key, Escape, Ctrl+W, and outside mousedown and pending filterTimer on close
    btn.click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    const input2 = document.querySelector('.ss-filter');
    input2.value = 'm';
    input2.dispatchEvent(new Event('input')); // leaves filterTimer active
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.querySelector('.ss-popup')).toBeNull();

    btn.click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'W', ctrlKey: true, bubbles: true }));
    expect(document.querySelector('.ss-popup')).toBeNull();

    btn.click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', metaKey: true, bubbles: true }));
    expect(document.querySelector('.ss-popup')).toBeNull();

    btn.click();
    // mousedown inside popup does not close
    document.querySelector('.ss-popup').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(document.querySelector('.ss-popup')).not.toBeNull();
    // mousedown outside closes
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(document.querySelector('.ss-popup')).toBeNull();

    expect(closeSearchableSelectPopup()).toBe(false);
  });

  it('caps visible rows at MAX_VISIBLE_ROWS (150) and shows hint', async () => {
    const opts = Array.from({ length: 160 }, (_, i) => `<option value="b${i}">b${i}</option>`).join('');
    const sel = makeSelect('branchSelect', opts);
    mockEl.branchSelect = sel;
    mockEl.newBranchBase = null;
    mockEl.rebaseTargetSelect = null;
    mockEl.historyBranchSelect = null;

    await import('../js/searchable-select.js');
    const btn = sel.nextElementSibling;
    btn.click();

    const list = document.querySelector('.ss-list');
    expect(list.querySelectorAll('.ss-row')).toHaveLength(150);
    expect(list.querySelector('.ss-empty').textContent).toContain('Showing 150 of 160');
  });
});
