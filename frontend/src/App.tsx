import { useEffect, useState } from 'react';
import { InitiativeDetail } from './InitiativeDetail';
import { Closings, Imports, Initiatives, Zycus } from './pages';
import { defaultInitiativeFilters, useData } from './hub';
import { GlobalSearch } from './GlobalSearch';
import angloLogo from './assets/anglo-american.svg';
import './styles.css';

const navigation = [
  { key: 'iniciativas', label: 'Iniciativas', icon: '▤' },
  { key: 'importacoes', label: 'Importações', icon: '↑' },
  { key: 'fechamentos', label: 'Fechamentos', icon: '▥' },
  { key: 'zycus', label: 'Acompanhamento Zycus', icon: '⇄' }
];

const route = () => window.location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);

export function App() {
  const [parts, setParts] = useState(route);
  const [filters,setFilters] = useState(defaultInitiativeFilters);
  const [searchOpen,setSearchOpen] = useState(false);
  const session = useData<{ local: boolean; roles: string[] }>('/session');
  useEffect(() => {
    const update = () => { setParts(route()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k') return;
      if (document.querySelector('dialog[open]')) return;
      event.preventDefault();
      setSearchOpen(true);
    };
    window.addEventListener('keydown',shortcut);
    return () => window.removeEventListener('keydown',shortcut);
  }, []);
  const tab = navigation.find(item => item.key === parts[0]) ?? navigation[0];
  const can = (role: string) => !!session.data?.roles.some(value => value === 'Admin' || value === role);

  return <div className="app">
    <a href="#principal" onClick={event => {event.preventDefault(); document.getElementById('principal')?.focus();}} className="skip-link">Ir para o conteúdo</a>
    <aside className="sidebar">
      <a href="#/iniciativas" className="brand" aria-label="Anglo American — Iniciativas">
        <img src={angloLogo} alt="Anglo American" width="184" height="41" />
      </a>
      <nav aria-label="Navegação principal">
        {navigation.map(item => <a key={item.key} href={`#/${item.key}`} aria-current={tab.key === item.key ? 'page' : undefined} className={tab.key === item.key ? 'nav-link active' : 'nav-link'}>
          <span aria-hidden="true" className="nav-icon">{item.icon}</span><span>{item.label}</span>
        </a>)}
      </nav>
    </aside>
    <div className="shell">
      <header className="topbar"><div className="crumb"><span>Value Delivery</span><span aria-hidden="true">/</span><strong>{tab.label}</strong></div>
        <div className="topbar-actions">
          <button className="button secondary search-trigger" type="button" onClick={() => setSearchOpen(true)}
            aria-label="Buscar no Hub" aria-keyshortcuts="Control+K Meta+K">
            <span className="magnifier" aria-hidden="true" /><span className="search-trigger-label">Buscar no Hub</span><kbd aria-hidden="true">Ctrl K</kbd>
          </button>
          <span className={session.error ? 'environment disconnected' : 'environment'}>
            <i />{session.pending ? 'Conectando' : session.data?.local ? 'Ambiente local' : session.data ? 'Ambiente corporativo' : 'Sessão indisponível'}
          </span>
        </div>
      </header>
      <main id="principal" tabIndex={-1} className="content">
        {tab.key === 'iniciativas' && (parts[1]
          ? <InitiativeDetail key={parts[1]} id={parts[1]} tab={parts[2]} canEdit={can('Buyer')} canReview={can('Finance')} canZycus={can('Zycus')} />
          : <Initiatives canEdit={can('Buyer')} filters={filters} changeFilters={next => setFilters(current => ({ ...current, ...next }))} />)}
        {tab.key === 'importacoes' && <Imports canCommercial={can('Buyer')} canSpend={can('BI')} />}
        {tab.key === 'fechamentos' && <Closings canPublish={can('Finance')} canHandoff={can('Finance') || can('Zycus')} />}
        {tab.key === 'zycus' && <Zycus />}
      </main>
    </div>
    {searchOpen && <GlobalSearch destinations={navigation} close={() => setSearchOpen(false)} />}
  </div>;
}
