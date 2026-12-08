export interface WorklogEntry {
  subtaskType: 'Implementação' | 'Teste' | 'Bug';
  author: string;
  date: string;
  hours: number;
  comment: string | null;
}

export interface BugSubtask {
  key: string;
  title: string;
  developer: string | null;
  status: string;
  startDate: string;
  endDate: string;
  worklogEntries: WorklogEntry[];
  /** Artefato do bug (customfield_10232 no Jira): se foi gerado no requisito ou na solução/dev. Null quando não preenchido ou com valor não reconhecido. */
  artifact: 'requisito' | 'implementacao' | null;
  /** Rótulos (labels) do bug no Jira, ex.: bug_devolvido, bug_impeditivo. Pode ter mais de um. */
  labels: string[];
  /** Link direto para o bug no Jira. */
  url: string;
  /** Solicitante (reporter) do bug no Jira — usado pra atribuir bugs de Requisito ao profissional
   * que pediu, já que o assignee do bug é quem corrige (dev), não quem o reportou. */
  requester: string | null;
}

export interface TimelineWindow {
  start: string;
  end: string;
}

export interface StatusHistorySegment {
  status: string;
  start: string;
  end: string;
}

export interface Activity {
  key: string;
  url: string;
  title: string;
  sprintId: string;
  sprintName: string;
  isCarried: boolean;
  developer: string;
  tester: string | null;
  /** Solicitante (reporter) da story no Jira — quem pediu/abriu a demanda, exibido como "PO". */
  requester: string | null;
  storyPoints: number | null;
  startDate: string;
  /** Data (YYYY-MM-DD) de criação da story no Jira, sempre presente — ao contrário de `startDate`,
   * que muda de significado (início real vs. fallback de criação) conforme a atividade já começou
   * ou não. Usado como ordem FIFO da fila de atividades ainda não iniciadas (ver `resolveQueuedActivities`). */
  createdDate: string;
  dueDate: string | null;
  deliveredDate: string | null;
  deliveredOnTime: boolean | null;
  assertividadePercent: number | null;
  assertividadeComBugsPercent: number | null;
  status: string;
  isDone: boolean;
  isOverdue: boolean;
  notStarted: boolean;
  implDone: boolean;
  implDoneDate: string | null;
  testDone: boolean;
  implWindow: TimelineWindow | null;
  testWindow: TimelineWindow | null;
  statusHistory: StatusHistorySegment[];
  implEstimatedHours: number | null;
  testEstimatedHours: number | null;
  implLoggedHours: number | null;
  testLoggedHours: number | null;
  bugsLoggedHours: number | null;
  implBugsLoggedHours: number | null;
  testBugsLoggedHours: number | null;
  worklogEntries: WorklogEntry[];
  bugs: BugSubtask[];
  addedAfterSprintStart: boolean;
  sprintEnteredAt: string | null;
  /** True quando a story carrega o rótulo "não-impacta-deploy" — pode ficar de fora de um deploy sem bloquear a publicação. */
  notImpactsDeploy: boolean;
  /** True quando a story carrega o rótulo "liberacao_antecipada" — foi entregue antes do previsto. */
  earlyDelivery: boolean;
  /** True quando a story carrega o rótulo "feature-flag" — foi liberada por trás de uma feature-flag. */
  featureFlag: boolean;
  /** Nome da exigência legal/regulatória que esta story atende (ex.: "Lei 14.133/2021"). Null quando não é uma exigência legal. */
  legalRequirement: string | null;
  /** Data-limite (YYYY-MM-DD) de entrega da exigência ("Data final" no Jira). Pode ser null mesmo com legalRequirement preenchido. */
  legalDeadline: string | null;
}

export interface SprintInfo {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  startDateTime: string;
  endDateTime: string;
}

export interface BoardDataResponse {
  generatedAt: string;
  today: string;
  vertical: string;
  hoursPerDay: number;
  /** Horas por PF padrão do sistema — usado como fallback pra sprints sem configuração própria salva. */
  defaultHoursPerPf: number;
  /** % do tempo total (Implementação + Teste) assumido como Teste ao projetar a janela prevista (hoje fixo em 30%). */
  assumedTestSharePercent: number;
  sprints: SprintInfo[];
  activities: Activity[];
  /** Nome de exibição (displayName) do usuário autenticado no Jira, pro filtro "Minhas tarefas" da
   * Linha do tempo — compara contra `Activity.developer`. Null quando não foi possível descobrir
   * ou o botão fica desabilitado. */
  currentUserDisplayName: string | null;
  /** Papel (dev/tester) inferido de cada pessoa (ver `inferRoles.ts` no servidor), a partir de quem
   * foi assignee de subtarefas de Implementação/Teste nas sprints buscadas — usado pra filtrar quem
   * conta como "resolutor" nos bugs em `computeBugResolverSummaries`. Quem nunca foi assignee de
   * nenhuma dessas subtarefas não aparece aqui (papel desconhecido). */
  developerRoles: Record<string, 'dev' | 'tester'>;
  /** URL do avatar (48x48) de cada pessoa que aparece como dev/tester em alguma atividade. Null
   * quando a pessoa não foi encontrada no Jira ou não tem avatar. */
  avatarUrlByPerson: Record<string, string | null>;
}

/** Configuração por sprint (horas/PF e prazos), chaveada pelo id da sprint no Jira — sem entrada
 * aqui, a sprint usa o padrão do sistema pra horas/PF e não tem nenhuma régua de prazo. */
export interface SprintSettings {
  hoursPerPf: number | null;
  /** Horas produtivas por dia desta sprint — congelado pelo servidor (horas/PF + horas/dia
   * efetivas) na primeira vez que ela é consultada no Histórico, pra não mudar de cálculo se a
   * configuração global mudar depois. Nulo enquanto a sprint ainda está em execução. */
  hoursPerDay: number | null;
  lastPublishDay: string | null;
  lastTestDay: string | null;
  publishDay: string | null;
  /** Tipo da sprint pro agrupador da Linha do tempo. Nulo = sem grupo, sprint continua como pill individual. */
  group: 'aplicacao' | 'extensao' | null;
  /** Se a sprint está marcada no popover do seu grupo — só relevante quando `group` não é nulo. */
  includedInGroupFilter: boolean;
}
