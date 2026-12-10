/**
 * Every keyboard shortcut the app answers to, for the `?` sheet (`HelpSheet.tsx`). The keys are the
 * ones the code binds: the command registry's (`commands/CommandPalette.tsx`,
 * `commands/EditorCommands.tsx`, `AppCommands.tsx`) and the panels' own key handlers
 * (`@wirehub/editor-react`: the connection list in `panels/Inspector.tsx`, the pad map in
 * `panels/PadMapArt.tsx`, the canvas). Keep it in step when a binding changes.
 */

export interface ShortcutGroup {
  title: string;
  keys: readonly { keys: string; what: string }[];
}

export const SHORTCUTS: readonly ShortcutGroup[] = [
  {
    title: 'Anywhere',
    keys: [
      { keys: 'Ctrl K', what: 'Search, open and run commands' },
      { keys: '?', what: 'Shortcuts and glossary' },
      { keys: 'Esc', what: 'Close a dialog, menu or side panel' },
    ],
  },
  {
    title: 'Design editor',
    keys: [
      { keys: 'Ctrl S', what: 'Save' },
      { keys: 'Ctrl Z', what: 'Undo' },
      { keys: 'Ctrl Shift Z / Ctrl Y', what: 'Redo' },
      { keys: 'V', what: 'Select tool' },
      { keys: 'H', what: 'Pan tool' },
      { keys: 'Shift A', what: 'Auto-arrange the canvas' },
      { keys: 'Shift 1', what: 'Fit view' },
      { keys: '/', what: 'Find a pin' },
      { keys: 'Delete', what: 'Remove the selection' },
    ],
  },
  {
    title: 'Connection list',
    keys: [
      { keys: '↑ ↓ Home End', what: 'Move between rows' },
      { keys: 'Enter / F2 / E', what: 'Edit the row’s ends' },
      { keys: 'N', what: 'New joint' },
      { keys: 'Delete', what: 'Remove the joint' },
    ],
  },
  {
    title: 'Board pads',
    keys: [
      { keys: 'N / P', what: 'Next or previous pad to check' },
      { keys: 'J K / arrows', what: 'Next or previous pad' },
    ],
  },
  {
    title: 'Tables and tabs',
    keys: [
      { keys: '↑ ↓', what: 'Move between rows' },
      { keys: 'Enter', what: 'Open the row' },
      { keys: '← →', what: 'Switch tab' },
    ],
  },
];
