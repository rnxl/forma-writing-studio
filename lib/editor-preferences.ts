export type EditorPreferences = {
  fontSize: number;
  fontFamily: 'sans' | 'serif' | 'mono';
  density: 'comfortable' | 'compact';
  accent: 'graphite' | 'sage' | 'blue' | 'violet';
  showInsights: boolean;
  focusMode: boolean;
};

export const EDITOR_PREFERENCES_KEY = 'forma-editor-preferences-v1';
export const defaultEditorPreferences: EditorPreferences = {
  fontSize: 15,
  fontFamily: 'sans',
  density: 'comfortable',
  accent: 'graphite',
  showInsights: false,
  focusMode: false,
};
export const editorFontStacks = {
  sans: 'Arial, Helvetica, sans-serif',
  serif: 'Georgia, Cambria, serif',
  mono: 'Consolas, "Courier New", monospace',
} as const;

export function normalizeEditorPreferences(value: unknown): EditorPreferences {
  const raw = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
  return {
    fontSize: typeof raw.fontSize === 'number' && Number.isFinite(raw.fontSize)
      ? Math.max(13, Math.min(20, Math.round(raw.fontSize))) : defaultEditorPreferences.fontSize,
    fontFamily: raw.fontFamily === 'serif' || raw.fontFamily === 'mono' ? raw.fontFamily : 'sans',
    density: raw.density === 'compact' ? 'compact' : 'comfortable',
    accent: raw.accent === 'sage' || raw.accent === 'blue' || raw.accent === 'violet'
      ? raw.accent : 'graphite',
    showInsights: typeof raw.showInsights === 'boolean' ? raw.showInsights : false,
    focusMode: typeof raw.focusMode === 'boolean' ? raw.focusMode : false,
  };
}
