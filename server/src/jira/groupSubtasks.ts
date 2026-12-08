import type { BugSubtask, WorklogEntry } from '../domain/types.js';

export interface RawWorklogEntry {
  author: { displayName: string };
  started: string;
  timeSpentSeconds: number;
  comment?: string;
}

export interface RawSubtask {
  key: string;
  summary: string;
  status: string;
  type: string;
  assignee: string | null;
  created: string;
  updated: string;
  parent?: { key: string };
  /**
   * Só presente quando `worklog` é pedido como extraField na busca (subtarefas de Implementação/Teste/Bug).
   * `worklogs` pode vir truncado (a API do Jira limita a lista embutida por issue, tipicamente a 20
   * registros) — `total` é o número real de apontamentos; ver `fillTruncatedWorklogs`.
   */
  worklog?: { worklogs: RawWorklogEntry[]; total?: number };
  /** "Artefato do bug" (customfield_10232) — só presente quando pedido como extraField na busca de Bug. */
  customfield_10232?: { value: string; id: string } | null;
  /** Rótulos (labels) da issue — só presente quando pedido como extraField na busca. */
  labels?: string[];
  /** Solicitante (reporter) da issue — só presente quando pedido como extraField na busca. Vem como
   * objeto de usuário do Jira (igual `worklog.author`), não como string já achatada. */
  reporter?: { displayName: string } | null;
}

export interface GroupedSubtasks {
  /**
   * Data (YYYY-MM-DD) de início real da Implementação de cada atividade pai: o primeiro apontamento
   * de horas numa subtarefa "Implementação", ou — enquanto não há nenhum apontamento ainda — a data
   * de criação da subtarefa "Implementação" mais antiga, como estimativa provisória.
   */
  implStartByParent: Map<string, string>;
  /** True quando a(s) subtarefa(s) "Implementação" da atividade pai estão todas "Atendida". */
  implDoneByParent: Map<string, boolean>;
  /** True quando a(s) subtarefa(s) "Implementação" da atividade pai estão todas "Aguardando
   * liberação para testes" — usado pra exibir o status "Em code review" na listagem. */
  implAwaitingCodeReviewByParent: Map<string, boolean>;
  /** Data (YYYY-MM-DD) mais recente de atualização das subtarefas "Implementação" — usada como data em
   * que o dev disponibilizou o trabalho para teste, quando `implDoneByParent` é true. */
  implDoneDateByParent: Map<string, string>;
  /** True quando a(s) subtarefa(s) "Teste" da atividade pai estão todas "Atendida". */
  testDoneByParent: Map<string, boolean>;
  /** Data (YYYY-MM-DD) mais recente de atualização das subtarefas "Teste" já atendidas — usada como data de entrega quando a story ainda não foi formalmente concluída. */
  testDoneDateByParent: Map<string, string>;
  /** Soma das horas apontadas (worklog) nas subtarefas de Implementação/Teste de cada atividade pai. */
  implLoggedHoursByParent: Map<string, number>;
  testLoggedHoursByParent: Map<string, number>;
  /** Todos os apontamentos (Implementação + Teste), por atividade pai, ordenados por data. */
  worklogEntriesByParent: Map<string, WorklogEntry[]>;
  bugsByParent: Map<string, BugSubtask[]>;
  /** Responsável (assignee) da subtarefa "Teste" — usado como testador de fallback quando o campo "testador" da story ainda não foi preenchido. */
  testerByParent: Map<string, string>;
  /** Responsável (assignee) da subtarefa "Implementação" — é sempre o Dev exibido da atividade; sem essa subtarefa ainda, não há entrada aqui. */
  developerByParent: Map<string, string>;
  /** Chaves de todas as subtarefas "Implementação" de cada atividade pai, na ordem em que aparecem na busca. */
  implSubtaskKeysByParent: Map<string, string[]>;
}

function dateOnly(isoDateTime: string): string {
  return isoDateTime.slice(0, 10);
}

function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

function isResolvedStatus(status: string): boolean {
  return normalize(status) === 'atendida';
}

function isAwaitingCodeReviewStatus(status: string): boolean {
  return normalize(status) === 'aguardando liberacao para testes';
}

/**
 * Apontamentos de 5 minutos ou menos são ruído (ex.: clique acidental no botão de log de horas do
 * Jira) — não contam para hora nenhuma nem entram na timeline, em nenhuma subtarefa.
 */
const NEGLIGIBLE_WORKLOG_SECONDS = 5 * 60;

function isNegligibleWorklog(worklog: RawWorklogEntry): boolean {
  return worklog.timeSpentSeconds <= NEGLIGIBLE_WORKLOG_SECONDS;
}

/**
 * Alguns comentários de apontamento chegam do Jira com acentos como sequência de escape literal
 * (`\uXXXX` como texto mesmo, não o caractere), provavelmente de alguma automação que serializou o
 * corpo da requisição duas vezes ao publicar o comentário. Decodifica de volta pro caractere real;
 * sem nenhuma ocorrência o texto sai idêntico.
 */
function decodeLiteralUnicodeEscapes(text: string): string {
  return text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

/** Agrupa subtarefas (Implementação/Teste/Bug) buscadas em lote pela atividade (Story) pai. */
export function groupSubtasks(subtasks: RawSubtask[], baseUrl = ''): GroupedSubtasks {
  const implStartByParent = new Map<string, string>();
  const implStatusesByParent = new Map<string, string[]>();
  const implUpdatedByParent = new Map<string, string>();
  const testStatusesByParent = new Map<string, string[]>();
  const testUpdatedByParent = new Map<string, string>();
  const implLoggedSecondsByParent = new Map<string, number>();
  const testLoggedSecondsByParent = new Map<string, number>();
  const worklogEntriesByParent = new Map<string, WorklogEntry[]>();
  const bugsByParent = new Map<string, BugSubtask[]>();
  const testerByParent = new Map<string, string>();
  const developerByParent = new Map<string, string>();
  const implSubtaskKeysByParent = new Map<string, string[]>();

  function addWorklogs(subtask: RawSubtask, parentKey: string, subtaskType: 'Implementação' | 'Teste', secondsByParent: Map<string, number>) {
    const entries = (subtask.worklog?.worklogs ?? []).filter((worklog) => !isNegligibleWorklog(worklog));
    let totalSeconds = secondsByParent.get(parentKey) ?? 0;
    const list = worklogEntriesByParent.get(parentKey) ?? [];
    for (const worklog of entries) {
      totalSeconds += worklog.timeSpentSeconds;
      list.push({
        subtaskType,
        author: worklog.author.displayName,
        date: dateOnly(worklog.started),
        hours: worklog.timeSpentSeconds / 3600,
        comment: worklog.comment ? decodeLiteralUnicodeEscapes(worklog.comment) : null,
      });
    }
    secondsByParent.set(parentKey, totalSeconds);
    worklogEntriesByParent.set(parentKey, list);
  }

  for (const subtask of subtasks) {
    const parentKey = subtask.parent?.key;
    if (!parentKey) continue;

    if (subtask.type === 'Implementação') {
      // Sem responsável ainda, a subtarefa é só um registro criado por automação/planejamento —
      // não indica que o trabalho de fato vai começar em breve. A data de criação só vira estimativa
      // provisória de início depois que alguém for designado (ou, abaixo, se já houver apontamento).
      if (subtask.assignee) {
        const startDate = dateOnly(subtask.created);
        const current = implStartByParent.get(parentKey);
        if (!current || startDate < current) {
          implStartByParent.set(parentKey, startDate);
        }
      }
      const statuses = implStatusesByParent.get(parentKey) ?? [];
      statuses.push(subtask.status);
      implStatusesByParent.set(parentKey, statuses);
      const implUpdatedDate = dateOnly(subtask.updated);
      const currentImplUpdated = implUpdatedByParent.get(parentKey);
      if (!currentImplUpdated || implUpdatedDate > currentImplUpdated) {
        implUpdatedByParent.set(parentKey, implUpdatedDate);
      }
      addWorklogs(subtask, parentKey, 'Implementação', implLoggedSecondsByParent);
      if (subtask.assignee) {
        developerByParent.set(parentKey, subtask.assignee);
      }
      const keys = implSubtaskKeysByParent.get(parentKey) ?? [];
      keys.push(subtask.key);
      implSubtaskKeysByParent.set(parentKey, keys);
    }

    if (subtask.type === 'Teste') {
      const statuses = testStatusesByParent.get(parentKey) ?? [];
      statuses.push(subtask.status);
      testStatusesByParent.set(parentKey, statuses);
      const updatedDate = dateOnly(subtask.updated);
      const current = testUpdatedByParent.get(parentKey);
      if (!current || updatedDate > current) {
        testUpdatedByParent.set(parentKey, updatedDate);
      }
      addWorklogs(subtask, parentKey, 'Teste', testLoggedSecondsByParent);
      if (subtask.assignee) {
        testerByParent.set(parentKey, subtask.assignee);
      }
    }

    if (subtask.type === 'Bug') {
      const bugWorklogEntries: WorklogEntry[] = (subtask.worklog?.worklogs ?? [])
        .filter((worklog) => !isNegligibleWorklog(worklog))
        .map((worklog) => ({
          subtaskType: 'Bug' as const,
          author: worklog.author.displayName,
          date: dateOnly(worklog.started),
          hours: worklog.timeSpentSeconds / 3600,
          comment: worklog.comment ? decodeLiteralUnicodeEscapes(worklog.comment) : null,
        }));

      const artifactValue = subtask.customfield_10232?.value;
      const artifact: BugSubtask['artifact'] =
        artifactValue === 'Requisitos' ? 'requisito' : artifactValue === 'Solução' ? 'implementacao' : null;

      const bug: BugSubtask = {
        key: subtask.key,
        title: subtask.summary,
        developer: subtask.assignee,
        status: subtask.status,
        startDate: dateOnly(subtask.created),
        endDate: dateOnly(subtask.updated),
        worklogEntries: bugWorklogEntries,
        artifact,
        labels: subtask.labels ?? [],
        url: `${baseUrl}/browse/${subtask.key}`,
        requester: subtask.reporter?.displayName ?? null,
      };
      const list = bugsByParent.get(parentKey) ?? [];
      list.push(bug);
      bugsByParent.set(parentKey, list);

      // Também entram na lista geral de apontamentos (tooltip da atividade) — a classificação em
      // horas de Implementação/Teste acontece depois, em mapActivity, por quem apontou.
      const allEntries = worklogEntriesByParent.get(parentKey) ?? [];
      allEntries.push(...bugWorklogEntries);
      worklogEntriesByParent.set(parentKey, allEntries);
    }
  }

  const implDoneByParent = new Map<string, boolean>();
  for (const [parentKey, statuses] of implStatusesByParent) {
    implDoneByParent.set(parentKey, statuses.every(isResolvedStatus));
  }

  const implAwaitingCodeReviewByParent = new Map<string, boolean>();
  for (const [parentKey, statuses] of implStatusesByParent) {
    implAwaitingCodeReviewByParent.set(parentKey, statuses.every(isAwaitingCodeReviewStatus));
  }

  const testDoneByParent = new Map<string, boolean>();
  for (const [parentKey, statuses] of testStatusesByParent) {
    testDoneByParent.set(parentKey, statuses.every(isResolvedStatus));
  }

  const implLoggedHoursByParent = new Map<string, number>();
  for (const [parentKey, seconds] of implLoggedSecondsByParent) {
    implLoggedHoursByParent.set(parentKey, seconds / 3600);
  }

  const testLoggedHoursByParent = new Map<string, number>();
  for (const [parentKey, seconds] of testLoggedSecondsByParent) {
    testLoggedHoursByParent.set(parentKey, seconds / 3600);
  }

  for (const list of worklogEntriesByParent.values()) {
    list.sort((a, b) => a.date.localeCompare(b.date));
  }

  // O início real do trabalho é o primeiro apontamento de horas na Implementação, não a data de
  // criação da subtarefa — ela costuma ser criada bem antes de alguém de fato começar a codar.
  // Enquanto não há nenhum apontamento ainda, mantém a data de criação como estimativa provisória.
  // Pelo mesmo motivo, o fim do trabalho é o último apontamento, não o campo "updated" da subtarefa —
  // editar um apontamento antigo (corrigir comentário/horas) bate esse campo pra hoje sem refletir
  // trabalho novo. Enquanto não há apontamento, mantém o "updated" da subtarefa como estimativa.
  for (const [parentKey, list] of worklogEntriesByParent) {
    const implEntries = list.filter((entry) => entry.subtaskType === 'Implementação');
    if (implEntries.length > 0) {
      implStartByParent.set(parentKey, implEntries[0].date);
      implUpdatedByParent.set(parentKey, implEntries[implEntries.length - 1].date);
    }
  }

  return {
    implStartByParent,
    implDoneByParent,
    implAwaitingCodeReviewByParent,
    implDoneDateByParent: implUpdatedByParent,
    testDoneByParent,
    testDoneDateByParent: testUpdatedByParent,
    implLoggedHoursByParent,
    testLoggedHoursByParent,
    worklogEntriesByParent,
    bugsByParent,
    testerByParent,
    developerByParent,
    implSubtaskKeysByParent,
  };
}
