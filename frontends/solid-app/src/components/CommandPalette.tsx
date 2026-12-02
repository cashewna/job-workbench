import { For, createEffect, createMemo, createSignal } from 'solid-js';
import type { JobRecord, ResumeFile, WorkbenchApiClient } from '@job-workbench/api-client';
import { useDialogFocus } from '../utils/dialogFocus.ts';

export type ThemePalette = 'ayu-light' | 'ayu-mirage' | 'ayu-dark';

interface CommandPaletteProps {
  client: WorkbenchApiClient;
  jobs: JobRecord[];
  resumes: ResumeFile[];
  theme: ThemePalette;
  onClose: () => void;
  onSelectJob: (job: JobRecord) => void;
  onSelectView: (view: 'queue' | 'analytics') => void;
  onScrape: () => void;
  onAddJob: () => void;
  onEffort: () => void;
  onSettings: () => void;
  onGlossary: () => void;
  onSelectTheme: (palette: ThemePalette) => void;
  onResetFilters: () => void;
}

interface PaletteItem {
  id: string;
  label: string;
  meta: string;
  run: () => void;
}

export function CommandPalette(props: CommandPaletteProps) {
  const [query, setQuery] = createSignal('');
  const [activeIndex, setActiveIndex] = createSignal(0);
  let dialogRef: HTMLDivElement | undefined;
  let inputRef: HTMLInputElement | undefined;

  useDialogFocus(() => dialogRef, { initialFocus: () => inputRef });

  const actionItems = createMemo<PaletteItem[]>(() => [
    {
      id: 'cmd-view-queue',
      label: 'View: Triage Queue',
      meta: 'View',
      run: () => {
        props.onSelectView('queue');
        props.onClose();
      },
    },
    {
      id: 'cmd-view-analytics',
      label: 'View: Applications & Analytics',
      meta: 'View',
      run: () => {
        props.onSelectView('analytics');
        props.onClose();
      },
    },
    {
      id: 'cmd-add-job',
      label: 'Add Job / SEEK Lookup',
      meta: 'Action',
      run: () => {
        props.onClose();
        props.onAddJob();
      },
    },
    {
      id: 'cmd-scrape',
      label: 'Scrape SEEK (12 keywords)',
      meta: 'Action',
      run: () => {
        props.onClose();
        props.onScrape();
      },
    },
    {
      id: 'cmd-effort',
      label: 'Open Effort Report & Typst PDF',
      meta: 'Report',
      run: () => {
        props.onClose();
        props.onEffort();
      },
    },
    {
      id: 'cmd-settings',
      label: 'Profile & Rubric Settings',
      meta: 'Settings',
      run: () => {
        props.onClose();
        props.onSettings();
      },
    },
    {
      id: 'cmd-glossary',
      label: 'Open Glossary & Definitions (?)',
      meta: 'Help',
      run: () => {
        props.onClose();
        props.onGlossary();
      },
    },
    {
      id: 'cmd-theme-light',
      label: 'Theme: Ayu Light',
      meta: props.theme === 'ayu-light' ? 'Active' : 'Theme',
      run: () => {
        props.onSelectTheme('ayu-light');
        props.onClose();
      },
    },
    {
      id: 'cmd-theme-mirage',
      label: 'Theme: Ayu Mirage',
      meta: props.theme === 'ayu-mirage' ? 'Active' : 'Theme',
      run: () => {
        props.onSelectTheme('ayu-mirage');
        props.onClose();
      },
    },
    {
      id: 'cmd-theme-dark',
      label: 'Theme: Ayu Dark',
      meta: props.theme === 'ayu-dark' ? 'Active' : 'Theme',
      run: () => {
        props.onSelectTheme('ayu-dark');
        props.onClose();
      },
    },
    {
      id: 'cmd-reset',
      label: 'Reset All Queue Filters',
      meta: 'Filters',
      run: () => {
        props.onResetFilters();
        props.onClose();
      },
    },
    ...props.resumes.map((r) => ({
      id: `cmd-resume-${r.key}`,
      label: `Open Resume: ${r.key} (${r.file})`,
      meta: r.exists ? 'PDF Ready' : 'Missing',
      run: () => {
        window.open(props.client.resumeUrl(r.file), '_blank', 'noreferrer');
        props.onClose();
      },
    })),
  ]);

  const filtered = createMemo(() => {
    const q = query().trim().toLowerCase();
    const actions = actionItems().filter(
      (item) => !q || item.label.toLowerCase().includes(q) || item.meta.toLowerCase().includes(q),
    );
    const matchingJobs: PaletteItem[] = props.jobs
      .filter(
        (j) =>
          !q ||
          j.role.toLowerCase().includes(q) ||
          j.company.toLowerCase().includes(q) ||
          j.location.toLowerCase().includes(q),
      )
      .slice(0, 12)
      .map((j) => ({
        id: `job-${j.id}`,
        label: `${j.role} — ${j.company}`,
        meta: `${j.rating.toFixed(1)} · ${j.triageStatus}`,
        run: () => {
          props.onSelectJob(j);
          props.onClose();
        },
      }));
    return [...actions, ...matchingJobs];
  });

  createEffect(
    () => filtered().length,
    (len) => {
      if (activeIndex() >= len) setActiveIndex(Math.max(0, len - 1));
    },
  );

  function handleKeyDown(e: KeyboardEvent) {
    const items = filtered();
    if (e.key === 'Escape') {
      e.preventDefault();
      props.onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (items.length > 0) setActiveIndex((i) => (i + 1) % items.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length > 0) setActiveIndex((i) => (i - 1 + items.length) % items.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      items[activeIndex()]?.run();
    }
  }

  return (
    <div
      class="modal-backdrop"
      data-testid="command-palette-backdrop"
      onClick={(e) => e.target === e.currentTarget && props.onClose()}
    >
      <div
        ref={dialogRef}
        class="cmd-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Command Palette"
        data-testid="command-palette"
        onKeyDown={handleKeyDown}
      >
        <div class="cmd-input-wrap">
          <input
            ref={inputRef}
            type="text"
            class="cmd-input"
            placeholder="Jump to job, open resume PDF, or run action..."
            value={query()}
            onInput={(e) => {
              setQuery(e.currentTarget.value);
              setActiveIndex(0);
            }}
          />
          <button type="button" class="btn btn-xs" onClick={() => props.onClose()}>
            Esc
          </button>
        </div>
        <div class="cmd-list">
          <div class="cmd-group-label">Commands &amp; Jobs ({filtered().length})</div>
          <For each={filtered()}>
            {(item, idx) => (
              <button
                type="button"
                class={`cmd-item${idx() === activeIndex() ? ' active' : ''}`}
                onMouseEnter={() => setActiveIndex(idx())}
                onClick={() => item.run()}
              >
                <span style={{ overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
                  {item.label}
                </span>
                <span class="cmd-item-meta">{item.meta}</span>
              </button>
            )}
          </For>
        </div>
      </div>
    </div>
  );
}
