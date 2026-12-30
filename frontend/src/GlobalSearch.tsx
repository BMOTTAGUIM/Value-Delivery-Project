import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { initiativeCode, useData, useDebouncedValue, type InitiativeList } from './hub';
import { ErrorMessage, Modal } from './ui';

type Destination = { key: string; label: string; icon: string };
type Option = { key: string; label: string; icon: string; href: string; detail?: string };
const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');

export function GlobalSearch({ destinations, close }: { destinations: readonly Destination[]; close: () => void }) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string>();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const term = query.trim();
  const delayed = useDebouncedValue(term);
  const result = useData<InitiativeList>(delayed.length === 1 ? null :
    '/initiatives?' + new URLSearchParams({ q: delayed, sort: 'updated' }));
  const modules: Option[] = destinations.filter(item => normalize(item.label).includes(normalize(term)))
    .map(item => ({ ...item, href: '#/' + item.key }));
  const initiatives: Option[] = (term === delayed ? result.data?.records ?? [] : []).slice(0, 6).map(item => ({
    key: item.id, label: item.title, icon: '▤', href: '#/iniciativas/' + item.id,
    detail: [initiativeCode(item.number),item.zycusCode,item.buyer].filter(Boolean).join(' · ')
  }));
  const options = [...modules,...initiatives];
  const activeIndex = Math.max(0,options.findIndex(option => option.key === selected));
  const active = options[activeIndex];

  useEffect(() => { input.current?.focus(); }, []);

  useEffect(() => {
    if (selected) document.getElementById(listId + '-' + selected)?.scrollIntoView({ block: 'nearest' });
  }, [listId,selected]);

  function go(option: Option) {
    close();
    window.location.hash = option.href;
  }

  function navigate(event: KeyboardEvent<HTMLInputElement>) {
    if (!active) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setSelected(options[(activeIndex + step + options.length) % options.length].key);
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      go(active);
    }
  }

  const render = (items: Option[]) => items.map(option => <button type="button" key={option.key}
    id={listId + '-' + option.key} role="option" aria-selected={active?.key === option.key} tabIndex={-1}
    className="palette-option" onClick={() => go(option)}>
    <span className="palette-icon" aria-hidden="true">{option.icon}</span>
    <span className="palette-text"><strong>{option.label}</strong>{option.detail && <small>{option.detail}</small>}</span>
    <span className="palette-arrow" aria-hidden="true">↗</span>
  </button>);

  return <Modal title="Buscar no Hub" onClose={close}>
    <div className="palette">
      <div className="search palette-input">
        <span className="magnifier" aria-hidden="true" />
        <input ref={input} role="combobox" inputMode="search" enterKeyHint="search" aria-label="Buscar módulos ou iniciativas" placeholder="Iniciativa, código Zycus ou módulo"
          aria-expanded="true" aria-controls={listId} aria-autocomplete="list" maxLength={120}
          aria-activedescendant={active ? listId + '-' + active.key : undefined}
          value={query} onChange={event => { setQuery(event.target.value); setSelected(undefined); }} onKeyDown={navigate} />
      </div>
      <div id={listId} className="palette-results" role="listbox" aria-label="Resultados da busca global">
        {!!modules.length && <div role="group" aria-label="Módulos"><p className="palette-label" aria-hidden="true">Módulos</p>{render(modules)}</div>}
        {!!initiatives.length && <div role="group" aria-label={term ? 'Iniciativas encontradas' : 'Iniciativas recentes'}>
          <p className="palette-label" aria-hidden="true">{term ? 'Iniciativas' : 'Iniciativas recentes'}</p>{render(initiatives)}
        </div>}
      </div>
      {term.length === 1 && <p className="palette-message">Digite mais um caractere para buscar iniciativas.</p>}
      {term.length !== 1 && (term !== delayed || result.pending) && <p className="palette-message" role="status">Buscando iniciativas…</p>}
      {!options.length && term.length >= 2 && term === delayed && !result.pending && !result.error &&
        <p className="palette-message" role="status">Nenhum resultado encontrado.</p>}
      <ErrorMessage message={term === delayed ? result.error : undefined} />
      <div className="palette-footer"><span><kbd>↑</kbd> <kbd>↓</kbd> navegar</span><span><kbd>Enter</kbd> abrir</span><span><kbd>Esc</kbd> fechar</span></div>
    </div>
  </Modal>;
}
