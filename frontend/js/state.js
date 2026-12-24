import { clampZoom } from './utils.js';

// ---- Application State ----
const appState = {
  repositories: [],
  accounts: [],
  activeRepoId: null,
  defaultAccountId: null,
  repoFilter: '',
  theme: localStorage.getItem('git-studio-theme') || 'dark',
  fontTheme: localStorage.getItem('git-studio-font-theme') || 'system',
  zoom: clampZoom(parseFloat(localStorage.getItem('git-studio-zoom')) || 1.0),
};

const GITHUB_THEMES = [
  {
    id: 'system',
    name: 'System (Auto)',
    subtitle: 'Syncs with macOS Light / Dark',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 18a6 6 0 0 0 0-12v12z"/></svg>',
    split: true,
    lightPreview: { rail: '#eff2f5', canvas: '#ffffff', accent: '#0969da', add: '#dafbe1', del: '#ffebe9' },
    darkPreview: { rail: '#010409', canvas: '#0d1117', accent: '#1f6feb', add: '#238636', del: '#f85149' },
  },
  {
    id: 'dark',
    name: 'GitHub Dark',
    subtitle: 'Default dark theme',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>',
    preview: { rail: '#010409', canvas: '#0d1117', bar: '#30363d', accent: '#1f6feb', add: '#2ea043', del: '#f85149' },
  },
  {
    id: 'light',
    name: 'GitHub Light',
    subtitle: 'Default light theme',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>',
    preview: { rail: '#eff2f5', canvas: '#ffffff', bar: '#d0d7de', accent: '#0969da', add: '#1f883d', del: '#cf222e' },
  },
  {
    id: 'dark-dimmed',
    name: 'GitHub Dark Dimmed',
    subtitle: 'Softer slate dark theme',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 10V2"/><path d="m4.93 10.93 1.41 1.41"/><path d="M2 18h2"/><path d="M20 18h2"/><path d="m19.07 10.93-1.41 1.41"/><path d="M22 22H2"/><path d="m8 6 4-4 4 4"/><path d="M16 18a4 4 0 0 0-8 0"/></svg>',
    preview: { rail: '#1c2128', canvas: '#22272e', bar: '#444c56', accent: '#316dca', add: '#46954a', del: '#e5534b' },
  },
  {
    id: 'dark-high-contrast',
    name: 'Dark High Contrast',
    subtitle: 'Crisp high-contrast dark',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m4.93 4.93 14.14 14.14"/></svg>',
    preview: { rail: '#010409', canvas: '#0a0c10', bar: '#7a828e', accent: '#409eff', add: '#26cd4d', del: '#ff6b69' },
  },
  {
    id: 'light-high-contrast',
    name: 'Light High Contrast',
    subtitle: 'Crisp high-contrast light',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 3v1"/><path d="M12 20v1"/><path d="M3 12h1"/><path d="M20 12h1"/><path d="m18.364 5.636-.707.707"/><path d="m6.343 17.657-.707.707"/><path d="m5.636 5.636.707.707"/><path d="m17.657 17.657.707.707"/></svg>',
    preview: { rail: '#e7ecf0', canvas: '#ffffff', bar: '#20252c', accent: '#0349b4', add: '#055d20', del: '#a0111f' },
  },
  {
    id: 'dark-colorblind',
    name: 'Dark Colorblind',
    subtitle: 'Protanopia & Deuteranopia',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/></svg>',
    preview: { rail: '#010409', canvas: '#0d1117', bar: '#30363d', accent: '#1f6feb', add: '#58a6ff', del: '#ec775c' },
  },
  {
    id: 'light-colorblind',
    name: 'Light Colorblind',
    subtitle: 'Protanopia & Deuteranopia',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/></svg>',
    preview: { rail: '#eff2f5', canvas: '#ffffff', bar: '#d0d7de', accent: '#0969da', add: '#0969da', del: '#bc4c00' },
  },
  {
    id: 'dracula',
    name: 'Dracula',
    subtitle: 'Vibrant purple & pink dark',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/><path d="M19 3v4"/><path d="M21 5h-4"/></svg>',
    preview: { rail: '#21222c', canvas: '#282a36', bar: '#44475a', accent: '#bd93f9', add: '#50fa7b', del: '#ff5555' },
  },
  {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    subtitle: 'Clean neon indigo dark',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/><path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/><path d="M10 6h4"/><path d="M10 10h4"/><path d="M10 14h4"/><path d="M10 18h4"/></svg>',
    preview: { rail: '#16161e', canvas: '#1a1b26', bar: '#292e42', accent: '#7aa2f7', add: '#9ece6a', del: '#f7768e' },
  },
  {
    id: 'catppuccin-mocha',
    name: 'Catppuccin Mocha',
    subtitle: 'Soothing pastel dark',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2v2"/><path d="M14 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/><path d="M6 2v2"/></svg>',
    preview: { rail: '#181825', canvas: '#1e1e2e', bar: '#313244', accent: '#89b4fa', add: '#a6e3a1', del: '#f38ba8' },
  },
  {
    id: 'nord',
    name: 'Nord',
    subtitle: 'Arctic, north-bluish dark',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12h20"/><path d="M12 2v20"/><path d="m20 16-4-4 4-4"/><path d="m4 8 4 4-4 4"/><path d="m16 4-4 4-4-4"/><path d="m8 20 4-4 4 4"/></svg>',
    preview: { rail: '#242933', canvas: '#2e3440', bar: '#434c5e', accent: '#88c0d0', add: '#a3be8c', del: '#bf616a' },
  },
  {
    id: 'one-dark-pro',
    name: 'One Dark Pro',
    subtitle: 'Iconic Atom dark theme',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="2"/><path d="M12 2a10 10 0 0 1 0 20 10 10 0 0 1 0-20"/></svg>',
    preview: { rail: '#21252b', canvas: '#282c34', bar: '#3e4451', accent: '#61afef', add: '#98c379', del: '#e06c75' },
  },
  {
    id: 'gruvbox-dark',
    name: 'Gruvbox Dark',
    subtitle: 'Retro warm groove dark',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>',
    preview: { rail: '#1d2021', canvas: '#282828', bar: '#504945', accent: '#fabd2f', add: '#b8bb26', del: '#fb4934' },
  },
  {
    id: 'solarized-dark',
    name: 'Solarized Dark',
    subtitle: 'Precision low-contrast dark',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/></svg>',
    preview: { rail: '#00212b', canvas: '#002b36', bar: '#073642', accent: '#268bd2', add: '#859900', del: '#dc322f' },
  },
  {
    id: 'rose-pine',
    name: 'Rosé Pine',
    subtitle: 'Soft pine, iris & gold dark',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 7.5a4.5 4.5 0 1 1 4.5 4.5M12 7.5A4.5 4.5 0 1 0 7.5 12M12 7.5V9m-4.5 3a4.5 4.5 0 1 0 4.5 4.5M7.5 12H9m7.5 0a4.5 4.5 0 1 1-4.5 4.5m4.5-4.5H15m-3 4.5V15"/></svg>',
    preview: { rail: '#191724', canvas: '#1f1d2e', bar: '#403d52', accent: '#c4a7e7', add: '#9ccfd8', del: '#eb6f92' },
  },
  {
    id: 'monokai-pro',
    name: 'Monokai Pro',
    subtitle: 'Classic vibrant syntax dark',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
    preview: { rail: '#221f22', canvas: '#2d2a2e', bar: '#49464e', accent: '#ffd866', add: '#a9dc76', del: '#ff6188' },
  },
  {
    id: 'ayu-dark',
    name: 'Ayu Dark',
    subtitle: 'Deep navy & warm amber',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>',
    preview: { rail: '#0b0e14', canvas: '#0f1419', bar: '#253340', accent: '#ffb454', add: '#aad94c', del: '#f07178' },
  },
  {
    id: 'kanagawa',
    name: 'Kanagawa',
    subtitle: 'Warm Japanese ink wave dark',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/></svg>',
    preview: { rail: '#16161d', canvas: '#1f1f28', bar: '#363646', accent: '#7e9cd8', add: '#98bb6c', del: '#e46876' },
  },
  // Orca-inspired Dark Themes
  {
    id: 'midnight',
    name: 'Midnight',
    subtitle: 'Quiet deep midnight dark',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>',
    preview: { rail: '#090d16', canvas: '#0f1420', bar: '#1f293d', accent: '#60a5fa', add: '#34d399', del: '#f87171' },
  },
  {
    id: 'oled',
    name: 'OLED',
    subtitle: 'True-black high-contrast dark',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="4" fill="currentColor"/></svg>',
    preview: { rail: '#000000', canvas: '#000000', bar: '#1f1f24', accent: '#3b82f6', add: '#22c55e', del: '#ef4444' },
  },
  {
    id: 'dusk',
    name: 'Dusk',
    subtitle: 'Rich violet twilight dark',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/><path d="M19 3v4"/><path d="M21 5h-4"/></svg>',
    preview: { rail: '#13111c', canvas: '#1a1726', bar: '#322d46', accent: '#a78bfa', add: '#4ade80', del: '#fb7185' },
  },
  {
    id: 'night-owl',
    name: 'Night Owl',
    subtitle: 'Deep navy late-night dark',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>',
    preview: { rail: '#01111d', canvas: '#011627', bar: '#1d3b53', accent: '#82aaff', add: '#addb67', del: '#ef5350' },
  },
  {
    id: 'ayu-mirage',
    name: 'Ayu Mirage',
    subtitle: 'Balanced slate & warm amber',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 18a6 6 0 0 0 0-12v12z"/></svg>',
    preview: { rail: '#191e2a', canvas: '#1f2430', bar: '#33415e', accent: '#ffcc66', add: '#87d96c', del: '#f28779' },
  },
  // Orca-inspired Light Themes
  {
    id: 'catppuccin-latte',
    name: 'Catppuccin Latte',
    subtitle: 'Soothing pastel light',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2v2"/><path d="M14 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/><path d="M6 2v2"/></svg>',
    preview: { rail: '#e6e9ef', canvas: '#eff1f5', bar: '#ccd0da', accent: '#8839ef', add: '#40a02b', del: '#d20f39' },
  },
  {
    id: 'ember',
    name: 'Ember',
    subtitle: 'Warm parchment & terracotta',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>',
    preview: { rail: '#f4ebe1', canvas: '#fbf6f0', bar: '#e2d4c5', accent: '#c2410c', add: '#15803d', del: '#dc2626' },
  },
  {
    id: 'ayu-light',
    name: 'Ayu Light',
    subtitle: 'Simple, bright & warm amber',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/></svg>',
    preview: { rail: '#f3f4f5', canvas: '#fcfcfc', bar: '#d8dee4', accent: '#ff9940', add: '#86b300', del: '#f07171' },
  },
  {
    id: 'gruvbox-light',
    name: 'Gruvbox Light',
    subtitle: 'Retro warm cream light',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="M2 12h2"/><path d="M20 12h2"/></svg>',
    preview: { rail: '#ebdbb2', canvas: '#fbf1c7', bar: '#d5c4a1', accent: '#af3a03', add: '#79740e', del: '#9d0006' },
  },
  {
    id: 'night-owl-light',
    name: 'Night Owl Light',
    subtitle: 'Crisp white & teal light',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="M2 12h2"/><path d="M20 12h2"/></svg>',
    preview: { rail: '#f0f0f0', canvas: '#fbfbfb', bar: '#d9d9d9', accent: '#0c969b', add: '#2aa298', del: '#de3d3b' },
  },
  {
    id: 'rose-pine-dawn',
    name: 'Rosé Pine Dawn',
    subtitle: 'Soft paper, rose & pine light',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 7.5a4.5 4.5 0 1 1 4.5 4.5M12 7.5A4.5 4.5 0 1 0 7.5 12M12 7.5V9m-4.5 3a4.5 4.5 0 1 0 4.5 4.5M7.5 12H9m7.5 0a4.5 4.5 0 1 1-4.5 4.5m4.5-4.5H15m-3 4.5V15"/></svg>',
    preview: { rail: '#f2e9e1', canvas: '#faf4ed', bar: '#dfdad9', accent: '#286983', add: '#56949f', del: '#b4637a' },
  },
  {
    id: 'solarized-light',
    name: 'Solarized Light',
    subtitle: 'Precision low-contrast light',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/></svg>',
    preview: { rail: '#eee8d5', canvas: '#fdf6e3', bar: '#d8d0ba', accent: '#268bd2', add: '#859900', del: '#dc322f' },
  },
  {
    id: 'tokyo-night-light',
    name: 'Tokyo Night Light',
    subtitle: 'Crisp cool slate & indigo',
    icon: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M10 6h4"/><path d="M10 10h4"/><path d="M10 14h4"/></svg>',
    preview: { rail: '#cbccd1', canvas: '#d5d6db', bar: '#b4b5b9', accent: '#34548a', add: '#485e30', del: '#8c4351' },
  },
];

const DEV_FONT_THEMES = [
  {
    id: 'system',
    name: 'System (SF Mono)',
    subtitle: 'Native macOS monospace',
    monoStack: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  },
  {
    id: 'jetbrains-mono',
    name: 'JetBrains Mono',
    subtitle: 'Increased x-height & ligatures',
    monoStack: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  },
  {
    id: 'fira-code',
    name: 'Fira Code',
    subtitle: 'Programming ligatures classic',
    monoStack: '"Fira Code", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  },
  {
    id: 'cascadia-code',
    name: 'Cascadia Code',
    subtitle: 'Microsoft terminal & code font',
    monoStack: '"Cascadia Code", "Cascadia Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  },
  {
    id: 'hack',
    name: 'Hack',
    subtitle: 'Crisp open-source source code font',
    monoStack: '"Hack", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  },
  {
    id: 'menlo',
    name: 'Menlo',
    subtitle: 'Classic Apple developer monospace',
    monoStack: '"Menlo", ui-monospace, SFMono-Regular, Monaco, Consolas, monospace',
  },
  {
    id: 'source-code-pro',
    name: 'Source Code Pro',
    subtitle: 'Adobe clean geometric mono',
    monoStack: '"Source Code Pro", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  },
  {
    id: 'ibm-plex-mono',
    name: 'IBM Plex Mono',
    subtitle: 'Engineered technical monospace',
    monoStack: '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  },
  {
    id: 'geist-mono',
    name: 'Geist Mono',
    subtitle: 'Modern Vercel developer mono',
    monoStack: '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  },
];

const gitState = {
  repoRoot: '',
  activeTab: 'changes',
  status: null,
  credentials: null,
  branches: null,
  commits: [],
  selectedFile: null,
  selectedFilePaths: [],
  fileSelectionAnchor: -1,
  excludedPaths: new Set(),
  changesFilter: {
    text: '',
    included: false,
    excluded: false,
    added: false,
    modified: false,
    deleted: false,
  },
  selectedCommitSha: null,
  selectedCommitShas: [],
  commitSelectionAnchor: -1,
  selectedStashRef: null,
  cpModal: {
    open: false,
    commits: [],
    sourceBranch: '',
    targetBranch: '',
    filter: '',
  },
  conflictModal: {
    open: false,
    operation: 'cherry-pick',
    trackedFiles: [],
    activeConflicts: {},
    editingFile: null,
    editingContent: '',
  },
  cloneModal: {
    open: false,
    mode: 'github',
    remoteRepos: [],
    selectedRepo: null,
  },
  historyActionModal: {
    open: false,
    type: null,
    commits: [],
    onConfirm: null,
  },
};

function getActiveRepo() {
  return appState.repositories.find((r) => r.id === appState.activeRepoId) || null;
}

function getAccountById(id) {
  if (!id) return null;
  return appState.accounts.find((a) => a.id === id) || null;
}

export { DEV_FONT_THEMES, GITHUB_THEMES, appState, getAccountById, getActiveRepo, gitState };
