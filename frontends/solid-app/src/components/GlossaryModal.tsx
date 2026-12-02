import { For, Show, createMemo, createSignal } from 'solid-js';
import {
  GLOSSARY_CATEGORIES,
  GLOSSARY_ENTRIES,
  filterGlossaryEntries,
  type GlossaryCategory,
} from '../glossary.ts';
import { useDialogFocus } from '../utils/dialogFocus.ts';

interface GlossaryModalProps {
  onClose: () => void;
}

export function GlossaryModal(props: GlossaryModalProps) {
  const [query, setQuery] = createSignal('');
  const [category, setCategory] = createSignal<'all' | GlossaryCategory>('all');
  let dialogRef: HTMLDivElement | undefined;
  let searchRef: HTMLInputElement | undefined;

  useDialogFocus(() => dialogRef, { initialFocus: () => searchRef });

  const filtered = createMemo(() =>
    filterGlossaryEntries(GLOSSARY_ENTRIES, query(), category()),
  );

  return (
    <div class="modal-backdrop" onClick={(e) => e.target === e.currentTarget && props.onClose()}>
      <div
        ref={dialogRef}
        class="modal glossary-modal"
        data-testid="modal-glossary"
        role="dialog"
        aria-modal="true"
        aria-label="Glossary and Definitions"
      >
        <div class="modal-head">
          <div>
            <h2>Glossary &amp; Definitions</h2>
            <p>
              Plain-English meanings for scoring flags, pipeline statuses, and acronyms used across
              Job Workbench.
            </p>
          </div>
          <button type="button" class="btn" onClick={() => props.onClose()}>
            Close
          </button>
        </div>

        <div class="modal-body">
          <div class="glossary-controls">
            <input
              ref={searchRef}
              type="search"
              class="input glossary-search"
              data-testid="glossary-search"
              placeholder="Search terms, acronyms (JD Intel, licence, OA)..."
              value={query()}
              onInput={(e) => setQuery(e.currentTarget.value)}
            />
            <div class="seg-subtabs" role="tablist" aria-label="Glossary categories">
              <For each={GLOSSARY_CATEGORIES}>
                {(cat) => (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={category() === cat.id ? 'true' : 'false'}
                    class={`seg-subtab${category() === cat.id ? ' active' : ''}`}
                    onClick={() => setCategory(cat.id)}
                  >
                    {cat.label}
                  </button>
                )}
              </For>
            </div>
          </div>

          <Show
            when={filtered().length > 0}
            fallback={
              <div class="glossary-empty">
                No matching terms found for "{query().trim()}".
              </div>
            }
          >
            <div class="glossary-list" data-testid="glossary-list">
              <For each={filtered()}>
                {(entry) => (
                  <article class="glossary-item" data-testid={`glossary-item-${entry.id}`}>
                    <div class="glossary-item-head">
                      <div class="glossary-term-group">
                        <strong class="glossary-term">{entry.term}</strong>
                        <Show when={entry.aka && entry.aka.length > 0}>
                          <span class="glossary-aka">{entry.aka!.join(' · ')}</span>
                        </Show>
                      </div>
                      <span class="glossary-where">{entry.where}</span>
                    </div>
                    <p class="glossary-summary">{entry.summary}</p>
                  </article>
                )}
              </For>
            </div>
          </Show>
        </div>

        <div class="modal-foot">
          <span class="group-label">
            Showing {filtered().length} of {GLOSSARY_ENTRIES.length} terms · Press ? anywhere to
            open
          </span>
          <div class="btn-row">
            <button type="button" class="btn btn-primary" onClick={() => props.onClose()}>
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
