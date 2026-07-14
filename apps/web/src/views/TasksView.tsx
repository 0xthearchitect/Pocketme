import { ArrowLeft, ArrowRight, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { realtime } from '../ws';

type Status = 'todo' | 'doing' | 'done';

interface Task {
  id: string;
  title: string;
  description: string;
  status: Status;
  due_date: string | null;
}

const COLUMNS: { status: Status; label: string }[] = [
  { status: 'todo', label: 'Por fazer' },
  { status: 'doing', label: 'Em curso' },
  { status: 'done', label: 'Concluídas' },
];

const ORDER: Status[] = ['todo', 'doing', 'done'];

export function TasksView(): JSX.Element {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');

  const load = async (): Promise<void> => setTasks(await api<Task[]>('GET', '/tasks'));

  useEffect(() => {
    void load();
  }, []);

  useEffect(
    () =>
      realtime.on((event) => {
        if (event.type === 'task.created' || event.type === 'task.updated') void load();
      }),
    [],
  );

  const create = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    try {
      await api('POST', '/tasks', { title });
      setTitle('');
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const move = async (task: Task, direction: 1 | -1): Promise<void> => {
    const next = ORDER[ORDER.indexOf(task.status) + direction];
    if (!next) return;
    await api('PATCH', `/tasks/${task.id}`, { status: next });
    await load();
  };

  const remove = async (task: Task): Promise<void> => {
    if (!confirm(`Apagar a tarefa "${task.title}"?`)) return;
    await api('DELETE', `/tasks/${task.id}`);
    await load();
  };

  return (
    <div>
      <form className="row" style={{ marginBottom: 16, maxWidth: 480 }} onSubmit={(event) => void create(event)}>
        <input
          className="input"
          placeholder="Nova tarefa…"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          aria-label="Título da nova tarefa"
          required
        />
        <button type="submit" className="btn primary icon" aria-label="Criar tarefa">
          <Plus size={16} />
        </button>
      </form>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="kanban">
        {COLUMNS.map((column) => {
          const items = tasks.filter((task) => task.status === column.status);
          return (
            <section key={column.status} className="col" aria-label={column.label}>
              <h3>
                {column.label} <span>{items.length}</span>
              </h3>
              {items.map((task) => (
                <div key={task.id} className="task-card">
                  <div className="title">{task.title}</div>
                  {task.description && (
                    <div style={{ color: 'var(--text-dim)', fontSize: 13 }}>{task.description}</div>
                  )}
                  <div className="actions">
                    <button
                      type="button"
                      className="btn ghost icon"
                      onClick={() => void move(task, -1)}
                      disabled={task.status === 'todo'}
                      aria-label="Mover para trás"
                    >
                      <ArrowLeft size={14} />
                    </button>
                    <button
                      type="button"
                      className="btn ghost icon"
                      onClick={() => void move(task, 1)}
                      disabled={task.status === 'done'}
                      aria-label="Mover para a frente"
                    >
                      <ArrowRight size={14} />
                    </button>
                    <button
                      type="button"
                      className="btn ghost icon danger"
                      onClick={() => void remove(task)}
                      aria-label="Apagar tarefa"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
              {items.length === 0 && <p className="empty-state">Vazio</p>}
            </section>
          );
        })}
      </div>
    </div>
  );
}
