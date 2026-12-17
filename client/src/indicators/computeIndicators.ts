import type { Activity, SprintInfo } from '../types.js';
import { listBusinessDays } from '../businessDays.js';

export interface Kpis {
  totalActivities: number;
  totalStoryPoints: number;
  doneCount: number;
  atRiskCount: number;
  carriedCount: number;
  inProgressOnTimeCount: number;
  openBugsCount: number;
  /** Dentre todos os bugs (qualquer artefato), os com status "Não atendida" (rejeitados). */
  bugsRejeitadosCount: number;
  bugsPerActivity: number;
  /** Bugs cujo "Artefato do bug" (Jira) é Requisito — gerados no requisito/produto. */
  bugsRequisitoCount: number;
  /** Bugs cujo "Artefato do bug" (Jira) é Solução — gerados na implementação/dev. */
  bugsImplementacaoCount: number;
  /** Dentre os de requisito, os com status "Não atendida" (rejeitados). */
  bugsRequisitoRejeitadosCount: number;
  /** Dentre os de implementação, os com status "Não atendida" (rejeitados). */
  bugsImplementacaoRejeitadosCount: number;
  /** Bugs ainda não começados a corrigir — status "Disponível para correção". */
  bugsEmAnaliseCount: number;
  /** Bugs já em correção ou além — "Em correção", "Disponível para testes" ou "Em testes" (exclui os já encerrados, Atendida/Não atendida). */
  bugsEmCorrecaoCount: number;
  /** Bugs encerrados — status "Atendida" ou "Não atendida". `bugsEmAnaliseCount + bugsEmCorrecaoCount + bugsCorrigidosCount === openBugsCount`. */
  bugsCorrigidosCount: number;
  /** Atividades que entraram na sprint atual depois que ela já tinha começado (exclui herdadas). */
  addedLateCount: number;
  /** Soma dos Story Points dessas atividades; null vira 0 na soma. */
  addedLateStoryPoints: number;
}

export function computeKpis(activities: Activity[], _today: string): Kpis {
  const totalActivities = activities.length;
  const totalStoryPoints = sum(activities.map((a) => a.storyPoints ?? 0));
  const doneCount = count(activities, isCompleted);
  const atRiskCount = count(activities, (a) => a.isOverdue);
  const carriedCount = count(activities, (a) => a.isCarried);
  const inProgressOnTimeCount = count(activities, (a) => !isCompleted(a) && !a.isOverdue);
  const openBugsCount = sum(activities.map((a) => a.bugs.length));
  const allBugs = activities.flatMap((a) => a.bugs);
  const bugsRejeitadosCount = allBugs.filter((b) => isRejectedBug(b.status)).length;
  const bugsRequisitoCount = allBugs.filter((b) => b.artifact === 'requisito').length;
  const bugsImplementacaoCount = allBugs.filter((b) => b.artifact === 'implementacao').length;
  const bugsRequisitoRejeitadosCount = allBugs.filter((b) => b.artifact === 'requisito' && isRejectedBug(b.status)).length;
  const bugsImplementacaoRejeitadosCount = allBugs.filter((b) => b.artifact === 'implementacao' && isRejectedBug(b.status)).length;
  const bugsEmAnaliseCount = allBugs.filter((b) => classifyBugStatusGroup(b.status) === 'analise').length;
  const bugsEmCorrecaoCount = allBugs.filter((b) => classifyBugStatusGroup(b.status) === 'correcao').length;
  const bugsCorrigidosCount = allBugs.filter((b) => classifyBugStatusGroup(b.status) === 'corrigido').length;
  const addedLate = activities.filter((a) => a.addedAfterSprintStart);

  return {
    totalActivities,
    totalStoryPoints,
    doneCount,
    atRiskCount,
    carriedCount,
    inProgressOnTimeCount,
    openBugsCount,
    bugsRejeitadosCount,
    bugsRequisitoCount,
    bugsImplementacaoCount,
    bugsRequisitoRejeitadosCount,
    bugsImplementacaoRejeitadosCount,
    bugsEmAnaliseCount,
    bugsEmCorrecaoCount,
    bugsCorrigidosCount,
    bugsPerActivity: totalActivities === 0 ? 0 : openBugsCount / totalActivities,
    addedLateCount: addedLate.length,
    addedLateStoryPoints: sum(addedLate.map((a) => a.storyPoints ?? 0)),
  };
}

export interface RealizedProductivity {
  hoursPerPf: number | null;
  /** Mesma média, olhando só as horas de Implementação sobre o PF dedicado à Implementação (fração `100 - assumedTestSharePercent`). */
  hoursPerPfImpl: number | null;
  /** Mesma média, olhando só as horas de Teste sobre o PF dedicado ao Teste (fração `assumedTestSharePercent`). */
  hoursPerPfTest: number | null;
  /**
   * % de assertividade agregado: total de horas apontadas (Implementação + Teste) / total de
   * horas estimadas (PF × horas/PF) nas tarefas concluídas. 100% = bateram exatamente; abaixo de
   * 100% superestimamos (levou menos tempo que o previsto); acima de 100% subestimamos (levou
   * mais tempo que o previsto).
   */
  accuracyPercent: number | null;
  /** Mesma % de assertividade, somando também as horas apontadas em bugs (esforço real total). */
  accuracyWithBugsPercent: number | null;
  /** % do total Implementação + Teste que foi de fato Teste, nas tarefas concluídas — compara com o assumedTestSharePercent (hoje fixo em 30%) usado para projetar a janela prevista. Bugs ficam de fora dessa conta. */
  testSharePercent: number | null;
  /** Horas/PF "estimado" exibido como referência — média dos valores configurados por sprint, ponderada pelos PFs de cada tarefa concluída (cada sprint pode ter o seu). Null sem nenhuma tarefa elegível. */
  effectiveHoursPerPf: number | null;
  sampleSize: number;
}

/**
 * Horas por PF e % de assertividade a partir das horas realmente apontadas (worklog de
 * Implementação + Teste) nas tarefas concluídas, ponderadas pelos PFs de cada uma. Indicador
 * "vivo" — muda conforme mais tarefas são concluídas e mais apontamentos são lançados.
 */
export function computeRealizedProductivity(
  activities: Activity[],
  hoursPerPfBySprintId: Record<string, number>,
  assumedTestSharePercent: number,
): RealizedProductivity {
  // Implementação + Teste "Atendida" (testDone) já é trabalho funcionalmente concluído, mesmo que
  // a story ainda esteja só "Aguardando liberação" — não faz sentido esperar o fechamento formal
  // pra contar horas que já são reais.
  const eligible = activities.filter(
    (a) => (a.isDone || a.testDone) && a.storyPoints !== null && a.storyPoints > 0 && (a.implLoggedHours !== null || a.testLoggedHours !== null),
  );
  const implSharePercent = 100 - assumedTestSharePercent;
  const totalStoryPoints = sum(eligible.map((a) => a.storyPoints ?? 0));
  const totalImplHours = sum(eligible.map((a) => a.implLoggedHours ?? 0));
  const totalTestHours = sum(eligible.map((a) => a.testLoggedHours ?? 0));
  const totalLoggedHours = totalImplHours + totalTestHours;
  const totalLoggedHoursWithBugs = totalLoggedHours + sum(eligible.map((a) => a.bugsLoggedHours ?? 0));
  // Cada atividade usa o horas/PF configurado na sua própria sprint — ao combinar sprints com
  // valores diferentes, o "estimado" vira uma média ponderada pelos PF de cada uma.
  const totalEstimatedHours = sum(eligible.map((a) => (a.storyPoints ?? 0) * (hoursPerPfBySprintId[a.sprintId] ?? 0)));
  const totalPfImpl = totalStoryPoints * (implSharePercent / 100);
  const totalPfTest = totalStoryPoints * (assumedTestSharePercent / 100);

  return {
    hoursPerPf: totalStoryPoints > 0 ? totalLoggedHours / totalStoryPoints : null,
    hoursPerPfImpl: totalPfImpl > 0 ? totalImplHours / totalPfImpl : null,
    hoursPerPfTest: totalPfTest > 0 ? totalTestHours / totalPfTest : null,
    accuracyPercent: totalEstimatedHours > 0 ? (totalLoggedHours / totalEstimatedHours) * 100 : null,
    accuracyWithBugsPercent: totalEstimatedHours > 0 ? (totalLoggedHoursWithBugs / totalEstimatedHours) * 100 : null,
    testSharePercent: totalLoggedHours > 0 ? (totalTestHours / totalLoggedHours) * 100 : null,
    effectiveHoursPerPf: totalStoryPoints > 0 ? totalEstimatedHours / totalStoryPoints : null,
    sampleSize: eligible.length,
  };
}

export interface BugListItem {
  key: string;
  status: string;
  title: string;
  developer: string | null;
  artifact: 'requisito' | 'implementacao' | null;
}

export type BugStatusGroupKey = 'analise' | 'correcao' | 'corrigido';

function classifyBugStatusGroup(status: string): BugStatusGroupKey {
  if (isAttendedBug(status) || isRejectedBug(status)) return 'corrigido';
  if (normalizeBugStatus(status) === 'disponivel para correcao') return 'analise';
  return 'correcao';
}

/** Mesma classificação de `bugsEmAnaliseCount`/`bugsEmCorrecaoCount`/`bugsCorrigidosCount` em
 * `computeKpis`, mas devolvendo a lista de bugs de cada grupo (chave, responsável e artefato) — usado
 * pra montar o tooltip dos cards com o detalhe de cada bug. Cada grupo vem ordenado por status,
 * ascendente. */
export function computeBugsByStatusGroup(activities: Activity[]): Record<BugStatusGroupKey, BugListItem[]> {
  const groups: Record<BugStatusGroupKey, BugListItem[]> = { analise: [], correcao: [], corrigido: [] };
  for (const bug of activities.flatMap((a) => a.bugs)) {
    groups[classifyBugStatusGroup(bug.status)].push({
      key: bug.key,
      status: bug.status,
      title: bug.title,
      developer: bug.developer,
      artifact: bug.artifact,
    });
  }
  for (const group of Object.values(groups)) {
    group.sort((a, b) => a.status.localeCompare(b.status, 'pt-BR'));
  }
  return groups;
}

export interface BugResolverSummary {
  person: string;
  resolvedBugs: number;
}

/**
 * Quantidade de bugs com status "Atendida" (resolvidos), agrupados por quem de fato lançou
 * apontamento de correção neles — NÃO o `bug.developer` (assignee do bug no Jira), que é só quem
 * está responsável no momento da consulta e pode ser um tester fechando o chamado depois que o dev
 * já corrigiu (caso real: COM-69431/69422/69419/69404, reatribuídos pra Fernanda — tester — depois
 * do Paulo já ter corrigido e logado as horas; contar pelo assignee dava o crédito pra pessoa
 * errada). `developerRoles` (inferido por `inferDeveloperRoles`, a partir de quem foi assignee de
 * subtarefas de Implementação/Teste na sprint) filtra os apontamentos pra só considerar autores com
 * papel 'dev' — quem nunca foi assignee de Implementação em nenhuma sprint buscada (papel
 * desconhecido) também fica de fora, mesma linha do YAGNI já aplicado à divisão dev/tester de horas
 * de bug em `mapActivity.ts` (sem um 3º balde "não classificado"). Um bug com apontamento de mais de
 * um dev conta pra cada um deles (pareamento); o mesmo dev com vários apontamentos no mesmo bug só
 * conta uma vez.
 */
export function computeBugResolverSummaries(
  activities: Activity[],
  developerRoles: Record<string, 'dev' | 'tester'>,
): BugResolverSummary[] {
  const byPerson = new Map<string, number>();

  for (const activity of activities) {
    for (const bug of activity.bugs) {
      if (bug.status.trim().toLowerCase() !== 'atendida') continue;
      const devAuthors = new Set(bug.worklogEntries.filter((w) => developerRoles[w.author] === 'dev').map((w) => w.author));
      for (const author of devAuthors) {
        byPerson.set(author, (byPerson.get(author) ?? 0) + 1);
      }
    }
  }

  return [...byPerson.entries()]
    .map(([person, resolvedBugs]) => ({ person, resolvedBugs }))
    .sort((a, b) => b.resolvedBugs - a.resolvedBugs);
}

export interface HoursPerPfSummary {
  developer: string;
  /** PF dedicados à Implementação — Story Points × implSharePercent/100, somados de todas as tarefas do dev. */
  pfImpl: number;
  /** Horas de Implementação apontadas, somadas de todas as tarefas do dev (concluídas ou não). */
  implHours: number;
  /** implHours / pfImpl; null quando o dev não tem PF de Implementação nenhum para dividir (evita dividir por zero). */
  hoursPerPf: number | null;
}

/**
 * Horas de Implementação apontadas por PF de Implementação, por desenvolvedor — considera TODAS as
 * tarefas (não só as concluídas), usando a fração de PF atribuída à Implementação (`implSharePercent`,
 * hoje 70% — vem de `assumedTestSharePercent` do board-data, para não fixar o percentual no client).
 */
export function computeHoursPerPfByDeveloper(activities: Activity[], implSharePercent: number): HoursPerPfSummary[] {
  const byDeveloper = new Map<string, { pfImpl: number; implHours: number }>();

  for (const activity of activities) {
    const current = byDeveloper.get(activity.developer) ?? { pfImpl: 0, implHours: 0 };
    current.pfImpl += (activity.storyPoints ?? 0) * (implSharePercent / 100);
    current.implHours += activity.implLoggedHours ?? 0;
    byDeveloper.set(activity.developer, current);
  }

  return [...byDeveloper.entries()]
    .map(([developer, { pfImpl, implHours }]) => ({
      developer,
      pfImpl,
      implHours,
      hoursPerPf: pfImpl > 0 ? implHours / pfImpl : null,
    }))
    .sort((a, b) => (a.hoursPerPf ?? Infinity) - (b.hoursPerPf ?? Infinity));
}

export interface PersonSummary {
  person: string;
  activities: number;
  storyPoints: number;
  /** Bugs cujo "Artefato do bug" (Jira) é Solução — gerados na implementação/dev. */
  bugsImplementacaoCount: number;
  /** Bugs de implementação com status "Atendida". */
  bugsImplementacaoAtendidosCount: number;
  /** Bugs de implementação com status "Não atendida" (rejeitados). */
  bugsImplementacaoRejeitadosCount: number;
  done: number;
  atRisk: number;
  inProgress: number;
  noEstimate: number;
}

function normalizeBugStatus(status: string): string {
  return status
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

function isAttendedBug(status: string): boolean {
  return normalizeBugStatus(status) === 'atendida';
}

function isRejectedBug(status: string): boolean {
  return normalizeBugStatus(status) === 'nao atendida';
}

export function computePersonSummaries(activities: Activity[]): PersonSummary[] {
  const byPerson = new Map<string, PersonSummary>();

  for (const activity of activities) {
    const current = byPerson.get(activity.developer) ?? {
      person: activity.developer,
      activities: 0,
      storyPoints: 0,
      bugsImplementacaoCount: 0,
      bugsImplementacaoAtendidosCount: 0,
      bugsImplementacaoRejeitadosCount: 0,
      done: 0,
      atRisk: 0,
      inProgress: 0,
      noEstimate: 0,
    };

    current.activities += 1;
    current.storyPoints += activity.storyPoints ?? 0;
    current.bugsImplementacaoCount += activity.bugs.filter((b) => b.artifact === 'implementacao').length;
    current.bugsImplementacaoAtendidosCount += activity.bugs.filter((b) => b.artifact === 'implementacao' && isAttendedBug(b.status)).length;
    current.bugsImplementacaoRejeitadosCount += activity.bugs.filter((b) => b.artifact === 'implementacao' && isRejectedBug(b.status)).length;
    if (isCompleted(activity)) current.done += 1;
    if (activity.isOverdue) current.atRisk += 1;
    if (!isCompleted(activity) && !activity.isOverdue) current.inProgress += 1;
    if (activity.storyPoints === null) current.noEstimate += 1;

    byPerson.set(activity.developer, current);
  }

  return [...byPerson.values()].sort((a, b) => b.storyPoints - a.storyPoints);
}

export interface BugRequesterSummary {
  person: string;
  atendidos: number;
  rejeitados: number;
}

/**
 * Bugs de Requisito (artifact === 'requisito'), agrupados pelo PO (solicitante/reporter da story
 * principal no Jira) — e não pelo dev da atividade nem pelo reporter do próprio bug, já que quem
 * "causou" um bug de requisito foi quem pediu a entrega original, não quem implementou nem quem
 * abriu o chamado de bug (podem ser pessoas diferentes). Bugs de stories sem PO preenchido ficam de
 * fora (não dá pra atribuir a ninguém). Só conta bugs encerrados (Atendida/Não atendida); em
 * andamento não entra, mesmo critério do gráfico de Implementação.
 */
export function computeBugRequesterSummaries(activities: Activity[]): BugRequesterSummary[] {
  const byPerson = new Map<string, { atendidos: number; rejeitados: number }>();

  for (const activity of activities) {
    if (!activity.requester) continue;
    for (const bug of activity.bugs) {
      if (bug.artifact !== 'requisito') continue;
      const attended = isAttendedBug(bug.status);
      const rejected = isRejectedBug(bug.status);
      if (!attended && !rejected) continue;
      const current = byPerson.get(activity.requester) ?? { atendidos: 0, rejeitados: 0 };
      if (attended) current.atendidos += 1;
      else current.rejeitados += 1;
      byPerson.set(activity.requester, current);
    }
  }

  return [...byPerson.entries()]
    .map(([person, { atendidos, rejeitados }]) => ({ person, atendidos, rejeitados }))
    .sort((a, b) => b.atendidos + b.rejeitados - (a.atendidos + a.rejeitados));
}

export interface SprintSummary {
  sprintName: string;
  activities: number;
  totalStoryPoints: number;
  /** Bugs cujo "Artefato do bug" (Jira) é Solução — gerados na implementação/dev. */
  bugsImplementacaoCount: number;
  /** Dentre os de implementação, os com status "Não atendida" (rejeitados). */
  bugsImplementacaoRejeitadosCount: number;
  /** Bugs cujo "Artefato do bug" (Jira) é Requisito — gerados no requisito/produto. */
  bugsRequisitoCount: number;
  /** Dentre os de requisito, os com status "Não atendida" (rejeitados). */
  bugsRequisitoRejeitadosCount: number;
  done: number;
  atRisk: number;
  /** Mesmo cálculo de `RealizedProductivity`, restrito às atividades desta sprint. */
  hoursPerPf: number | null;
  hoursPerPfImpl: number | null;
  hoursPerPfTest: number | null;
  /** Mesmo cálculo de `HoursSummary.bugFixHours`/`bugTestHours`, restrito às atividades desta sprint. */
  bugFixHours: number;
  bugTestHours: number;
  accuracyPercent: number | null;
}

export function computeSprintSummaries(
  activities: Activity[],
  hoursPerPfBySprintId: Record<string, number>,
  assumedTestSharePercent: number,
): SprintSummary[] {
  const bySprintName = new Map<string, Activity[]>();

  for (const activity of activities) {
    const list = bySprintName.get(activity.sprintName);
    if (list) list.push(activity);
    else bySprintName.set(activity.sprintName, [activity]);
  }

  const summaries = [...bySprintName.entries()].map(([sprintName, sprintActivities]) => {
    const productivity = computeRealizedProductivity(sprintActivities, hoursPerPfBySprintId, assumedTestSharePercent);
    const hours = computeHoursSummary(sprintActivities, hoursPerPfBySprintId, assumedTestSharePercent);
    const sprintBugs = sprintActivities.flatMap((a) => a.bugs);

    return {
      sprintName,
      activities: sprintActivities.length,
      totalStoryPoints: sum(sprintActivities.map((a) => a.storyPoints ?? 0)),
      bugsImplementacaoCount: sprintBugs.filter((b) => b.artifact === 'implementacao').length,
      bugsImplementacaoRejeitadosCount: sprintBugs.filter((b) => b.artifact === 'implementacao' && isRejectedBug(b.status)).length,
      bugsRequisitoCount: sprintBugs.filter((b) => b.artifact === 'requisito').length,
      bugsRequisitoRejeitadosCount: sprintBugs.filter((b) => b.artifact === 'requisito' && isRejectedBug(b.status)).length,
      done: count(sprintActivities, isCompleted),
      atRisk: count(sprintActivities, (a) => a.isOverdue),
      hoursPerPf: productivity.hoursPerPf,
      hoursPerPfImpl: productivity.hoursPerPfImpl,
      hoursPerPfTest: productivity.hoursPerPfTest,
      bugFixHours: hours.bugFixHours,
      bugTestHours: hours.bugTestHours,
      accuracyPercent: productivity.accuracyPercent,
    };
  });

  return summaries.sort((a, b) => b.totalStoryPoints - a.totalStoryPoints);
}

export interface StatusSummary {
  status: string;
  activities: number;
  storyPoints: number;
  atRisk: number;
}

/** Ordem natural do fluxo de trabalho — status fora dessa lista (tipicamente o status real do Jira
 * quando a atividade está concluída, ex.: "Atendida", "Cancelada") entram depois, por quantidade. */
const STATUS_ORDER = ['Ainda não iniciada', 'Em andamento', 'Ag. início dos testes', 'Em testes', 'Aguardando liberação'];

/**
 * Agrupa atividades pelo mesmo status exibido no badge da timeline: "Ainda não iniciada" quando
 * ainda não há subtarefa de Implementação, senão o status derivado da atividade (que já cobre Em
 * andamento/Ag. início dos testes/Em testes/Aguardando liberação/o status real do Jira quando
 * concluída — ver mapActivity no server). Não reclassifica por ter bug aberto: o badge da timeline
 * nunca muda por causa de bug, então a pizza também não deve mudar — senão a contagem de um status
 * (ex.: "Aguardando liberação") deixa de bater com a lista de atividades.
 */
export function computeStatusSummaries(activities: Activity[]): StatusSummary[] {
  const byStatus = new Map<string, StatusSummary>();

  for (const activity of activities) {
    const status = activity.notStarted ? 'Ainda não iniciada' : activity.status;
    const current = byStatus.get(status) ?? { status, activities: 0, storyPoints: 0, atRisk: 0 };

    current.activities += 1;
    current.storyPoints += activity.storyPoints ?? 0;
    if (activity.isOverdue) current.atRisk += 1;

    byStatus.set(status, current);
  }

  return [...byStatus.values()].sort((a, b) => {
    const aIndex = STATUS_ORDER.indexOf(a.status);
    const bIndex = STATUS_ORDER.indexOf(b.status);
    if (aIndex !== -1 || bIndex !== -1) {
      if (aIndex === -1) return 1;
      if (bIndex === -1) return -1;
      return aIndex - bIndex;
    }
    return b.activities - a.activities;
  });
}

/**
 * Reduz a lista de status para no máximo `maxSlices` fatias, somando o restante (os de menor
 * prioridade na ordem já aplicada por `computeStatusSummaries`) numa fatia "Outros" — evita gerar
 * mais cores categóricas do que a paleta suporta com segurança num gráfico de pizza.
 */
export function foldStatusSummariesForChart(summaries: StatusSummary[], maxSlices: number): StatusSummary[] {
  if (summaries.length <= maxSlices) return summaries;

  const kept = summaries.slice(0, maxSlices - 1);
  const rest = summaries.slice(maxSlices - 1);
  const others: StatusSummary = rest.reduce(
    (acc, s) => ({
      status: 'Outros',
      activities: acc.activities + s.activities,
      storyPoints: acc.storyPoints + s.storyPoints,
      atRisk: acc.atRisk + s.atRisk,
    }),
    { status: 'Outros', activities: 0, storyPoints: 0, atRisk: 0 },
  );

  return [...kept, others];
}

export interface TopBuggyActivity {
  key: string;
  title: string;
  sprintName: string;
  developer: string;
  bugCount: number;
  /** Bugs cujo "Artefato do bug" (Jira) é Solução — gerados na implementação/dev. */
  implementacaoCount: number;
  /** Bugs cujo "Artefato do bug" (Jira) é Requisito — gerados no requisito/produto. */
  requisitoCount: number;
}

export function topActivitiesByBugCount(activities: Activity[], limit: number): TopBuggyActivity[] {
  return activities
    .filter((a) => a.bugs.length > 0)
    .map((a) => ({
      key: a.key,
      title: a.title,
      sprintName: a.sprintName,
      developer: a.developer,
      bugCount: a.bugs.length,
      implementacaoCount: a.bugs.filter((b) => b.artifact === 'implementacao').length,
      requisitoCount: a.bugs.filter((b) => b.artifact === 'requisito').length,
    }))
    .sort((a, b) => b.bugCount - a.bugCount)
    .slice(0, limit);
}

export interface BugLabelSummary {
  label: string;
  count: number;
}

/** Rótulo sintético usado para bugs sem nenhum dos rótulos classificados abaixo. */
export const SEM_CLASSIFICACAO_LABEL = 'sem_classificacao';

/** Únicos rótulos considerados na pizza de distribuição — qualquer outro vira "Sem classificação". */
const CLASSIFIED_BUG_LABELS = new Set([
  'bug_prototipo_nao_atendido',
  'bug_requisito_nao_implementado',
  'bug_liberacao_nao_validada',
  'bug_alteracao_requisito',
  'bug_impacto_nao_previsto',
  'bug_devolvido',
]);

/**
 * Conta ocorrências de cada rótulo (label) classificado de bug em todas as atividades — um bug com
 * mais de um rótulo classificado conta uma vez em cada, então a soma pode passar do total de bugs
 * (não é mutuamente exclusivo, ao contrário de status ou artefato). Bugs sem nenhum rótulo
 * classificado contam uma única vez em "Sem classificação".
 */
export function computeBugLabelSummaries(activities: Activity[]): BugLabelSummary[] {
  const countByLabel = new Map<string, number>();
  for (const bug of activities.flatMap((a) => a.bugs)) {
    const classifiedLabels = bug.labels.filter((label) => CLASSIFIED_BUG_LABELS.has(label));
    if (classifiedLabels.length === 0) {
      countByLabel.set(SEM_CLASSIFICACAO_LABEL, (countByLabel.get(SEM_CLASSIFICACAO_LABEL) ?? 0) + 1);
      continue;
    }
    for (const label of classifiedLabels) {
      countByLabel.set(label, (countByLabel.get(label) ?? 0) + 1);
    }
  }
  return [...countByLabel.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
}

export interface HoursSummary {
  /** Story points totais × horas/PF configurado — quanto se previu de esforço para o escopo atual. */
  plannedHours: number;
  /** Fatia de `plannedHours` prevista para Implementação (100% − assumedTestSharePercent). */
  plannedImplHours: number;
  /** Fatia de `plannedHours` prevista para Teste (assumedTestSharePercent). */
  plannedTestHours: number;
  /** Soma das horas apontadas em Implementação + Teste (subtarefas, sem bugs). */
  executedHours: number;
  /** Soma só das horas apontadas em Implementação. */
  executedImplHours: number;
  /** Soma só das horas apontadas em Teste. */
  executedTestHours: number;
  /** Soma das horas de bug apontadas por quem tem papel de dev na sprint (ver `inferRoles` no servidor). */
  bugFixHours: number;
  /** Soma das horas de bug apontadas por quem tem papel de tester na sprint. */
  bugTestHours: number;
}

export function computeHoursSummary(
  activities: Activity[],
  hoursPerPfBySprintId: Record<string, number>,
  assumedTestSharePercent: number,
): HoursSummary {
  // Cada atividade usa o horas/PF da sua própria sprint — ao combinar sprints com valores
  // diferentes, "planejado" soma o previsto de cada uma com o valor certo dela.
  const plannedHours = sum(activities.map((a) => (a.storyPoints ?? 0) * (hoursPerPfBySprintId[a.sprintId] ?? 0)));
  const executedImplHours = sum(activities.map((a) => a.implLoggedHours ?? 0));
  const executedTestHours = sum(activities.map((a) => a.testLoggedHours ?? 0));
  const bugFixHours = sum(activities.map((a) => a.implBugsLoggedHours ?? 0));
  const bugTestHours = sum(activities.map((a) => a.testBugsLoggedHours ?? 0));

  return {
    plannedHours,
    plannedImplHours: plannedHours * ((100 - assumedTestSharePercent) / 100),
    plannedTestHours: plannedHours * (assumedTestSharePercent / 100),
    executedHours: executedImplHours + executedTestHours,
    executedImplHours,
    executedTestHours,
    bugFixHours,
    bugTestHours,
  };
}

/** "Concluída" nos indicadores = Concluída de fato OU Aguardando liberação (Teste já atendido) —
 * mesmo critério "funcionalmente concluída" usado na Assertividade e nos botões de sprint. */
function isCompleted(activity: Activity): boolean {
  return activity.isDone || activity.testDone;
}

export interface BurndownPoint {
  date: string;
  /** Restante previsto, numa reta do total até 0 ao longo dos dias úteis da sprint. */
  ideal: number;
  /** Restante real (total − SP já entregues até esse dia); null para dias futuros, ainda não conhecidos. */
  actual: number | null;
}

export interface BurndownData {
  totalStoryPoints: number;
  points: BurndownPoint[];
}

/**
 * Reconstrói o burndown a partir da data de entrega de cada atividade (deliveredDate, quando
 * funcionalmente concluída) — o painel não guarda um histórico diário real do backlog. Combina
 * todas as sprints selecionadas num único período (do início mais cedo ao fim mais tarde) e um
 * único total a partir de `activities` tal como recebido — a função em si não aplica nenhum filtro
 * próprio de herdada/adicionada; quem decide esse escopo é o chamador (`IndicatorsView` passa
 * `indicatorActivities`, já filtrado pelas checkboxes "Considerar herdadas"/"Considerar tarefas
 * adicionadas", pelo mesmo motivo dos demais indicadores — ver `fab78c4`). Retorna null sem nenhuma
 * sprint selecionada.
 */
export function computeBurndown(activities: Activity[], sprints: SprintInfo[], sprintFilter: string[], today: string): BurndownData | null {
  if (sprintFilter.length === 0) return null;
  const selectedSprints = sprints.filter((s) => sprintFilter.includes(s.id));
  if (selectedSprints.length === 0) return null;

  const startDate = selectedSprints.map((s) => s.startDate).sort()[0];
  const endDate = selectedSprints.map((s) => s.endDate).sort().slice(-1)[0];

  const totalStoryPoints = sum(activities.map((a) => a.storyPoints ?? 0));
  const days = listBusinessDays(startDate, endDate);
  const lastIndex = days.length - 1;

  const points = days.map((date, i) => {
    const ideal = lastIndex <= 0 ? 0 : totalStoryPoints * (1 - i / lastIndex);
    if (date > today) return { date, ideal, actual: null };
    const deliveredByDate = sum(
      activities.filter((a) => isCompleted(a) && a.deliveredDate !== null && a.deliveredDate <= date).map((a) => a.storyPoints ?? 0),
    );
    return { date, ideal, actual: totalStoryPoints - deliveredByDate };
  });

  return { totalStoryPoints, points };
}

const CYCLE_STATUS_ORDER = [
  'Ainda não iniciada',
  'Em andamento',
  'Em code review',
  'Ag. início dos testes',
  'Em testes',
  'Correção de bugs',
  'Teste de bugs',
  'Aguardando liberação',
];

/** Dias corridos entre duas datas `YYYY-MM-DD` (os dados já vêm truncados assim do servidor). */
function daysBetween(startISO: string, endISO: string): number {
  return Math.round((Date.parse(endISO) - Date.parse(startISO)) / (24 * 60 * 60 * 1000));
}

export interface StatusCycleTimeSummary {
  status: string;
  averageDays: number;
}

/**
 * Pra cada story (concluída ou não), pega quantos dias corridos ela passou em cada status
 * não-terminal (excluindo "Concluída") que ela já FECHOU de verdade, e tira a média simples desses
 * dias entre as stories que de fato passaram por aquele status — cada story conta igualmente, sem
 * peso por Story Points (decisão de design, não um bug); uma story que pulou um status (ex.: nunca
 * entrou em code review) não entra na média dele.
 *
 * Mostra o gráfico incompleto, com os status que já temos, em vez de esperar a story terminar: uma
 * story ainda em andamento entra com os status que ela já fechou (ex.: "Ainda não iniciada" e "Em
 * andamento", se ela está em code review agora), mas o status ATUAL (o último segmento, que
 * `computeStatusHistory` ainda mantém em aberto até hoje) fica de fora — ele ainda está em
 * andamento, contá-lo agora inflaria a média com uma duração que ainda não terminou. Assim que a
 * story avançar de fase (e, no fim, chegar em "Atendida"), aquele status fecha de vez e passa a
 * contar — a informação vai sendo acrescentada aos poucos, não tudo de uma vez só no final.
 *
 * Sempre devolve uma entrada pra cada status da ordem fixa do ciclo, mesmo com 0 dias (nenhuma
 * story fechou aquele status ainda).
 */
export function computeStatusCycleTime(activities: Activity[]): StatusCycleTimeSummary[] {
  const daysByStatus = new Map<string, number[]>();

  for (const activity of activities) {
    const nonTerminal = activity.statusHistory.filter((s) => s.status !== 'Concluída');
    // Pra uma story ainda não concluída, o último segmento é o status ATUAL — ainda em aberto, não
    // conta. Uma story já concluída não tem segmento em aberto (todos os não-terminais já fecharam
    // de verdade), então nada é descartado.
    const closedSegments = activity.isDone ? nonTerminal : nonTerminal.slice(0, -1);
    for (const segment of closedSegments) {
      const list = daysByStatus.get(segment.status) ?? [];
      list.push(daysBetween(segment.start, segment.end));
      daysByStatus.set(segment.status, list);
    }
  }

  return CYCLE_STATUS_ORDER.map((status) => {
    const list = daysByStatus.get(status) ?? [];
    return { status, averageDays: list.length > 0 ? sum(list) / list.length : 0 };
  });
}

export interface FlowMetrics {
  /** Média, em dias corridos, entre a criação da story (`createdDate`) e sua entrega funcional (`deliveredDate`) — mede a espera inteira, incluindo fila do backlog. */
  leadTimeAvgDays: number | null;
  /** Média, em dias corridos, entre o início real do trabalho (`startDate`) e a entrega funcional (`deliveredDate`) — só o tempo de execução, sem a espera em fila. */
  cycleTimeAvgDays: number | null;
  /** Atividades concluídas / nº de sprints distintas representadas no recorte atual (todas as atividades recebidas, concluídas ou não — uma sprint sem nenhuma concluída ainda conta no denominador). Null só quando não há nenhuma sprint no recorte (lista vazia). */
  throughputPerSprint: number | null;
  sampleSize: number;
}

/**
 * Lead time, cycle time e throughput — mesmo critério "funcionalmente concluída" (`isCompleted`)
 * usado nos demais indicadores de produtividade. Só entram atividades concluídas que já têm
 * `deliveredDate` preenchida.
 */
export function computeFlowMetrics(activities: Activity[]): FlowMetrics {
  const eligible = activities.filter((a) => isCompleted(a) && a.deliveredDate !== null);
  const leadTimes = eligible.map((a) => daysBetween(a.createdDate, a.deliveredDate as string));
  const cycleTimes = eligible.map((a) => daysBetween(a.startDate, a.deliveredDate as string));
  const sprintCount = new Set(activities.map((a) => a.sprintName)).size;

  return {
    leadTimeAvgDays: leadTimes.length > 0 ? sum(leadTimes) / leadTimes.length : null,
    cycleTimeAvgDays: cycleTimes.length > 0 ? sum(cycleTimes) / cycleTimes.length : null,
    throughputPerSprint: sprintCount > 0 ? eligible.length / sprintCount : null,
    sampleSize: eligible.length,
  };
}

function sum(values: number[]): number {
  return values.reduce((acc, v) => acc + v, 0);
}

function count(activities: Activity[], predicate: (a: Activity) => boolean): number {
  return activities.filter(predicate).length;
}
