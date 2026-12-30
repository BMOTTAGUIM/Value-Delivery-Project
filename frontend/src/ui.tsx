import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { statusLabels } from './hub';

export function ErrorMessage({ message }: { message?: string }) {
  return message ? <p className="feedback error" role="alert">{message}</p> : null;
}

export function Status({ value }: { value: string }) {
  return <span className={`status status-${value}`}><i />{statusLabels[value] ?? value}</span>;
}

export function Field({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  return <label className={wide ? 'field field-wide' : 'field'}><span>{label}</span>{children}</label>;
}

export function Options({ options }: { options: Record<string,string> }) {
  return <>{Object.entries(options).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</>;
}

export function Blank({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="blank"><span className="blank-icon" aria-hidden="true">▤</span><strong>{title}</strong>{children && <p>{children}</p>}{action}</div>;
}

export function Header({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return <header className="page-heading"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>{actions && <div className="actions">{actions}</div>}</header>;
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const node = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    node.current?.showModal();
  }, []);
  function dismiss() {
    node.current?.close();
    onClose();
  }
  return <dialog ref={node} aria-label={title} onCancel={event => { event.preventDefault(); dismiss(); }}>
    <div className="modal-title"><h2>{title}</h2><button className="icon-button" type="button" onClick={dismiss} aria-label="Fechar">×</button></div>
    {children}
  </dialog>;
}

export function useAction(reload?: () => void) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  async function run(action: () => Promise<unknown>) {
    if (pending) return;
    setPending(true);
    setError(undefined);
    try {
      await action();
      reload?.();
      return true;
    } catch (cause) {
      setError((cause as Error).message);
      return false;
    } finally {
      setPending(false);
    }
  }
  return { pending, error, run };
}

export function fields(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  return (key: string) => String(form.get(key) ?? '').trim();
}
