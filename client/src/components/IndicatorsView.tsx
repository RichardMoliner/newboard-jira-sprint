import { useMemo, useState } from 'react';
import type { Activity, SprintInfo, SprintSettings } from '../types.js';
import {
  computeBugLabelSummaries,
  computeBugRequesterSummaries,
  computeBugResolverSummaries,
  computeBugsByStatusGroup,
  computeBurndown,
  computeFlowMetrics,
  computeHoursPerPfByDeveloper,
  computeHoursSummary,
  computeKpis,
  computePersonSummaries,
  computeSprintSummaries,
  computeStatusSummaries,
  computeStatusCycleTime,
  computeRealizedProductivity,
  topActivitiesByBugCount,
  type BugListItem,
  type PersonSummary,
} from '../indicators/computeIndicators.js';
import { groupSprintsByType, type SprintGroupType } from '../sprintGrouping.js';
import { PersonLabel } from './PersonAvatar.js';
import { computeSprintCompletion, formatStatusBreakdownTooltip, FilterPill, SprintGroupPill } from './TimelineView.js';
import StatusPieChart from './StatusPieChart.js';
import BugLabelsPieChart from './BugLabelsPieChart.js';
import BurndownChart from './BurndownChart.js';
import StatusBottleneckChart from './StatusBottleneckChart.js';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export default function IndicatorsView({
  activities,
  sprints,
  today,
  sprintFilter,
  onSprintClick,
  hoursPerPfBySprintId,
  assumedTestSharePercent,
  developerRoles,
  avatarUrlByPerson,
  sprintSettingsById,
  onGroupSelectionChange,
  onGroupClick,
}: {
  activities: Activity[];
  sprints: SprintInfo[];
  today: string;
  sprintFilter: string[];
  onSprintClick: (id: string, shiftKey: boolean) => void;
  /** Horas/PF efetivo de cada sprint (já com o padrão do sistema aplicado pra quem não configurou a própria). */
  hoursPerPfBySprintId: Record<string, number>;
  assumedTestSharePercent: number;
  /** Papel (dev/tester) inferido de cada pessoa — ver `BoardDataResponse.developerRoles`. */
  developerRoles: Record<string, 'dev' | 'tester'>;
  /** URL do avatar de cada pessoa — ver `BoardDataResponse.avatarUrlByPerson`. */
  avatarUrlByPerson: Record<string, string | null>;
  /** Configuração (horas/PF, prazos e tipo de grupo) por sprint — usada aqui só pro agrupador. Sem
   * entrada aqui (ex.: Histórico, Relatório), o agrupador simplesmente não aparece. */
  sprintSettingsById?: Record<string, SprintSettings>;
  onGroupSelectionChange?: (sprintIds: string[], checked: boolean) => void;
  onGroupClick?: (sprintIds: string[], shiftKey: boolean) => void;
}) {
  const [openGroupType, setOpenGroupType] = useState<SprintGroupType | null>(null);
  const sprintGroups = useMemo(
    () => (sprintSettingsById ? groupSprintsByType(sprints, sprintSettingsById) : []),
    [sprints, sprintSettingsById],
  );
  const groupedSprintIds = useMemo(() => new Set(sprintGroups.flatMap((g) => g.sprints.map((s) => s.id))), [sprintGroups]);
  const allSprintIds = useMemo(() => sprints.map((s) => s.id), [sprints]);
  const activitiesBySprintId = useMemo(() => {
    const map = new Map<string, Activity[]>();
    for (const a of activities) {
      const list = map.get(a.sprintId);
      if (list) list.push(a);
      else map.set(a.sprintId, [a]);
    }
    return map;
  }, [activities]);
  const filtered = useMemo(
    () => (sprintFilter.length === 0 ? activities : activities.filter((a) => sprintFilter.includes(a.sprintId))),
    [activities, sprintFilter],
  );

  const [considerCarried, setConsiderCarried] = useState(false);
  // Mesmo racional de "Considerar herdadas" — desmarcado por padrão, mostra o indicador livre das
  // tarefas adicionadas depois do início da sprint, pra ver o que foi de fato planejado. Sem
  // exceção: "Tarefas adicionadas"/"Pontos adicionados" também zeram quando desmarcada, o que é o
  // próprio sinal de que o filtro está ativo.
  const [considerAdded, setConsiderAdded] = useState(false);
  // Base usada pela maioria dos indicadores — exclui herdadas por padrão (elas costumam ficar muito
  // tempo paradas antes da entrega e distorcem as médias). "Herdadas", "Em risco" e as tabelas que
  // listam essas próprias atividades ficam de fora dessa regra e usam `filtered` direto, senão
  // desmarcar a checkbox sempre mostraria "Herdadas: 0"/lista vazia e esconderia atrasos reais.
  const indicatorActivities = useMemo(() => {
    const base = considerCarried ? filtered : filtered.filter((a) => !a.isCarried);
    return considerAdded ? base : base.filter((a) => !a.addedAfterSprintStart);
  }, [filtered, considerCarried, considerAdded]);

  // Só para os dois campos que precisam sempre refletir TODAS as atividades (ver comentário acima).
  const kpisFull = useMemo(() => computeKpis(filtered, today), [filtered, today]);
  const kpis = useMemo(() => computeKpis(indicatorActivities, today), [indicatorActivities, today]);
  const bugsByStatusGroup = useMemo(() => computeBugsByStatusGroup(indicatorActivities), [indicatorActivities]);

  const realizedProductivity = useMemo(
    () => computeRealizedProductivity(indicatorActivities, hoursPerPfBySprintId, assumedTestSharePercent),
    [indicatorActivities, hoursPerPfBySprintId, assumedTestSharePercent],
  );
  const flowMetrics = useMemo(() => computeFlowMetrics(indicatorActivities), [indicatorActivities]);
  const people = useMemo(() => computePersonSummaries(indicatorActivities), [indicatorActivities]);
  const hoursPerPfByDeveloper = useMemo(
    () => computeHoursPerPfByDeveloper(indicatorActivities, 100 - assumedTestSharePercent),
    [indicatorActivities, assumedTestSharePercent],
  );
  const hoursPerPfByDeveloperMap = useMemo(
    () => new Map(hoursPerPfByDeveloper.map((p) => [p.developer, p])),
    [hoursPerPfByDeveloper],
  );
  const sprintSummaries = useMemo(
    () => computeSprintSummaries(indicatorActivities, hoursPerPfBySprintId, assumedTestSharePercent),
    [indicatorActivities, hoursPerPfBySprintId, assumedTestSharePercent],
  );
  const statusSummaries = useMemo(() => computeStatusSummaries(indicatorActivities), [indicatorActivities]);
  const statusCycleTime = useMemo(() => computeStatusCycleTime(indicatorActivities), [indicatorActivities]);
  const topBuggy = useMemo(() => topActivitiesByBugCount(indicatorActivities, 10), [indicatorActivities]);
  const bugLabelSummaries = useMemo(() => computeBugLabelSummaries(indicatorActivities), [indicatorActivities]);
  const bugResolvers = useMemo(
    () => computeBugResolverSummaries(indicatorActivities, developerRoles),
    [indicatorActivities, developerRoles],
  );
  const bugRequesters = useMemo(() => computeBugRequesterSummaries(indicatorActivities), [indicatorActivities]);
  const hoursSummary = useMemo(
    () => computeHoursSummary(indicatorActivities, hoursPerPfBySprintId, assumedTestSharePercent),
    [indicatorActivities, hoursPerPfBySprintId, assumedTestSharePercent],
  );

  const atRisk = filtered.filter((a) => a.isOverdue);
  const carried = filtered.filter((a) => a.isCarried);
  // Ao contrário de "Em risco"/"Herdadas" (que sempre usam `filtered` pra não esconder atraso
  // real), o burndown reflete o mesmo escopo dos demais indicadores — respeita as checkboxes
  // "Considerar herdadas"/"Considerar tarefas adicionadas".
  const burndown = useMemo(
    () => computeBurndown(indicatorActivities, sprints, sprintFilter, today),
    [indicatorActivities, sprints, sprintFilter, today],
  );

  const maxBugsImplementacao = Math.max(
    1,
    ...people.map((p) => p.bugsImplementacaoAtendidosCount + p.bugsImplementacaoRejeitadosCount),
  );
  const maxBugsRequisito = Math.max(1, ...bugRequesters.map((p) => p.atendidos + p.rejeitados));
  const maxStoryPoints = Math.max(1, ...people.map((p) => p.storyPoints));
  const maxResolvedBugs = Math.max(1, ...bugResolvers.map((p) => p.resolvedBugs));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
      <div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <FilterPill label="Todas as sprints" active={sprintFilter.length === 0} onClick={() => onSprintClick('all', false)} />
          {sprintGroups.map((group) => (
            <SprintGroupPill
              key={group.type}
              group={group}
              open={openGroupType === group.type}
              onToggleOpen={() => setOpenGroupType((prev) => (prev === group.type ? null : group.type))}
              onClose={() => setOpenGroupType(null)}
              allSprintIds={allSprintIds}
              sprintFilter={sprintFilter}
              // sprintGroups só é não-vazio quando sprintSettingsById (logo onGroupSelectionChange/onGroupClick) foi passado — ver useMemo acima.
              onGroupSelectionChange={onGroupSelectionChange ?? (() => {})}
              onGroupClick={onGroupClick ?? (() => {})}
            />
          ))}
          {sprints.map((s) => {
            if (groupedSprintIds.has(s.id)) return null;
            return (
              <FilterPill
                key={s.id}
                label={s.name}
                active={sprintFilter.includes(s.id)}
                onClick={(e) => onSprintClick(s.id, e.shiftKey)}
              />
            );
          })}
        </div>
        <p style={{ fontSize: 10.5, color: 'var(--text-muted)', margin: '6px 0 0' }}>
          Segure <strong>Shift</strong> e clique para combinar várias sprints no filtro.
        </p>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <label
          style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-secondary)', cursor: 'pointer' }}
          title="Quando desmarcado (padrão), os indicadores abaixo ignoram tarefas herdadas de sprints anteriores — elas costumam ficar muito tempo paradas antes da entrega e distorcem o cálculo. Exceções: os cards &quot;Em risco&quot;/&quot;Herdadas&quot;, e as seções &quot;Atividades em risco&quot; e &quot;Tarefas herdadas&quot; sempre mostram todas as atividades, com ou sem herdadas."
        >
          <input
            type="checkbox"
            checked={considerCarried}
            onChange={(e) => setConsiderCarried(e.target.checked)}
            style={{ cursor: 'pointer' }}
          />
          Considerar herdadas nos indicadores
        </label>

        <label
          style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-secondary)', cursor: 'pointer' }}
          title="Quando desmarcado (padrão), os indicadores abaixo ignoram tarefas adicionadas à sprint depois que ela começou — um indicador livre do que não estava planejado, sem exceções (inclusive &quot;Tarefas adicionadas&quot;/&quot;Pontos adicionados&quot; zeram)."
        >
          <input
            type="checkbox"
            checked={considerAdded}
            onChange={(e) => setConsiderAdded(e.target.checked)}
            style={{ cursor: 'pointer' }}
          />
          Considerar tarefas adicionadas nos indicadores
        </label>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <Section title="Visão geral">
      <div style={KPI_GRID_STYLE}>
        <Kpi label="Atividades" value={kpis.totalActivities} />
        <Kpi label="Story points totais" value={kpis.totalStoryPoints} />
        <Kpi label="Concluídas" value={kpis.doneCount} suffix={`/${kpis.totalActivities}`} accent="var(--status-good)" />
        <Kpi label="Em risco" value={kpisFull.atRiskCount} suffix={`/${kpisFull.totalActivities}`} accent="var(--status-critical)" />
        <Kpi label="Herdadas" value={kpisFull.carriedCount} suffix={`/${kpisFull.totalActivities}`} accent="var(--status-warning)" />
        <Kpi label="Tarefas adicionadas" value={kpis.addedLateCount} suffix={`/${kpis.totalActivities}`} accent="var(--status-warning)" />
        <Kpi label="Pontos adicionados" value={kpis.addedLateStoryPoints} accent="var(--status-warning)" />
        <Kpi label="Em andamento (no prazo)" value={kpis.inProgressOnTimeCount} />
      </div>
      </Section>

      <Section title="Horas — planejado vs. executado">
      <div style={KPI_GRID_STYLE}>
        <Kpi
          label="Horas planejadas"
          value={hoursSummary.plannedHours.toFixed(1)}
          title="Story points totais × horas/PF configurado — esforço previsto para o escopo atual."
        />
        <Kpi
          label="Horas executadas"
          value={hoursSummary.executedHours.toFixed(1)}
          suffix={executionPercentSuffix(hoursSummary.executedHours, hoursSummary.plannedHours)}
          accent={executionAccent(hoursSummary.executedHours, hoursSummary.plannedHours)}
          title="Soma das horas apontadas em Implementação + Teste (subtarefas), sem contar bugs. Vermelho quando passa do planejado."
        />
        <Kpi
          label="Planejado implementação"
          value={hoursSummary.plannedImplHours.toFixed(1)}
          title={`Fatia de "Horas planejadas" prevista para Implementação (${(100 - assumedTestSharePercent).toFixed(0)}% do total).`}
        />
        <Kpi
          label="Executado implementação"
          value={hoursSummary.executedImplHours.toFixed(1)}
          suffix={executionPercentSuffix(hoursSummary.executedImplHours, hoursSummary.plannedImplHours)}
          accent={executionAccent(hoursSummary.executedImplHours, hoursSummary.plannedImplHours)}
          title="Soma das horas apontadas só nas subtarefas de Implementação. Vermelho quando passa do planejado."
        />
        <Kpi
          label="Planejado teste"
          value={hoursSummary.plannedTestHours.toFixed(1)}
          title={`Fatia de "Horas planejadas" prevista para Teste (${assumedTestSharePercent.toFixed(0)}% do total).`}
        />
        <Kpi
          label="Executado teste"
          value={hoursSummary.executedTestHours.toFixed(1)}
          suffix={executionPercentSuffix(hoursSummary.executedTestHours, hoursSummary.plannedTestHours)}
          accent={executionAccent(hoursSummary.executedTestHours, hoursSummary.plannedTestHours)}
          title="Soma das horas apontadas só nas subtarefas de Teste. Vermelho quando passa do planejado."
        />
        <Kpi
          label="Horas correção de bugs"
          value={hoursSummary.bugFixHours.toFixed(1)}
          title="Soma das horas de bug apontadas por quem tem papel de dev na sprint."
        />
        <Kpi
          label="Horas teste bugs"
          value={hoursSummary.bugTestHours.toFixed(1)}
          title="Soma das horas de bug apontadas por quem tem papel de tester (QA) na sprint."
        />
      </div>
      </Section>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(260px, 480px) 1fr', gap: 24, alignItems: 'stretch' }}>
      <Section title="Bugs">
      <div style={BUGS_GRID_STYLE}>
        <Kpi
          label="Bugs abertos"
          value={kpis.openBugsCount}
          footer={<RejectedBugsFooter rejected={kpis.bugsRejeitadosCount} />}
        />
        <Kpi label="Bugs por atividade" value={kpis.bugsPerActivity.toFixed(1)} />
        <Kpi
          label="Bugs em análise"
          value={kpis.bugsEmAnaliseCount}
          suffix={`/${kpis.openBugsCount}`}
          title={bugGroupTooltip('Bugs ainda não começados a corrigir — status "Disponível para correção".', bugsByStatusGroup.analise)}
        />
        <Kpi
          label="Bugs em correção"
          value={kpis.bugsEmCorrecaoCount}
          suffix={`/${kpis.openBugsCount}`}
          title={bugGroupTooltip(
            'Bugs já em correção ou além — "Em correção", "Disponível para testes" ou "Em testes" (exclui os já encerrados).',
            bugsByStatusGroup.correcao,
          )}
        />
        <Kpi
          label="Bugs corrigidos"
          value={kpis.bugsCorrigidosCount}
          suffix={`/${kpis.openBugsCount}`}
          title={bugGroupTooltip(
            'Bugs encerrados — status "Atendida" ou "Não atendida". Soma de análise + correção + corrigidos = Bugs abertos.',
            bugsByStatusGroup.corrigido,
          )}
        />
        <Kpi
          label="Bugs de requisito"
          value={kpis.bugsRequisitoCount}
          suffix={`/${kpis.openBugsCount}`}
          title='Bugs cujo "Artefato do bug" no Jira é Requisito — gerados no requisito/produto, não na implementação.'
          footer={<RejectedBugsFooter rejected={kpis.bugsRequisitoRejeitadosCount} />}
        />
        <Kpi
          label="Bugs de imp."
          value={kpis.bugsImplementacaoCount}
          suffix={`/${kpis.openBugsCount}`}
          title='Bugs cujo "Artefato do bug" no Jira é Solução — gerados na implementação/dev.'
          footer={<RejectedBugsFooter rejected={kpis.bugsImplementacaoRejeitadosCount} />}
        />
      </div>
      </Section>

      <Section title="Produtividade e assertividade">
      <div style={KPI_GRID_STYLE_COMPACT}>
        <Kpi
          label="Horas / PF (geral)"
          value={realizedProductivity.hoursPerPf !== null ? realizedProductivity.hoursPerPf.toFixed(2) : '—'}
          suffix={
            realizedProductivity.sampleSize > 0
              ? `${realizedProductivity.sampleSize} concluída${realizedProductivity.sampleSize > 1 ? 's' : ''}${estimadoSuffix(realizedProductivity.effectiveHoursPerPf)}`
              : 'sem concluídas com apontamento'
          }
          accent={
            realizedProductivity.hoursPerPf === null || realizedProductivity.effectiveHoursPerPf === null
              ? undefined
              : realizedProductivity.hoursPerPf > realizedProductivity.effectiveHoursPerPf
                ? 'var(--status-warning)'
                : 'var(--status-good)'
          }
          title="Média de horas por Ponto de Função realmente apontadas (worklog de Implementação + Teste) nas tarefas concluídas, ponderada pelos PFs de cada tarefa e comparada com a estimativa configurada (de cada sprint). Atualiza sozinho conforme mais tarefas são concluídas e mais apontamentos são lançados."
        />
        <Kpi
          label={`Horas / PF (Impl., ${(100 - assumedTestSharePercent).toFixed(0)}%)`}
          value={realizedProductivity.hoursPerPfImpl !== null ? realizedProductivity.hoursPerPfImpl.toFixed(2) : '—'}
          suffix={
            realizedProductivity.sampleSize > 0
              ? `${realizedProductivity.sampleSize} concluída${realizedProductivity.sampleSize > 1 ? 's' : ''}${estimadoSuffix(realizedProductivity.effectiveHoursPerPf)}`
              : 'sem concluídas com apontamento'
          }
          accent={
            realizedProductivity.hoursPerPfImpl === null || realizedProductivity.effectiveHoursPerPf === null
              ? undefined
              : realizedProductivity.hoursPerPfImpl > realizedProductivity.effectiveHoursPerPf
                ? 'var(--status-warning)'
                : 'var(--status-good)'
          }
          title={`Mesma média de Horas/PF, olhando só as horas de Implementação apontadas sobre o PF dedicado à Implementação (${(100 - assumedTestSharePercent).toFixed(0)}% do PF de cada tarefa concluída).`}
        />
        <Kpi
          label={`Horas / PF (Teste, ${assumedTestSharePercent.toFixed(0)}%)`}
          value={realizedProductivity.hoursPerPfTest !== null ? realizedProductivity.hoursPerPfTest.toFixed(2) : '—'}
          suffix={
            realizedProductivity.sampleSize > 0
              ? `${realizedProductivity.sampleSize} concluída${realizedProductivity.sampleSize > 1 ? 's' : ''}${estimadoSuffix(realizedProductivity.effectiveHoursPerPf)}`
              : 'sem concluídas com apontamento'
          }
          accent={
            realizedProductivity.hoursPerPfTest === null || realizedProductivity.effectiveHoursPerPf === null
              ? undefined
              : realizedProductivity.hoursPerPfTest > realizedProductivity.effectiveHoursPerPf
                ? 'var(--status-warning)'
                : 'var(--status-good)'
          }
          title={`Mesma média de Horas/PF, olhando só as horas de Teste apontadas sobre o PF dedicado ao Teste (${assumedTestSharePercent.toFixed(0)}% do PF de cada tarefa concluída).`}
        />
        <Kpi
          label="% de Assertividade"
          value={realizedProductivity.accuracyPercent !== null ? `${realizedProductivity.accuracyPercent.toFixed(0)}%` : '—'}
          suffix={
            realizedProductivity.sampleSize > 0
              ? `${realizedProductivity.sampleSize} concluída${realizedProductivity.sampleSize > 1 ? 's' : ''}`
              : 'sem concluídas'
          }
          accent={accuracyAccent(realizedProductivity.accuracyPercent)}
          title="Total de horas apontadas (worklog de Implementação + Teste) dividido pelo total de horas estimadas (PF × horas/PF) nas tarefas concluídas. 100% = a estimativa bateu exatamente com o apontado. Abaixo de 100%, superestimamos (levou menos tempo que o previsto); acima de 100%, subestimamos (levou mais tempo que o previsto). Atualiza sozinho conforme mais tarefas são concluídas."
        />
        <Kpi
          label="% de Assertividade (c/ bugs)"
          value={realizedProductivity.accuracyWithBugsPercent !== null ? `${realizedProductivity.accuracyWithBugsPercent.toFixed(0)}%` : '—'}
          suffix={
            realizedProductivity.sampleSize > 0
              ? `${realizedProductivity.sampleSize} concluída${realizedProductivity.sampleSize > 1 ? 's' : ''}`
              : 'sem concluídas'
          }
          accent={accuracyAccent(realizedProductivity.accuracyWithBugsPercent)}
          title="Mesma % de Assertividade acima, mas somando também as horas apontadas em bugs — reflete o esforço real total, incluindo correções encontradas durante o teste que não entraram na estimativa original."
        />
        <Kpi
          label="% de Teste"
          value={realizedProductivity.testSharePercent !== null ? `${realizedProductivity.testSharePercent.toFixed(0)}%` : '—'}
          suffix={
            realizedProductivity.sampleSize > 0
              ? `${realizedProductivity.sampleSize} concluída${realizedProductivity.sampleSize > 1 ? 's' : ''} · estimado ${assumedTestSharePercent.toFixed(0)}%`
              : 'sem concluídas'
          }
          accent={
            realizedProductivity.testSharePercent === null
              ? undefined
              : Math.abs(realizedProductivity.testSharePercent - assumedTestSharePercent) <= 5
                ? 'var(--status-good)'
                : Math.abs(realizedProductivity.testSharePercent - assumedTestSharePercent) <= 15
                  ? 'var(--status-warning)'
                  : 'var(--status-critical)'
          }
          title="Quanto do tempo total (Implementação + Teste apontados) foi de fato Teste, nas tarefas concluídas — bugs ficam de fora dessa conta. Compara com o percentual assumido hoje (fixo) ao projetar a janela prevista de Teste, pra ver se essa suposição bate com a realidade. Atualiza sozinho conforme mais tarefas são concluídas."
        />
        <Kpi
          label="Lead time"
          value={flowMetrics.leadTimeAvgDays !== null ? flowMetrics.leadTimeAvgDays.toFixed(1) : '—'}
          suffix={flowMetrics.sampleSize > 0 ? `dias · ${flowMetrics.sampleSize} concluída${flowMetrics.sampleSize > 1 ? 's' : ''}` : 'sem concluídas'}
          title="Média de dias corridos entre a criação da story e sua entrega funcional (concluída ou Aguardando liberação) — mede a espera inteira, incluindo o tempo em fila antes de começar."
        />
        <Kpi
          label="Cycle time"
          value={flowMetrics.cycleTimeAvgDays !== null ? flowMetrics.cycleTimeAvgDays.toFixed(1) : '—'}
          suffix={flowMetrics.sampleSize > 0 ? `dias · ${flowMetrics.sampleSize} concluída${flowMetrics.sampleSize > 1 ? 's' : ''}` : 'sem concluídas'}
          title="Média de dias corridos entre o início real do trabalho (primeiro apontamento) e a entrega funcional — só o tempo de execução, sem a espera em fila."
        />
        <Kpi
          label="Throughput"
          value={flowMetrics.throughputPerSprint !== null ? flowMetrics.throughputPerSprint.toFixed(1) : '—'}
          suffix="itens/sprint"
          title="Atividades concluídas dividido pelo número de sprints no recorte atual — quantos itens, em média, a equipe entrega por sprint."
        />
      </div>
      </Section>
      </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24, alignItems: 'start', marginTop: 8 }}>
          <Section title="Atividades por status">
            <StatusPieChart summaries={statusSummaries} />
          </Section>
          <Section
            title="Distribuição por rótulo"
            subtitle="Um bug pode ter mais de um rótulo — a proporção é entre ocorrências de rótulo, não entre bugs."
          >
            <BugLabelsPieChart summaries={bugLabelSummaries} />
          </Section>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24, alignItems: 'start', marginTop: 8 }}>
          <Section
            title="Gargalo do fluxo (média de dias por status)"
            subtitle="Inclui tarefas em andamento, com os status que elas já fecharam — o status atual delas ainda não entra, só quando fechar."
          >
            <StatusBottleneckChart summaries={statusCycleTime} />
          </Section>

          <Section title="Sprint burndown">
            {burndown ? <BurndownChart data={burndown} /> : <Empty text="Selecione 1 ou mais sprints para ver o burndown." />}
          </Section>
        </div>
      </div>

      <Section title="⚠️ Atividades em risco (previsão vencida e não concluídas)">
        {atRisk.length === 0 ? (
          <Empty text="Nenhuma atividade em risco." />
        ) : (
          <Table
            columns={['Atividade', 'Sprint', 'Responsável', 'Previsão', 'SP']}
            rows={atRisk.map((a) => [
              `${a.key} - ${a.title}`,
              a.sprintName,
              a.developer,
              <span style={{ color: 'var(--status-critical)', fontWeight: 700 }}>{formatShort(a.dueDate!)}</span>,
              a.storyPoints ?? '—',
            ])}
          />
        )}
      </Section>

      <Section title="🕓 Tarefas herdadas de sprints anteriores">
        {carried.length === 0 ? (
          <Empty text="Nenhuma tarefa herdada." />
        ) : (
          <Table
            columns={['Atividade', 'Sprint', 'Responsável', 'Início original', 'SP', 'Dias carregando']}
            rows={carried.map((a) => [
              `${a.key} - ${a.title}`,
              a.sprintName,
              a.developer,
              formatShort(a.startDate),
              a.storyPoints ?? '—',
              <span style={{ color: 'var(--status-warning)', fontWeight: 700 }}>{diffDays(a.startDate, today)} dias</span>,
            ])}
          />
        )}
      </Section>


      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24, alignItems: 'start' }}>
        <Section title="Story points em execução por profissional">
          <BarList
            items={people.map((p) => ({ label: p.person, value: p.storyPoints }))}
            max={maxStoryPoints}
            color="var(--seq-blue-450)"
            avatarUrlByPerson={avatarUrlByPerson}
            format={(v) => v.toFixed(1)}
          />
        </Section>

        <Section title="Maiores resolutores de bugs" subtitle="Bugs com status Atendida, atribuídos ao desenvolvedor do próprio bug (quem de fato resolveu).">
          <BarList
            items={bugResolvers.map((p) => ({ label: p.person, value: p.resolvedBugs }))}
            max={maxResolvedBugs}
            color="var(--status-good)"
            avatarUrlByPerson={avatarUrlByPerson}
          />
        </Section>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24, alignItems: 'start' }}>
        <Section title="Bugs por profissional - Implementação" subtitle="Só bugs encerrados (Atendida ou Não atendida); em andamento não entram.">
          <BugStatusLegend
            totalAtendidos={people.reduce((acc, p) => acc + p.bugsImplementacaoAtendidosCount, 0)}
            totalRejeitados={people.reduce((acc, p) => acc + p.bugsImplementacaoRejeitadosCount, 0)}
          />
          <StackedBarList
            items={people
              .filter((p) => p.bugsImplementacaoAtendidosCount + p.bugsImplementacaoRejeitadosCount > 0)
              .sort((a, b) => b.bugsImplementacaoAtendidosCount + b.bugsImplementacaoRejeitadosCount - (a.bugsImplementacaoAtendidosCount + a.bugsImplementacaoRejeitadosCount))
              .map((p) => ({
                label: p.person,
                total: p.bugsImplementacaoAtendidosCount + p.bugsImplementacaoRejeitadosCount,
                segments: [
                  { value: p.bugsImplementacaoAtendidosCount, color: 'var(--status-good)' },
                  { value: p.bugsImplementacaoRejeitadosCount, color: 'var(--status-critical)' },
                ],
              }))}
            max={maxBugsImplementacao}
            avatarUrlByPerson={avatarUrlByPerson}
          />
        </Section>

        <Section
          title="Bugs por profissional - Requisitos"
          subtitle="Atribuído ao PO (solicitante) da story principal, não ao dev nem a quem reportou o bug — quem gerou o bug de requisito foi quem pediu a entrega original. Só bugs encerrados (Atendida ou Não atendida); em andamento não entram."
        >
          <BugStatusLegend
            totalAtendidos={bugRequesters.reduce((acc, p) => acc + p.atendidos, 0)}
            totalRejeitados={bugRequesters.reduce((acc, p) => acc + p.rejeitados, 0)}
          />
          <StackedBarList
            items={bugRequesters.map((p) => ({
              label: p.person,
              total: p.atendidos + p.rejeitados,
              segments: [
                { value: p.atendidos, color: 'var(--status-good)' },
                { value: p.rejeitados, color: 'var(--status-critical)' },
              ],
            }))}
            max={maxBugsRequisito}
            avatarUrlByPerson={avatarUrlByPerson}
          />
        </Section>
      </div>

      <Section
        title="Indicadores por profissional"
        subtitle={`Horas/PF considera TODAS as tarefas do dev (concluídas ou não), dividindo as horas de Implementação apontadas pelo PF de Implementação (Story Points × fração de Implementação, hoje ${(100 - assumedTestSharePercent).toFixed(0)}%). Bugs conta só os de implementação não rejeitados.`}
      >
        <Table
          columns={['Pessoa', 'Horas/PF', 'Ativ.', 'SP', 'Bugs', 'Concluídas', 'PF Impl.', 'Horas Impl.']}
          rows={[...people]
            .sort((a, b) => {
              const hoursPerPfA = hoursPerPfByDeveloperMap.get(a.person)?.hoursPerPf ?? Infinity;
              const hoursPerPfB = hoursPerPfByDeveloperMap.get(b.person)?.hoursPerPf ?? Infinity;
              return hoursPerPfA - hoursPerPfB;
            })
            .map((p) => {
              const hoursPerPf = hoursPerPfByDeveloperMap.get(p.person);
              return [
                <PersonLabel name={p.person} avatarUrl={avatarUrlByPerson[p.person]} />,
                hoursPerPf?.hoursPerPf != null ? hoursPerPf.hoursPerPf.toFixed(2) : '—',
                p.activities,
                p.storyPoints.toFixed(1),
                p.bugsImplementacaoCount - p.bugsImplementacaoRejeitadosCount,
                p.done,
                hoursPerPf ? hoursPerPf.pfImpl.toFixed(2) : '—',
                hoursPerPf ? hoursPerPf.implHours.toFixed(1) : '—',
              ];
            })}
        />
      </Section>

      <Section
        title="Indicadores por sprint"
        subtitle="Horas/PF, Horas/PF Impl. e Horas/PF Teste consideram só as tarefas concluídas (ou Aguardando liberação) com apontamento — mesmo cálculo da Produtividade realizada, restrito a cada sprint."
      >
        <Table
          columns={[
            'Sprint',
            'Atividades',
            'SP total',
            'Bugs Impl.',
            'Bugs Requisito',
            'Concluídas',
            'Em risco',
            'Horas/PF',
            'Horas/PF Impl.',
            'Horas/PF Teste',
            'Horas Correção Bugs',
            'Horas Teste Bugs',
            'Assertividade',
          ]}
          rows={sprintSummaries.map((s) => [
            s.sprintName,
            s.activities,
            s.totalStoryPoints.toFixed(1),
            <BugCountWithRejected count={s.bugsImplementacaoCount} rejected={s.bugsImplementacaoRejeitadosCount} />,
            <BugCountWithRejected count={s.bugsRequisitoCount} rejected={s.bugsRequisitoRejeitadosCount} />,
            s.done,
            <span style={s.atRisk > 0 ? { color: 'var(--status-critical)' } : undefined}>{s.atRisk}</span>,
            s.hoursPerPf != null ? s.hoursPerPf.toFixed(2) : '—',
            s.hoursPerPfImpl != null ? s.hoursPerPfImpl.toFixed(2) : '—',
            s.hoursPerPfTest != null ? s.hoursPerPfTest.toFixed(2) : '—',
            s.bugFixHours.toFixed(1),
            s.bugTestHours.toFixed(1),
            s.accuracyPercent != null ? `${s.accuracyPercent.toFixed(0)}%` : '—',
          ])}
        />
      </Section>

      <Section title="Atividades com mais bugs (top 10)">
        {topBuggy.length === 0 ? (
          <Empty text="Nenhum bug registrado." />
        ) : (
          <Table
            columns={['Atividade', 'Sprint', 'Responsável', 'Bugs de implementação', 'Bugs de requisito', 'Total']}
            rows={topBuggy.map((a) => [
              `${a.key} - ${a.title}`,
              a.sprintName,
              a.developer,
              a.implementacaoCount,
              a.requisitoCount,
              <span style={{ fontWeight: 700, color: 'var(--status-critical)' }}>{a.bugCount}</span>,
            ])}
          />
        )}
      </Section>
    </div>
  );
}

/** Total de bugs de uma categoria (Implementação/Requisito), destacando em vermelho quantos desse
 * total foram rejeitados ("Não atendida") — usado na tabela "Indicadores por sprint". */
/** Rodapé dos cards "Bugs de requisito"/"Bugs de imp." — separado por um <hr> dentro do card, mostra
 * quantos desses bugs foram rejeitados (status "Não atendida"). */
function RejectedBugsFooter({ rejected }: { rejected: number }) {
  return (
    <div style={{ fontSize: 11, color: rejected > 0 ? 'var(--status-critical)' : 'var(--text-muted)' }}>
      {rejected} rejeitado{rejected === 1 ? '' : 's'}
    </div>
  );
}

function BugCountWithRejected({ count, rejected }: { count: number; rejected: number }) {
  return (
    <span>
      {count}
      {rejected > 0 && <span style={{ color: 'var(--status-critical)' }}> ({rejected} rejeitado{rejected > 1 ? 's' : ''})</span>}
    </span>
  );
}

/** Verde perto de 100% (bateu a estimativa), amarelo moderadamente longe, vermelho muito longe. */
function accuracyAccent(accuracyPercent: number | null): string | undefined {
  if (accuracyPercent === null) return undefined;
  const distance = Math.abs(accuracyPercent - 100);
  if (distance <= 10) return 'var(--status-good)';
  if (distance <= 30) return 'var(--status-warning)';
  return 'var(--status-critical)';
}

/** Vermelho quando o executado passa do planejado; sem planejado (0h) não há o que comparar. */
function executionAccent(executed: number, planned: number): string | undefined {
  if (planned <= 0) return undefined;
  return executed > planned ? 'var(--status-critical)' : 'var(--status-good)';
}

function executionPercentSuffix(executed: number, planned: number): string | undefined {
  if (planned <= 0) return undefined;
  return `${Math.round((executed / planned) * 100)}% do planejado`;
}

/** "· estimado X.XX" pro texto auxiliar dos cards de Horas/PF — ausente quando não há como calcular
 * (nenhuma tarefa concluída elegível). Pode ser uma média ponderada quando a seleção combina sprints
 * com horas/PF diferentes (ver `effectiveHoursPerPf` em computeIndicators). */
function estimadoSuffix(effectiveHoursPerPf: number | null): string {
  return effectiveHoursPerPf !== null ? ` · estimado ${effectiveHoursPerPf.toFixed(2)}` : '';
}

const KPI_GRID_STYLE: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 };
/** Grade mais estreita usada em "Produtividade e assertividade" — com 9 cards e uma coluna mais
 * apertada (compartilhada com "Bugs"), precisa de cards menores do que o padrão pra caber numa
 * linha só, mesmo que o rótulo de algum card quebre em duas linhas. */
const KPI_GRID_STYLE_COMPACT: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(95px, 1fr))', gap: 10 };
/** Grade de "Bugs": sempre as mesmas 4 colunas (nunca quebra linha), independente da largura
 * disponível — a seção é estreita de propósito (ver `KPI_GRID_STYLE_COMPACT`), então os cards
 * encolhem e os rótulos quebram em vez de a grade reduzir o número de colunas. */
const BUGS_GRID_STYLE: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(4, minmax(100px, 1fr))', gap: 10 };

function artifactLabel(artifact: BugListItem['artifact']): string {
  if (artifact === 'requisito') return 'Requisito';
  if (artifact === 'implementacao') return 'Implementação';
  return 'Sem artefato';
}

/** Monta o tooltip de um card de bugs por status: a descrição seguida da lista de bugs do grupo
 * (chave, responsável e artefato), uma linha por bug — mesmo padrão de `worklogTooltip` em
 * TimelineView.tsx (tooltip nativo multilinha via `\n`). */
function bugGroupTooltip(description: string, bugs: BugListItem[]): string {
  if (bugs.length === 0) return description;
  const lines = bugs.map((b) => `${b.key} — ${b.status} — ${b.title} — ${b.developer ?? 'sem responsável'} (${artifactLabel(b.artifact)})`);
  return `${description}\n\n${lines.join('\n')}`;
}

function Kpi({
  label,
  value,
  suffix,
  accent,
  title,
  footer,
}: {
  label: string;
  value: number | string;
  suffix?: string;
  accent?: string;
  title?: string;
  /** Conteúdo extra exibido no rodapé do card, separado por um <hr> — ex.: detalhamento de rejeitados. */
  footer?: React.ReactNode;
}) {
  return (
    <div
      title={title}
      style={{
        background: 'var(--surface-1)',
        border: '1px solid var(--gridline)',
        borderRadius: 10,
        padding: '12px 14px',
        minHeight: 92,
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        // "space-between" (não "center"): ancora o rótulo no topo e o valor embaixo, pra manter os
        // valores alinhados na mesma linha de base entre cards vizinhos mesmo quando um rótulo
        // quebra em mais linhas que o outro (ex.: cards estreitos da seção "Bugs").
        justifyContent: 'space-between',
        cursor: title ? 'help' : undefined,
      }}
    >
      <div style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.3 }}>
        {label}
      </div>
      <div className="tabular-nums" style={{ fontSize: 22, fontWeight: 700, color: accent ?? 'var(--text-primary)' }}>
        {value}
        {suffix && <span style={{ fontSize: 12, fontWeight: 400, color: 'var(--text-secondary)', marginLeft: 2 }}>{suffix}</span>}
      </div>
      {footer && (
        <>
          <hr style={{ width: '100%', border: 'none', borderTop: '1px solid var(--gridline)', margin: '6px 0' }} />
          {footer}
        </>
      )}
    </div>
  );
}

function Section({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div
      style={{
        border: '1px solid var(--gridline)',
        borderRadius: 12,
        padding: '16px 18px',
        height: '100%',
        boxSizing: 'border-box',
      }}
    >
      <h3 style={{ fontSize: 14, fontWeight: 700, margin: subtitle ? '0 0 2px' : '0 0 10px' }}>{title}</h3>
      {subtitle && <p style={{ fontSize: 10.5, color: 'var(--text-muted)', margin: '0 0 10px' }}>{subtitle}</p>}
      {children}
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <p style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>{text}</p>;
}

function Table({ columns, rows }: { columns: string[]; rows: React.ReactNode[][] }) {
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5 }}>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c} style={{ background: 'var(--page-plane)', color: 'var(--text-muted)', fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.3, textAlign: 'left', padding: '7px 10px', borderBottom: '1px solid var(--gridline)' }}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j} style={{ padding: '6px 10px', borderBottom: '1px solid var(--gridline)' }}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Legenda das cores usadas em `StackedBarList` pros gráficos "Bugs por profissional -
 * Implementação/Requisitos": verde para atendidos, vermelho para rejeitados (status "Não
 * atendida"), com o total de cada um somado entre todas as pessoas. */
function BugStatusLegend({ totalAtendidos, totalRejeitados }: { totalAtendidos: number; totalRejeitados: number }) {
  const entries = [
    { label: 'Atendidos', color: 'var(--status-good)', total: totalAtendidos },
    { label: 'Rejeitados', color: 'var(--status-critical)', total: totalRejeitados },
  ];
  return (
    <div style={{ display: 'flex', gap: 14, marginBottom: 10, fontSize: 11 }}>
      {entries.map((entry) => (
        <span key={entry.label} style={{ display: 'flex', alignItems: 'center', gap: 5, color: 'var(--text-secondary)' }}>
          <span style={{ width: 8, height: 8, borderRadius: 2, background: entry.color, flexShrink: 0 }} />
          {entry.label}
          <strong className="tabular-nums" style={{ color: 'var(--text-primary)' }}>
            {entry.total}
          </strong>
        </span>
      ))}
      <span style={{ color: 'var(--text-muted)' }}>
        · Total:{' '}
        <strong className="tabular-nums" style={{ color: 'var(--text-primary)' }}>
          {totalAtendidos + totalRejeitados}
        </strong>
      </span>
    </div>
  );
}

/** Mesmo layout/dimensões do `BarList`, mas cada barra é dividida em segmentos coloridos (ex.: bugs
 * por artefato) em vez de uma cor só — segmentos com valor 0 não são renderizados (sem gap vazio). */
function StackedBarList({
  items,
  max,
  avatarUrlByPerson,
  format = (v: number) => String(v),
}: {
  items: { label: string; total: number; segments: { value: number; color: string }[] }[];
  max: number;
  avatarUrlByPerson: Record<string, string | null>;
  format?: (v: number) => string;
}) {
  if (items.length === 0) return <Empty text="Sem dados." />;
  return (
    <div>
      {items.map((item) => {
        const visibleSegments = item.segments.filter((s) => s.value > 0);
        return (
          <div key={item.label} style={{ display: 'grid', gridTemplateColumns: '190px 1fr 46px', alignItems: 'center', gap: 8, marginBottom: 6, fontSize: 11.5 }}>
            <PersonLabel name={item.label} avatarUrl={avatarUrlByPerson[item.label]} />
            <div
              style={{
                background: 'var(--page-plane)',
                borderRadius: 4,
                height: 14,
                width: `${(item.total / max) * 100}%`,
                display: 'flex',
                gap: 2,
              }}
            >
              {visibleSegments.map((segment, i) => (
                <div
                  key={i}
                  title={format(segment.value)}
                  style={{
                    flex: segment.value,
                    height: '100%',
                    background: segment.color,
                    borderRadius: 4,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    overflow: 'hidden',
                  }}
                >
                  <span
                    className="tabular-nums"
                    style={{ fontSize: 9.5, fontWeight: 700, color: '#fff', textShadow: '0 1px 1px rgba(0,0,0,0.35)', whiteSpace: 'nowrap' }}
                  >
                    {format(segment.value)}
                  </span>
                </div>
              ))}
            </div>
            <div className="tabular-nums" style={{ textAlign: 'right', fontWeight: 700 }}>
              {format(item.total)}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function BarList({
  items,
  max,
  color,
  avatarUrlByPerson,
  format = (v: number) => String(v),
}: {
  items: { label: string; value: number }[];
  max: number;
  color: string;
  avatarUrlByPerson: Record<string, string | null>;
  format?: (v: number) => string;
}) {
  if (items.length === 0) return <Empty text="Sem dados." />;
  return (
    <div>
      {items.map((item) => (
        <div key={item.label} style={{ display: 'grid', gridTemplateColumns: '190px 1fr 46px', alignItems: 'center', gap: 8, marginBottom: 6, fontSize: 11.5 }}>
          <PersonLabel name={item.label} avatarUrl={avatarUrlByPerson[item.label]} />
          <div style={{ background: 'var(--page-plane)', borderRadius: 4, height: 14, position: 'relative' }}>
            <div style={{ width: `${(item.value / max) * 100}%`, height: '100%', borderRadius: 4, background: color }} />
          </div>
          <div className="tabular-nums" style={{ textAlign: 'right', fontWeight: 700 }}>
            {format(item.value)}
          </div>
        </div>
      ))}
    </div>
  );
}

function diffDays(fromISO: string, toISO: string): number {
  return Math.round((new Date(toISO).getTime() - new Date(fromISO).getTime()) / MS_PER_DAY);
}

function formatShort(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${d}/${m}`;
}
