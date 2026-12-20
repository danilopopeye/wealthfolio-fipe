import { useEffect, useState } from 'react';
import type { AddonContext } from '@wealthfolio/addon-sdk';
import { Button, Card, CardContent } from '@wealthfolio/ui';
import { PENDING_KEY, STARTUP_KEY, readTaskCount, runBackgroundTask, type TaskCount } from '../lib/backgroundTask';

const PENDING_TASK_MS = 20_000;

const formatCount = (count: TaskCount | null) => (count ? String(count.runs) : 'lendo...');

/**
 * Phase 0 proof of concept: shows that a pinned addon can register its route at
 * run time and keep working after enable() has resolved. Startup and pending
 * writes are counted separately, so disabling the addon can be tested against
 * the pending counter alone.
 */
export function PocPage({ ctx, signal }: { ctx: AddonContext; signal: AbortSignal }) {
  const [startup, setStartup] = useState<TaskCount | null>(null);
  const [pending, setPending] = useState<TaskCount | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = async () => {
    try {
      const [startupCount, pendingCount] = await Promise.all([
        readTaskCount(ctx, STARTUP_KEY),
        readTaskCount(ctx, PENDING_KEY),
      ]);
      setStartup(startupCount);
      setPending(pendingCount);
      setError(null);
    } catch (cause) {
      setError(String(cause));
    }
  };

  useEffect(() => {
    void refresh();
    // The context and signal live as long as the addon runtime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const runPendingTask = async () => {
    await runBackgroundTask(ctx, signal, PENDING_KEY, PENDING_TASK_MS);
    await refresh();
  };

  return (
    <div className="p-6">
      <Card>
        <CardContent className="space-y-4 p-6">
          <h1 className="text-2xl font-semibold">Veículos FIPE</h1>
          <p className="text-muted-foreground">
            Prova de conceito da fase 0: addon sem <code>contributes</code>, rota registrada em tempo de execução e
            tarefa em segundo plano depois de <code>enable()</code>.
          </p>
          <p>Arranques do addon (uma escrita por enable): {formatCount(startup)}</p>
          <p>
            Tarefas pendentes gravadas: {formatCount(pending)}
            {pending?.lastRunAt ? ` (última em ${pending.lastRunAt})` : ''}
          </p>
          {error && <p className="text-sm text-destructive">Erro ao ler o armazenamento: {error}</p>}
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => void refresh()}>
              Reler armazenamento
            </Button>
            <Button onClick={() => void runPendingTask()}>Tarefa pendente (20 s)</Button>
          </div>
          <p className="text-sm text-muted-foreground">
            Teste de desativação, em uma única aba: anote o número de tarefas pendentes, clique em "Tarefa pendente",
            vá em Settings → Addons nesta mesma aba, desabilite o addon dentro de 20 segundos, espere 20 segundos e
            reabilite. As tarefas pendentes devem continuar iguais; só os arranques sobem em um. Em outra aba o addon
            continua rodando até ela recarregar: é comportamento do host.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
